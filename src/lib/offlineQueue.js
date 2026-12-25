// Offline capture queue backed by IndexedDB with a seamless localStorage fallback.
// Used for field notes (and future quick captures) created while offline or on flaky signal.

const DB_NAME = 'nectaros-offline';
const DB_VERSION = 1;
const STORE_NAME = 'queue';
const FALLBACK_KEY = 'nectar:offline-queue';

function notify() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('nectar:offline-queue'));
  }
}

function hasIndexedDB() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(items) {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // Storage quota full or unavailable.
  }
}

function newQueueId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function idbAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbPut(entry) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => { db.close(); resolve(entry); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function idbDelete(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export async function listOfflineItems() {
  let items;
  if (hasIndexedDB()) {
    try {
      items = await idbAll();
    } catch {
      items = readFallback();
    }
  } else {
    items = readFallback();
  }
  return [...items].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

export async function enqueueOfflineItem(item) {
  const entry = {
    id: item.id || newQueueId(),
    method: item.method || 'POST',
    path: item.path,
    body: item.body,
    label: item.label || 'Offline item',
    createdAt: item.createdAt || new Date().toISOString(),
  };
  if (hasIndexedDB()) {
    try {
      await idbPut(entry);
      notify();
      return entry;
    } catch {
      // Fall through to localStorage.
    }
  }
  const items = readFallback();
  items.push(entry);
  writeFallback(items);
  notify();
  return entry;
}

export async function removeOfflineItem(id) {
  if (hasIndexedDB()) {
    try {
      await idbDelete(id);
      notify();
      return;
    } catch {
      // Fall through to localStorage.
    }
  }
  writeFallback(readFallback().filter((x) => x.id !== id));
  notify();
}

export async function offlineQueueCount() {
  const items = await listOfflineItems();
  return items.length;
}

/**
 * Flush queued items in order using `sendFn(entry)`.
 * Items that fail with a network error (status === 0) or 5xx stay queued;
 * permanent 4xx errors are dropped so they do not block the queue.
 */
export async function flushOfflineQueue(sendFn) {
  const items = await listOfflineItems();
  let sent = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await sendFn(item);
      await removeOfflineItem(item.id);
      sent += 1;
    } catch (e) {
      const status = e?.status;
      if (typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        await removeOfflineItem(item.id);
        failed += 1;
      } else {
        failed += 1;
        // Stop on network outage or auth error so we preserve order.
        if (status === 0 || status === 401 || status === undefined) break;
      }
    }
  }
  return { sent, failed, remaining: await offlineQueueCount() };
}
