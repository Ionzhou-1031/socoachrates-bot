import { useCallback, useEffect, useRef, useState } from 'react';
import Sidebar from './components/Sidebar.jsx';
import ChatView from './components/ChatView.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import * as db from './db.js';
import { streamChat } from './api.js';
import { isConfigured, loadSettings, saveSettings } from './settings.js';

export default function App() {
  const [sessions, setSessions] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [streaming, setStreaming] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const abortRef = useRef(null);

  const apiConfigured = isConfigured(settings);

  // 初始化：读取历史会话；未检测到 API 时自动打开设置，提示用户填写
  useEffect(() => {
    db.listSessions().then(setSessions).catch(console.error);
    if (!isConfigured(loadSettings())) {
      setSettingsOpen(true);
    }
  }, []);

  // 切换会话时加载其消息；合并而非覆盖，避免把刚发出、正在流式的消息冲掉
  useEffect(() => {
    if (!currentId) {
      setMessages([]);
      return;
    }
    let live = true;
    db.getMessages(currentId)
      .then((msgs) => {
        if (!live) return;
        setMessages((prev) => {
          const prevBelongs = prev.every((m) => m.sessionId === currentId);
          if (!prevBelongs) return msgs;
          const extra = prev.filter((m) => !msgs.some((d) => d.id === m.id));
          return extra.length > 0 ? [...msgs, ...extra] : msgs;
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

  const handleNew = useCallback(() => {
    if (streaming) abortRef.current?.abort();
    setCurrentId(null);
    setMessages([]);
  }, [streaming]);

  const handleSelect = useCallback((id) => {
    if (id === currentId) return;
    setCurrentId(id);
  }, [currentId]);

  const handleDelete = useCallback(
    async (s) => {
      if (!window.confirm(`删除会话「${s.title}」？聊天记录将被永久删除。`)) return;
      await db.deleteSession(s.id);
      if (currentId === s.id) {
        setCurrentId(null);
        setMessages([]);
      }
      setSessions((prev) => prev.filter((x) => x.id !== s.id));
    },
    [currentId]
  );

  const handleSend = useCallback(
    async (text) => {
      if (streaming) return;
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

      const userMsg = { id: crypto.randomUUID(), sessionId: sid, role: 'user', content, createdAt: Date.now() };
      await db.putMessage(userMsg);

      // 以数据库为上下文来源（已包含刚保存的用户消息），只带最近 20 轮
      const base = await db.getMessages(sid);
      const history = base.slice(-40);

      const asstId = crypto.randomUUID();
      const asstSeed = { id: asstId, sessionId: sid, role: 'assistant', content: '', createdAt: Date.now(), streaming: true };
      // 去重：会话切换的加载 effect 可能已把 userMsg 放进 prev
      setMessages((prev) => [...prev.filter((m) => m.id !== userMsg.id), userMsg, asstSeed]);

      // 新会话自动用首条消息命名
      const list = await db.listSessions();
      const cur = list.find((x) => x.id === sid);
      if (cur && cur.title === '新对话') {
        await touchSession(sid, { title: content.slice(0, 24) });
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);

      let partial = '';
      try {
        const full = await streamChat({
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          messages: history,
          signal: controller.signal,
          onDelta: (_delta, fullText) => {
            partial = fullText;
            setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: fullText } : m)));
          },
        });
        const done = { ...asstSeed, content: full || '（无回复）', streaming: false };
        setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
        await db.putMessage({
          id: done.id,
          sessionId: done.sessionId,
          role: done.role,
          content: done.content,
          createdAt: done.createdAt,
        });
        await touchSession(sid);
      } catch (err) {
        const isAbort = err && err.name === 'AbortError';
        const finalText = partial || (isAbort ? '（已停止）' : `⚠️ ${err?.message || '请求失败'}`);
        const done = { ...asstSeed, content: finalText, streaming: false };
        setMessages((prev) => prev.map((m) => (m.id === asstId ? done : m)));
        await db.putMessage({
          id: done.id,
          sessionId: done.sessionId,
          role: done.role,
          content: done.content,
          createdAt: done.createdAt,
        });
      } finally {
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [streaming, currentId, apiConfigured, settings, touchSession]
  );

  return (
    <div className="app">
      <Sidebar
        sessions={sessions}
        currentId={currentId}
        apiConfigured={apiConfigured}
        onSelect={handleSelect}
        onNew={handleNew}
        onDelete={handleDelete}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <ChatView
        messages={messages}
        streaming={streaming}
        hasSession={Boolean(currentId)}
        apiConfigured={apiConfigured}
        onOpenSettings={() => setSettingsOpen(true)}
        onSend={handleSend}
        onStop={() => abortRef.current?.abort()}
      />
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={(s) => {
            saveSettings(s);
            setSettings(s);
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
