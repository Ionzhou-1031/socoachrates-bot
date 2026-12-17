import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function MessageBubble({ message }) {
  const isUser = message.role === 'user';
  return (
    <div className={`msg ${isUser ? 'user' : 'assistant'}`}>
      {!isUser && (
        <div className="avatar">
          <img src="/coach_profile.jpg" alt="头像" />
        </div>
      )}
      <div className="bubble-wrap">
        <div className="bubble">
          {isUser ? (
            <div className="plain">{message.content}</div>
          ) : (
            <div className="md">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
            </div>
          )}
          {!isUser && message.streaming && !message.content && (
            <div className="typing">
              <span />
              <span />
              <span />
              <span className="think-label">正在思考…</span>
            </div>
          )}
        </div>
      </div>
      {isUser && <div className="avatar you">你</div>}
    </div>
  );
}
