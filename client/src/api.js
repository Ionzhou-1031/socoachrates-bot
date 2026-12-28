// 纯前端：浏览器直连用户的 OpenAI 兼容 API，流式（SSE）解析。
// system prompt 注入内置 Socoachrates skill（SKILL_TEXT）。
import { SKILL_TEXT } from './skill.js';

// 生成参数（recommended_config.json）
const TEMPERATURE = 0.3;
const TOP_P = 0.9;
const MAX_TOKENS = 2048;
const MAX_MESSAGES = 40; // 最近 20 轮

// 词条块：<knowledge> 独占一行 + 代码块内 JSON 数组 + </knowledge> 独占一行，且必须在回复末尾
const KNOWLEDGE_RE = /<knowledge>\s*```(?:json)?\s*([\s\S]*?)\s*```\s*<\/knowledge>\s*$/;

/** 从回复末尾提取知识词条；解析失败时保留原文（不吞内容） */
function extractKnowledge(text) {
  const m = text.match(KNOWLEDGE_RE);
  if (!m) return { text, cards: [] };
  let cards = [];
  try {
    const arr = JSON.parse(m[1].trim());
    if (Array.isArray(arr)) {
      cards = arr
        .filter((c) => c && typeof c === 'object' && typeof c.term === 'string' && c.term.trim() !== '')
        .map((c) => ({
          term: String(c.term).trim(),
          explain: String(c.explain || '').trim(),
          source: String(c.source || '').trim(),
          link: String(c.link || '').trim(),
        }));
    }
  } catch {
    return { text, cards: [] };
  }
  return { text: text.slice(0, m.index).trimEnd(), cards };
}

/**
 * 流式聊天。
 * @returns { text, cards } 完整回复正文与解析出的知识词条；若上游出错且没有任何内容，抛出错误。
 */
export async function streamChat({ baseUrl, apiKey, model, messages, signal, onDelta }) {
  const url = baseUrl.trim().replace(/\/+$/, '') + '/chat/completions';
  const history = messages.slice(-MAX_MESSAGES).map((m) => ({ role: m.role, content: m.content }));

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: model.trim(),
        stream: true,
        temperature: TEMPERATURE,
        top_p: TOP_P,
        max_tokens: MAX_TOKENS,
        messages: [{ role: 'system', content: SKILL_TEXT }, ...history],
      }),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error(
      '无法连接到 API。请检查 Base URL 是否正确、网络是否可用；若该服务商不允许浏览器跨域直连（CORS），此模式将无法使用。'
    );
  }

  if (!res.ok) {
    let message = `请求失败（HTTP ${res.status}）`;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) message = j.error.message;
    } catch {
      /* ignore */
    }
    const err = new Error(message);
    err.httpStatus = res.status;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let gotContent = false;
  let gotReasoning = false;
  let upstreamError = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;

      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }

      if (json.error) {
        const msg = json.error.message || '上游返回错误';
        upstreamError = new Error(msg);
        // 已输出部分内容时，把错误以提示形式补在末尾，不打断阅读
        if (gotContent) {
          full += `\n\n⚠️ ${msg}`;
          onDelta('', full);
        }
        continue;
      }

      const delta = json.choices && json.choices[0] && json.choices[0].delta;
      const content = delta && typeof delta.content === 'string' ? delta.content : '';
      const reasoning = delta && typeof delta.reasoning_content === 'string' ? delta.reasoning_content : '';
      if (reasoning) gotReasoning = true;
      if (content) {
        gotContent = true;
        full += content;
        onDelta(content, full);
      }
    }
  }

  if (upstreamError && !gotContent) throw upstreamError;
  if (!gotContent) {
    if (gotReasoning) {
      throw new Error(
        '模型只返回了思考过程、没有正文。推理型模型（如 deepseek-reasoner）的思考可能占满了 max_tokens（2048）。建议在设置里改用对话模型（如 deepseek-chat）。'
      );
    }
    throw new Error('API 未返回任何内容。可能是限流、模型不支持流式输出，或模型名有误。请稍后重试，或检查设置里的模型名。');
  }
  return extractKnowledge(full);
}
