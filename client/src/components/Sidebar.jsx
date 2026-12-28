function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('zh-CN', sameYear ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' });
}

export default function Sidebar({ sessions, currentId, view, apiConfigured, onSelect, onNew, onDelete, onExport, onToggleView, onOpenSettings, onToggle }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="brand-mark">
          <img src="/coach_profile.jpg" alt="头像" />
        </span>
        <div>
          <div className="brand-name">Socoachrates</div>
          <div className="brand-tag">口袋哲学家</div>
        </div>
        <button className="sidebar-collapse" title="收起侧边栏" onClick={onToggle}>
          ✕
        </button>
      </div>

      <button className="btn-new" onClick={onNew}>
        ＋ 新对话
      </button>

      <button
        className={`btn-knowledge ${view === 'knowledge' ? 'active' : ''}`}
        onClick={onToggleView}
      >
        📖 词条库
      </button>

      <div className="session-list">
        {sessions.length === 0 && (
          <div className="session-empty">还没有对话。抛一个观点，我们开始。</div>
        )}
        {sessions.map((s) => (
          <div
            key={s.id}
            className={`session-item ${s.id === currentId ? 'active' : ''}`}
            onClick={() => onSelect(s.id)}
          >
            <div className="session-title" title={s.title}>
              {s.title}
            </div>
            <div className="session-meta">
              <span>{fmtTime(s.updatedAt)}</span>
              <span className="session-actions">
                <button
                  className="session-export"
                  title="导出对话为 Markdown"
                  onClick={(e) => {
                    e.stopPropagation();
                    onExport(s);
                  }}
                >
                  ⤓
                </button>
                <button
                  className="session-del"
                  title="删除会话"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(s);
                  }}
                >
                  ✕
                </button>
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <button
          className={`api-status ${apiConfigured ? 'on' : ''}`}
          onClick={onOpenSettings}
          title="打开设置"
        >
          <span className="dot" />
          {apiConfigured ? '已配置 API' : '未配置 API · 点此填写'}
        </button>
        <button className="btn-settings" onClick={onOpenSettings}>
          ⚙ 设置
        </button>
      </div>
    </aside>
  );
}
