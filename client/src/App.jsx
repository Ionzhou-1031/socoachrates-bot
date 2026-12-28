import { useCallback, useEffect, useRef, useState } from 'react';
import Sidebar from './components/Sidebar.jsx';
import ChatView from './components/ChatView.jsx';
import KnowledgeView from './components/KnowledgeView.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import * as db from './db.js';
import { streamChat } from './api.js';
import { isConfigured, loadSettings, saveSettings } from './settings.js';

export default function App() {
  const [sessions, setSessions] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [settings, setSettings] = useState(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 侧边栏：桌面默认展开，移动端（≤720px）默认收起
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(max-width: 720px)').matches;
  });
  // 主视图：chat（对话）| knowledge（知识词条库）
  const [view, setView] = useState('chat');
  const [allCards, setAllCards] = useState([]);
  // 每个会话独立的活动流：sid -> true（仅用于界面状态）；控制器等放在 streamsRef
  const [activeStreams, setActiveStreams] = useState({});
  const streamsRef = useRef({}); // sid -> { controller, asstId, partial, deleted }

  const apiConfigured = isConfigured(settings);
  const isStreamingHere = Boolean(currentId && activeStreams[currentId]);

  const isMobile = () =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches;

  // 初始化：读取历史会话；未检测到 API 时自动打开设置，提示用户填写
  useEffect(() => {
    db.listSessions().then(setSessions).catch(console.error);
    if (!isConfigured(loadSettings())) {
      setSettingsOpen(true);
    }
  }, []);

  // 词条库视图：每次进入时刷新全部词条
  useEffect(() => {
    if (view === 'knowledge') {
      db.listKnowledge().then(setAllCards).catch(console.error);
    }
  }, [view]);

  // 切换会话时加载其消息（并把该会话的词条卡片与小结附着到对应消息上）；
  // 若该会话有进行中的回复，把实时气泡合并回来，不丢内容
  useEffect(() => {
    if (!currentId) {
      setMessages([]);
      return;
    }
    let live = true;
    Promise.all([db.getMessages(currentId), db.getKnowledgeBySession(currentId), db.getSummariesBySession(currentId)])
      .then(([msgs, cards, summaries]) => {
        if (!live) return;
        const byMsg = {};
        cards.forEach((c) => {
          (byMsg[c.messageId] = byMsg[c.messageId] || { cards: [], summary: null }).cards.push(c);
        });
        summaries.forEach((sm) => {
          (byMsg[sm.messageId] = byMsg[sm.messageId] || { cards: [], summary: null }).summary = sm;
        });
        msgs = msgs.map((m) => {
          const attached = byMsg[m.id];
          if (!attached) return m;
          return {
            ...m,
            ...(attached.cards.length > 0 ? { cards: attached.cards } : {}),
            ...(attached.summary ? { summary: attached.summary } : {}),
          };
        });
        const st = streamsRef.current[currentId];
        let combined = msgs;
        if (st) {
          const inDb = msgs.some((m) => m.id === st.asstId);
          if (!inDb) {
            combined = [
              ...msgs,
              {
                id: st.asstId,
                sessionId: currentId,
                role: 'assistant',
                content: st.partial,
                createdAt: Date.now(),
                streaming: true,
              },
            ];
          } else if (st.partial) {
            combined = msgs.map((m) =>
              m.id === st.asstId ? { ...m, content: st.partial, streaming: true } : m
            );
          }
        }
        setMessages((prev) => {
          const prevBelongs = prev.every((m) => m.sessionId === currentId);
          if (!prevBelongs) return combined;
          const extra = prev.filter((m) => !combined.some((d) => d.id === m.id));
          return extra.length > 0 ? [...combined, ...extra] : combined;
        });
      })
      .catch(console.error);
    return () => {
      live = false;
    };
  }, [currentId]);

  const touchSession = useCallback(async (sid, patch = {}) => {
    const list = await db.listSessions();
    const cur = list.find((x) => x.id === sid);
    if (!cur) return;
    const next = { ...cur, ...patch, updatedAt: Date.now() };
    await db.putSession(next);
    setSessions((prev) => prev.map((x) => (x.id === sid ? next : x)).sort((a, b) => b.updatedAt - a.updatedAt));
  }, []);

  // 新建/切换会话都不打断其他会话正在进行的回复
  const handleNew = useCallback(() => {
    setCurrentId(null);
    setMessages([]);
    setView('chat');
    if (isMobile()) setSidebarOpen(false);
  }, []);

  const handleSelect = useCallback((id) => {
    if (id === currentId) return;
    setCurrentId(id);
    setView('chat');
    if (isMobile()) setSidebarOpen(false);
  }, [currentId]);

  const toggleView = useCallback(() => {
    setView((v) => (v === 'chat' ? 'knowledge' : 'chat'));
    if (isMobile()) setSidebarOpen(false);
  }, []);

  const openSettings = useCallback(() => {
    setSettingsOpen(true);
    if (isMobile()) setSidebarOpen(false);
  }, []);

  // 导出会话为 Markdown 文本，供用户收集成评测集
  const handleExport = useCallback(async (s) => {
    try {
      const msgs = await db.getMessages(s.id);
      if (!msgs.length) {
        window.alert('这个会话还没有内容，聊几句再导出吧。');
        return;
      }
      const lines = [
        `# ${s.title}`,
        '',
        `> Socoachrates 对话导出 · ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        '',
      ];
      for (const m of msgs) {
        const t = new Date(m.createdAt).toLocaleString('zh-CN', { hour12: false });
        const who = m.role === 'user' ? '用户' : 'Socoachrates';
        lines.push(`## ${who}（${t}）`, '', m.content || '（空消息）', '');
      }
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safe = (s.title || '对话').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      a.href = url;
      a.download = `Socoachrates-${safe}-${stamp}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      if (isMobile()) setSidebarOpen(false);
    } catch (err) {
      window.alert(`导出失败：${err?.message || '未知错误'}`);
    }
  }, []);

  const handleDelete = useCallback(
    async (s) => {
      if (!window.confirm(`删除会话「${s.title}」？聊天记录将被永久删除。`)) return;
      // 该会话若有进行中的回复，先取消（并标记，避免其落库成孤儿消息）
      const st = streamsRef.current[s.id];
      if (st) {
        st.deleted = true;
        st.controller.abort();
      }
      await db.deleteSession(s.id);
      if (currentId === s.id) {
        setCurrentId(null);
        setMessages([]);
      }
      setSessions((prev) => prev.filter((x) => x.id !== s.id));
      if (isMobile()) setSidebarOpen(false);
    },
    [currentId]
  );

  // 词条库操作
  const handleDeleteCard = useCallback(async (c) => {
    if (!window.confirm(`删除词条「${c.term}」？`)) return;
    await db.deleteKnowledge(c.id);
    setAllCards((prev) => prev.filter((x) => x.id !== c.id));
  }, []);

  const handleJumpToCardSession = useCallback((sid) => {
    setCurrentId(sid);
    setView('chat');
  }, []);

  const handleSend = useCallback(
    async (text) => {
      const content = text.trim();
      if (!content) return;

      // 未检测到 API：提示用户先去设置填写
      if (!apiConfigured) {
        setSettingsOpen(true);
        return;
      }

      // 没有当前会话时先创建
      let sid = currentId;
      if (!sid) {
        const s = { id: crypto.randomUUID(), title: '新对话', createdAt: Date.now(), updatedAt: Date.now() };
        await db.putSession(s);
        setSessions((prev) => [s, ...prev]);
        setCurrentId(s.id);
        sid = s.id;
      }

      // 只阻止"同一个会话"的并发发送；其他会话的流不受影响
      if (streamsRef.current[sid]) return;

      const userMsg = { id: crypto.randomUUID(), sessionId: sid, role: 'user', content, createdAt: Date.now() };
      await db.putMessage(userMsg);

      // 以数据库为上下文来源（已包含刚保存的用户消息），只带最近 20 轮
      const base = await db.getMessages(sid);
      const history = base.slice(-40);

      const asstId = crypto.randomUUID();
      const asstSeed = { id: asstId, sessionId: sid, role: 'assistant', content: '', createdAt: Date.now(), streaming: true };

      // 显示层：丢弃其他会话的残留、按当前会话重排，追加本条消息（切换竞态安全）
      setMessages((prev) => [...prev.filter((m) => m.sessionId === sid && m.id !== userMsg.id), userMsg, asstSeed]);

      // 新会话自动用首条消息命名
      const list = await db.listSessions();
      const cur = list.find((x) => x.id === sid);
      if (cur && cur.title === '新对话') {
        await touchSession(sid, { title: content.slice(0, 24) });
      }

      const controller = new AbortController();
      const st = { controller, asstId, partial: '', deleted: false };
      streamsRef.current[sid] = st;
      setActiveStreams((prev) => ({ ...prev, [sid]: true }));

      try {
        const { text, cards } = await streamChat({
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          messages: history,
          signal: controller.signal,
          onDelta: (_delta, fullText) => {
            // 词条块在回复末尾，流式过程中不显示标记与半成品 JSON
            const visible = fullText.includes('<knowledge>')
              ? fullText.slice(0, fullText.indexOf('<knowledge>'))
              : fullText;
            st.partial = visible;
            setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: visible } : m)));
          },
        });
        const finalText = text || '（无回复）';
        const cardObjs = cards.map((c) => ({
          id: crypto.randomUUID(),
          sessionId: sid,
          messageId: asstId,
          createdAt: Date.now(),
          ...c,
        }));
        const done = { ...asstSeed, content: finalText, streaming: false, cards: cardObjs };
        setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
        if (!st.deleted) {
          await db.putMessage({
            id: asstId,
            sessionId: sid,
            role: 'assistant',
            content: finalText,
            createdAt: asstSeed.createdAt,
          });
          if (cardObjs.length > 0) await db.putKnowledgeBatch(cardObjs);
          await touchSession(sid);
        }
      } catch (err) {
        const isAbort = err && err.name === 'AbortError';
        const finalText = st.partial || (isAbort ? '（已停止）' : `⚠️ ${err?.message || '请求失败'}`);
        const done = { ...asstSeed, content: finalText, streaming: false };
        setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
        if (!st.deleted) {
          await db.putMessage({
            id: asstId,
            sessionId: sid,
            role: 'assistant',
            content: finalText,
            createdAt: asstSeed.createdAt,
          });
        }
      } finally {
        delete streamsRef.current[sid];
        setActiveStreams((prev) => {
          const next = { ...prev };
          delete next[sid];
          return next;
        });
      }
    },
    [currentId, apiConfigured, settings, touchSession]
  );

  const handleStop = useCallback(() => {
    const st = currentId && streamsRef.current[currentId];
    if (st) st.controller.abort();
  }, [currentId]);

  // 结束对话并评分：不带新消息，直接把历史 + 特殊指令发给模型，生成小结卡片
  const handleSummarize = useCallback(async () => {
    if (!currentId) return;
    if (!apiConfigured) {
      setSettingsOpen(true);
      return;
    }
    if (streamsRef.current[currentId]) return;

    const base = await db.getMessages(currentId);
    if (base.length < 2) {
      window.alert('先聊上几句、把你的观点展开，再结束评分吧。');
      return;
    }
    const history = base.slice(-40);

    const asstId = crypto.randomUUID();
    const asstSeed = { id: asstId, sessionId: currentId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true };
    setMessages((prev) => [...prev, asstSeed]);

    const controller = new AbortController();
    const st = { controller, asstId, partial: '', deleted: false };
    streamsRef.current[currentId] = st;
    setActiveStreams((prev) => ({ ...prev, [currentId]: true }));

    // 流式过程中隐藏 <summary> 与 <knowledge> 标记及其后的半成品 JSON
    const stripMarkers = (t) => {
      const idxs = [t.indexOf('<summary>'), t.indexOf('<knowledge>')].filter((i) => i >= 0);
      return idxs.length > 0 ? t.slice(0, Math.min(...idxs)) : t;
    };

    try {
      const { text, summary } = await streamChat({
        baseUrl: settings.baseUrl,
        apiKey: settings.apiKey,
        model: settings.model,
        messages: history,
        summaryMode: true,
        signal: controller.signal,
        onDelta: (_delta, fullText) => {
          const visible = stripMarkers(fullText);
          st.partial = visible;
          setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: visible } : m)));
        },
      });
      const finalText = text || '（无回复）';
      const summaryObj = summary
        ? { id: crypto.randomUUID(), sessionId: currentId, messageId: asstId, createdAt: Date.now(), ...summary }
        : null;
      const done = { ...asstSeed, content: finalText, streaming: false, ...(summaryObj ? { summary: summaryObj } : {}) };
      setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
      if (!st.deleted) {
        await db.putMessage({
          id: asstId,
          sessionId: currentId,
          role: 'assistant',
          content: finalText,
          createdAt: asstSeed.createdAt,
        });
        if (summaryObj) await db.putSummary(summaryObj);
        await touchSession(currentId);
      }
    } catch (err) {
      const isAbort = err && err.name === 'AbortError';
      const finalText = st.partial || (isAbort ? '（已停止）' : `⚠️ ${err?.message || '请求失败'}`);
      const done = { ...asstSeed, content: finalText, streaming: false };
      setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
      if (!st.deleted) {
        await db.putMessage({
          id: asstId,
          sessionId: currentId,
          role: 'assistant',
          content: finalText,
          createdAt: asstSeed.createdAt,
        });
      }
    } finally {
      delete streamsRef.current[currentId];
      setActiveStreams((prev) => {
        const next = { ...prev };
        delete next[currentId];
        return next;
      });
    }
  }, [currentId, apiConfigured, settings, touchSession]);

  return (
    <div className={`app ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
      <Sidebar
        sessions={sessions}
        currentId={currentId}
        view={view}
        apiConfigured={apiConfigured}
        onSelect={handleSelect}
        onNew={handleNew}
        onDelete={handleDelete}
        onExport={handleExport}
        onToggleView={toggleView}
        onOpenSettings={openSettings}
        onToggle={() => setSidebarOpen((v) => !v)}
      />
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      {!sidebarOpen && (
        <button
          className="floating-toggle"
          title="展开侧边栏"
          aria-label="展开侧边栏"
          onClick={() => setSidebarOpen(true)}
        >
          ☰
        </button>
      )}
      {view === 'knowledge' ? (
        <KnowledgeView
          cards={allCards}
          sessions={sessions}
          onDelete={handleDeleteCard}
          onJump={handleJumpToCardSession}
          onBack={() => setView('chat')}
        />
      ) : (
        <ChatView
          messages={messages}
          streaming={isStreamingHere}
          hasSession={Boolean(currentId)}
          apiConfigured={apiConfigured}
          onOpenSettings={openSettings}
          onSend={handleSend}
          onStop={handleStop}
          onSummarize={handleSummarize}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={(s) => {
            const ok = saveSettings(s);
            if (!ok) {
              window.alert(
                '保存失败：浏览器禁止了本地存储（localStorage）。请检查隐私模式 / 站点数据设置后重试。'
              );
              return; // 保存失败不关闭弹窗
            }
            setSettings(s);
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
