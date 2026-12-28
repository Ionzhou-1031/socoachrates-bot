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

// 小结块：<summary> + JSON 对象 + </summary>（"结束对话并评分"按钮触发的特殊轮次）
const SUMMARY_RE = /<summary>\s*```(?:json)?\s*([\s\S]*?)\s*```\s*<\/summary>\s*$/;

// "结束对话并评分"的运行时指令：追加到 system prompt 末尾（不污染对话历史）
const SUMMARY_INSTRUCTION = `

【本轮特殊任务：结束对话并评分】用户刚刚点击了"结束对话并评分"按钮，这个话题到此结束。按以下要求回复：
1. 先给一段 80 字以内的简要评语：一句话书式综合判定（演绎看"可靠/暂不可靠"，归纳看"有说服力/暂无说服力"）+ 最突出的一个优点和一个短板，大白话；
2. 评语之后，在回复末尾输出一个 <summary> 块（格式与词条块相同：<summary> 独占一行、代码块内 JSON、</summary> 独占一行），JSON 对象恰好含两个字段：
   - "comment"：上面这段简要评语全文；
   - "dimensions"：恰好 7 个元素的数组，顺序与第 5 节评分维度一致，名称固定为："前提—结论结构可识别性"、"前提/概念清晰度"、"推理形式正确性"、"前提/证据的真实性与充分性"、"对反例与反驳的考虑"、"常见谬误识别"、"表达与结构清晰度"；每个元素为 {"name": 维度名, "score": 1到5的整数, "reason": "一句话评分理由，引用用户原话中的具体词句"}；
3. 本轮不输出知识词条块；除评语外不写其他正文。`;

/** 从回复末尾提取知识词条；块完整但 JSON 非法、或块未闭合时，一律把块从正文剥离（机器格式不泄漏给用户） */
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
    cards = [];
  }
  return { text: text.slice(0, m.index).trimEnd(), cards };
}

/** 从回复末尾提取小结（评语 + 七维评分）；块完整但 JSON 非法、缺维度时同样把块剥离，不泄漏给用户 */
function extractSummary(text) {
  const m = text.match(SUMMARY_RE);
  if (!m) return { text, summary: null };
  try {
    const obj = JSON.parse(m[1].trim());
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.dimensions) || obj.dimensions.length === 0) {
      return { text: text.slice(0, m.index).trimEnd(), summary: null };
    }
    const clampScore = (v) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : 0;
    };
    const dimensions = obj.dimensions
      .filter((d) => d && typeof d === 'object' && typeof d.name === 'string' && d.name.trim() !== '')
      .map((d) => ({
        name: String(d.name).trim(),
        score: clampScore(d.score),
        reason: String(d.reason || '').trim(),
      }))
      .filter((d) => d.score >= 1);
    if (dimensions.length === 0) return { text: text.slice(0, m.index).trimEnd(), summary: null };
    return {
      text: text.slice(0, m.index).trimEnd(),
      summary: {
        comment: String(obj.comment || '').trim(),
        dimensions,
      },
    };
  } catch {
    return { text: text.slice(0, m.index).trimEnd(), summary: null };
  }
}

/** 剥离末尾未闭合的块标记（流被停止/断网截断时，块没有结尾，正则匹配不到） */
function stripIncompleteBlock(text, open, close) {
  const start = text.lastIndexOf(open);
  if (start >= 0 && !text.slice(start).includes(close)) {
    return text.slice(0, start).trimEnd();
  }
  return text;
}

/**
 * 流式聊天。
 * @param {boolean} [summaryMode] 为 true 时追加"结束对话并评分"指令（不向对话历史注入假消息）
 * @returns { text, cards, summary } 正文、知识词条与小结（评语 + 七维评分）；若上游出错且没有任何内容，抛出错误。
 */
export async function streamChat({ baseUrl, apiKey, model, messages, signal, onDelta, summaryMode = false }) {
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
        messages: [
          { role: 'system', content: SKILL_TEXT + (summaryMode ? SUMMARY_INSTRUCTION : '') },
          ...history,
        ],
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
  // 小结块在最后，先提取；剩余文本再提取词条
  const { text: afterSummary, summary } = extractSummary(full);
  const { text, cards } = extractKnowledge(afterSummary);
  // 保险：剥离任何未闭合的块标记（流被截断时，半截 JSON 不允许进入正文/导出）
  const clean = stripIncompleteBlock(
    stripIncompleteBlock(text, '<summary>', '</summary>'),
    '<knowledge>',
    '</knowledge>'
  );
  return { text: clean, cards, summary };
}
