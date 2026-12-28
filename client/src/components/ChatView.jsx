import { useEffect, useRef, useState } from 'react';
import MessageBubble from './MessageBubble.jsx';

export default function ChatView({ messages, streaming, hasSession, apiConfigured, onOpenSettings, onSend, onStop, onSummarize }) {
  const [input, setInput] = useState('');
  const listRef = useRef(null);
  const stickRef = useRef(true);
  const taRef = useRef(null);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const resize = (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px';
  };

  const submit = () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    if (taRef.current) taRef.current.style.height = 'auto';
    onSend(text);
  };

  return (
    <main className="chat">
      <div className="message-list" ref={listRef} onScroll={handleScroll}>
        {!hasSession && (
          <div className="welcome">
            <div className="welcome-mark">
              <img src="/coach_profile.jpg" alt="头像" />
            </div>
            <h1>Socoachrates</h1>
            <p className="welcome-line">口袋哲学家 · 我不给你答案，我陪你把它想清楚。</p>
            <p className="welcome-hint">
              抛一个观点、一段论证，或一个想练的话题。
              <br />
              我会追问、给框架；话题聊完后，按 7 个维度给你的论证打分。
            </p>
          </div>
        )}
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} />
        ))}
      </div>

      {!apiConfigured && (
        <div className="api-banner">
          <span>⚠️ 尚未检测到 API</span>
          <button className="api-banner-btn" onClick={onOpenSettings}>
            去设置填写 Base URL / API Key / 模型名
          </button>
        </div>
      )}

      <div className="composer">
        {hasSession && !streaming && (
          <button className="btn-summarize" title="结束这个话题并生成七维评分小结" onClick={onSummarize}>
            📊 结束·评分
          </button>
        )}
        {streaming ? (
          <button className="btn-send stop" onClick={onStop}>
            停止
          </button>
        ) : (
          <button className="btn-send" onClick={submit} disabled={!input.trim()}>
            发送
          </button>
        )}
        <textarea
          ref={taRef}
          value={input}
          rows={1}
          placeholder="说说你的观点……（Enter 发送，Shift+Enter 换行）"
          onChange={(e) => {
            setInput(e.target.value);
            resize(e);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </div>
    </main>
  );
}
