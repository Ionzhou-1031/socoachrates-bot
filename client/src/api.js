// 纯前端：浏览器直连用户的 OpenAI 兼容 API，流式（SSE）解析。
// system prompt 注入内置 Socoachrates skill（SKILL_TEXT）。
import { SKILL_TEXT } from './skill.js';

// 生成参数（recommended_config.json）
const TEMPERATURE = 0.3;
const TOP_P = 0.9;
const MAX_TOKENS = 2048;
const MAX_MESSAGES = 40; // 最近 20 轮

/**
 * 流式聊天。
 * @returns 完整回复文本；若上游出错且没有任何内容，抛出错误。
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

      const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
      if (typeof delta === 'string' && delta) {
        gotContent = true;
        full += delta;
        onDelta(delta, full);
      }
    }
  }

  if (upstreamError && !gotContent) throw upstreamError;
  return full;
}
