import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import SummaryCard from './SummaryCard.jsx';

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
            </div>
          )}
        </div>
        {message.cards && message.cards.length > 0 && (
          <div className="inline-cards">
            {message.cards.map((c) => (
              <div className="inline-card" key={c.id}>
                <div className="ic-term">📖 {c.term}</div>
                <div className="ic-explain">{c.explain}</div>
                {c.source && <div className="ic-source">出处：{c.source}</div>}
                {c.link && <div className="ic-link">关联：{c.link}</div>}
              </div>
            ))}
          </div>
        )}
        {message.summary && <SummaryCard summary={message.summary} />}
      </div>
      {isUser && <div className="avatar you">你</div>}
    </div>
  );
}
