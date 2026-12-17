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
  const [settings, setSettings] = useState(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 每个会话独立的活动流：sid -> true（仅用于界面状态）；控制器等放在 streamsRef
  const [activeStreams, setActiveStreams] = useState({});
  const streamsRef = useRef({}); // sid -> { controller, asstId, partial, deleted }

  const apiConfigured = isConfigured(settings);
  const isStreamingHere = Boolean(currentId && activeStreams[currentId]);

  // 初始化：读取历史会话；未检测到 API 时自动打开设置，提示用户填写
  useEffect(() => {
    db.listSessions().then(setSessions).catch(console.error);
    if (!isConfigured(loadSettings())) {
      setSettingsOpen(true);
    }
  }, []);

  // 切换会话时加载其消息；若该会话有进行中的回复，把实时气泡合并回来，不丢内容
  useEffect(() => {
    if (!currentId) {
      setMessages([]);
      return;
    }
    let live = true;
    db.getMessages(currentId)
      .then((msgs) => {
        if (!live) return;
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
  }, []);

  const handleSelect = useCallback((id) => {
    if (id === currentId) return;
    setCurrentId(id);
  }, [currentId]);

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
    },
    [currentId]
  );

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
        const full = await streamChat({
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          messages: history,
          signal: controller.signal,
          onDelta: (_delta, fullText) => {
            st.partial = fullText;
            setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: fullText } : m)));
          },
        });
        const finalText = full || '（无回复）';
        setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: finalText, streaming: false } : m)));
        if (!st.deleted) {
          await db.putMessage({ id: asstId, sessionId: sid, role: 'assistant', content: finalText, createdAt: asstSeed.createdAt });
          await touchSession(sid);
        }
      } catch (err) {
        const isAbort = err && err.name === 'AbortError';
        const finalText = st.partial || (isAbort ? '（已停止）' : `⚠️ ${err?.message || '请求失败'}`);
        setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: finalText, streaming: false } : m)));
        if (!st.deleted) {
          await db.putMessage({ id: asstId, sessionId: sid, role: 'assistant', content: finalText, createdAt: asstSeed.createdAt });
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
        streaming={isStreamingHere}
        hasSession={Boolean(currentId)}
        apiConfigured={apiConfigured}
        onOpenSettings={() => setSettingsOpen(true)}
        onSend={handleSend}
        onStop={handleStop}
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
