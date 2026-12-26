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
  localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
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

export async function listOfflineItems(scope) {
  let items;
  if (hasIndexedDB()) {
    try {
      items = [...await idbAll(), ...readFallback()];
    } catch {
      items = readFallback();
    }
  } else {
    items = readFallback();
  }
  return items.filter(x => x.scope ? x.scope === scope : !scope).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

export async function enqueueOfflineItem(item) {
  const entry = {
    id: item.id || newQueueId(),
    scope: item.scope,
    file: item.file,
    method: item.method || 'POST',
    path: item.path,
    body: item.body,
    label: item.label || 'Offline item',
    createdAt: item.createdAt || new Date().toISOString(),
  };
  if (hasIndexedDB() && !readFallback().some(x => x.id === entry.id)) {
    try {
      await idbPut(entry);
      notify();
      return entry;
    } catch (error) {
      if (item.file || item.id) throw error;
      // Fall through to localStorage.
    }
  }
  if (item.file) throw new Error("Cannot save this photo offline. Keep the original and retry when connected.");
  const items = readFallback().filter(x => x.id !== entry.id);
  items.push(entry);
  writeFallback(items);
  notify();
  return entry;
}

export async function removeOfflineItem(id) {
  const local = readFallback();
  if (local.some(x => x.id === id)) writeFallback(local.filter(x => x.id !== id));
  else if (hasIndexedDB()) await idbDelete(id);
  notify();
}

export async function offlineQueueCount(scope) {
  const items = await listOfflineItems(scope);
  return items.length;
}

/**
 * Flush queued items in order using `sendFn(entry)`.
 * Items that fail with a network error (status === 0) or 5xx stay queued;
 * Keep account-bound captures for retry, even if permissions or validation failed.
 */
export async function flushOfflineQueue(sendFn, scope) {
  const items = await listOfflineItems(scope);
  let sent = 0;
  let failed = 0;
  const blocked = new Set();
  for (const item of items) {
    if (blocked.has(item.path)) continue;
    try {
      await sendFn(item);
      await removeOfflineItem(item.id);
      sent += 1;
    } catch (e) {
      const status = e?.status;
      if (!item.scope && typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        await removeOfflineItem(item.id);
        failed += 1;
      } else {
        failed += 1;
        if (item.method === 'PATCH') blocked.add(item.path);
        // Stop on network outage or auth error so we preserve order.
        if (status === 0 || status === 401 || status === undefined) break;
      }
    }
  }
  return { sent, failed, remaining: await offlineQueueCount(scope) };
}

// Serialise replay with fresh checklist saves so a late retry cannot overwrite a newer edit.
let pending = Promise.resolve();
export function withQueueLock(work) {
  if (globalThis.navigator?.locks) return navigator.locks.request('nectar:offline-sync', work);
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

export function captureScope(session, server) {
  const id = session.status === 'ready' && session.me?.user?.id;
  return id && server.url ? JSON.stringify([server.url, id]) : null;
}

export function offlineBody(item) {
  if (!item.file) return item.body;
  const form = new FormData();
  form.append('file', item.file, item.file.name);
  return form;
}

export async function pendingViewing(scope, path) {
  if (!scope) return {};
  const items = await listOfflineItems(scope);
  return Object.assign({}, ...items.filter(x => x.scope === scope && x.path === path && x.method === 'PATCH').map(x => x.body));
}

export function saveInspection(scope, path, body, send) {
  return withQueueLock(async () => {
    const queued = await pendingViewing(scope, path);
    if (!queued.checklist) {
      try { return await send(); }
      catch (e) { if (e.status !== 0 || !scope) throw e; }
    }
    // Each checklist is a full snapshot. Keep only the newest, including any explicitly saved notes.
    await enqueueOfflineItem({
      id: JSON.stringify([scope, path]), scope, method: 'PATCH', path,
      body: { ...queued, ...body }, label: 'Viewing checklist',
    });
    return null;
  });
}
