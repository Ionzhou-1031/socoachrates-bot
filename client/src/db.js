// IndexedDB 封装：会话（sessions）、消息（messages）、知识词条（knowledge）、话题小结（summaries），刷新页面后数据不丢。
const DB_NAME = 'socoachrates-bot';
const DB_VERSION = 3;

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('messages')) {
          const store = db.createObjectStore('messages', { keyPath: 'id' });
          store.createIndex('sessionId', 'sessionId', { unique: false });
        }
        if (!db.objectStoreNames.contains('knowledge')) {
          const store = db.createObjectStore('knowledge', { keyPath: 'id' });
          store.createIndex('sessionId', 'sessionId', { unique: false });
          store.createIndex('messageId', 'messageId', { unique: false });
        }
        if (!db.objectStoreNames.contains('summaries')) {
          const store = db.createObjectStore('summaries', { keyPath: 'id' });
          store.createIndex('sessionId', 'sessionId', { unique: false });
          store.createIndex('messageId', 'messageId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

/** 在单个 object store 上执行一次事务；fn 返回的 IDBRequest 结果会在事务完成后 resolve */
function tx(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const store = t.objectStore(storeName);
        const req = fn(store);
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

export async function listSessions() {
  const all = await tx('sessions', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getSession(id) {
  return tx('sessions', 'readonly', (s) => s.get(id));
}

export async function putSession(session) {
  return tx('sessions', 'readwrite', (s) => s.put(session));
}

export async function getMessages(sessionId) {
  const list = await tx('messages', 'readonly', (s) => s.index('sessionId').getAll(sessionId));
  return list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function putMessage(message) {
  return tx('messages', 'readwrite', (s) => s.put(message));
}

// ---------- 知识词条 ----------
export async function putKnowledgeBatch(cards) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction('knowledge', 'readwrite');
        const store = t.objectStore('knowledge');
        cards.forEach((c) => store.put(c));
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

export async function listKnowledge() {
  const all = await tx('knowledge', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getKnowledgeBySession(sessionId) {
  return tx('knowledge', 'readonly', (s) => s.index('sessionId').getAll(sessionId));
}

export async function deleteKnowledge(id) {
  return tx('knowledge', 'readwrite', (s) => s.delete(id));
}

// ---------- 话题小结（结束对话并评分） ----------
export async function putSummary(summary) {
  return tx('summaries', 'readwrite', (s) => s.put(summary));
}

export async function getSummariesBySession(sessionId) {
  return tx('summaries', 'readonly', (s) => s.index('sessionId').getAll(sessionId));
}

/** 删除会话及其全部消息、词条与小结 */
export function deleteSession(id) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(['sessions', 'messages', 'knowledge', 'summaries'], 'readwrite');
        t.objectStore('sessions').delete(id);
        const purge = (storeName) => {
          const cursorReq = t.objectStore(storeName).index('sessionId').openCursor(IDBKeyRange.only(id));
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
              cursor.delete();
              cursor.continue();
            }
          };
        };
        purge('messages');
        purge('knowledge');
        purge('summaries');
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}
