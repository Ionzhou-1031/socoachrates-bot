function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function KnowledgeView({ cards, sessions, onDelete, onJump, onBack }) {
  const titleOf = (sid) => {
    const s = sessions.find((x) => x.id === sid);
    return s ? s.title : '已删除的会话';
  };

  return (
    <main className="chat">
      <div className="knowledge-list">
        <div className="knowledge-head">
          <div>
            <h2>知识词条库</h2>
            <p>讨论中出现的哲学观点与概念，都会做成卡片存到本机。共 {cards.length} 张。</p>
          </div>
          <button className="btn-back" onClick={onBack}>
            ← 返回对话
          </button>
        </div>

        {cards.length === 0 && (
          <div className="knowledge-empty">
            还没有词条。聊到哲学概念时，我会主动把它们做成卡片存进来——比如你提到"自由""公平"，或者你的论证里藏着某个流派的影子。
          </div>
        )}

        {cards.map((c) => (
          <article className="knowledge-card" key={c.id}>
            <div className="kc-head">
              <h3>{c.term}</h3>
              <span className="kc-time">{fmtTime(c.createdAt)}</span>
            </div>
            <p className="kc-explain">{c.explain}</p>
            {c.source && <div className="kc-source">出处：{c.source}</div>}
            {c.link && <div className="kc-link">与讨论的关联：{c.link}</div>}
            <div className="kc-foot">
              <span className="kc-session" title={titleOf(c.sessionId)}>
                来自：{titleOf(c.sessionId)}
              </span>
              <span className="kc-actions">
                <button onClick={() => onJump(c.sessionId)}>回看对话</button>
                <button className="danger" onClick={() => onDelete(c)}>
                  删除
                </button>
              </span>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
