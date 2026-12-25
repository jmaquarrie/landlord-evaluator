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
