import { beforeEach, describe, expect, it } from 'vitest';
import {
  enqueueOfflineItem,
  flushOfflineQueue,
  listOfflineItems,
  offlineQueueCount,
} from './offlineQueue.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('offlineQueue', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = new EventTarget();
  });

  it('enqueues, lists in order, and counts offline items', async () => {
    await enqueueOfflineItem({ path: '/api/agent/activity/note', body: { text: 'First' }, createdAt: '2026-12-25T10:00:00Z' });
    await enqueueOfflineItem({ path: '/api/agent/activity/note', body: { text: 'Second' }, createdAt: '2026-12-25T10:01:00Z' });
    expect(await offlineQueueCount()).toBe(2);
    const items = await listOfflineItems();
    expect(items.map((x) => x.body.text)).toEqual(['First', 'Second']);
  });

  it('flushes items successfully when online', async () => {
    await enqueueOfflineItem({ path: '/api/agent/activity/note', body: { text: 'Note A' } });
    const sent = [];
    const res = await flushOfflineQueue(async (item) => { sent.push(item.body.text); });
    expect(res).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(sent).toEqual(['Note A']);
  });

  it('retains items on transient network failure and drops permanent 4xx errors', async () => {
    await enqueueOfflineItem({ path: '/api/agent/activity/note', body: { text: 'Bad' }, createdAt: '2026-12-25T10:00:00Z' });
    await enqueueOfflineItem({ path: '/api/agent/activity/note', body: { text: 'Later' }, createdAt: '2026-12-25T10:01:00Z' });

    const res = await flushOfflineQueue(async (item) => {
      if (item.body.text === 'Bad') {
        const err = new Error('bad');
        err.status = 400;
        throw err;
      }
      const err = new Error('offline');
      err.status = 0;
      throw err;
    });

    expect(res.sent).toBe(0);
    expect(res.failed).toBe(2);
    expect(res.remaining).toBe(1);
    const remaining = await listOfflineItems();
    expect(remaining[0].body.text).toBe('Later');
  });
});

describe('viewing captures', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = new EventTarget();
  });

  it('retains the latest checklist and saved notes only for their server and account', async () => {
    const { saveInspection, pendingViewing, captureScope } = await import('./offlineQueue.js');
    const scope = (id, url) => captureScope({status: 'ready', me: {user: {id}}}, {url});
    const account = scope('a', 'server'), path = '/api/viewings/1';
    const body = n => ({ checklist: { answers: { roof: n } } });
    const offline = () => { throw Object.assign(new Error(), {status: 0}); };
    await saveInspection(account, path, { ...body(1), notes: 'Leak' }, offline);
    await saveInspection(account, path, body(2), () => { throw new Error('Out of order'); });
    expect(await offlineQueueCount(account)).toBe(1);
    expect(await pendingViewing(account, path)).toEqual({ ...body(2), notes: 'Leak' });
    expect(await offlineQueueCount(scope('b','server'))).toBe(0);
    expect(await offlineQueueCount(scope('a','other'))).toBe(0);
    expect((await flushOfflineQueue(offline, account)).remaining).toBe(1);
    expect((await flushOfflineQueue(async () => {}, account)).sent).toBe(1);
  });

  it('keeps a rejected queued save and surfaces direct validation errors', async () => {
    const { saveInspection } = await import('./offlineQueue.js');
    const reject = () => { throw Object.assign(new Error('Invalid'), {status: 422}); };
    await expect(saveInspection('a','/test',{},reject)).rejects.toThrow('Invalid');
    expect(await offlineQueueCount('a')).toBe(0);
    await enqueueOfflineItem({ scope: 'a', path: '/test' });
    expect((await flushOfflineQueue(reject, 'a')).remaining).toBe(1);
  });

  it('reports unavailable photo storage and full text storage', async () => {
    await expect(enqueueOfflineItem({scope: 'a', file: new Blob(['image'])})).rejects.toThrow('photo');
    localStorage.setItem = () => { throw new Error('Full'); };
    await expect(enqueueOfflineItem({scope: 'a', body: {notes:'note'}})).rejects.toThrow('Full');
  });
});
