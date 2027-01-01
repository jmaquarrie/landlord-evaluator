import { setStreamConnected } from './refreshFallback.js';
// Real-time Server-Sent Events client and coalesced topic-based invalidation bus.
// Uses fetch streaming instead of EventSource so Bearer tokens and same-origin cookies both work.
import { useEffect } from 'react';
import { expandChangedTopics, topicsFromLiveEvent } from '../lib/liveTopics.js';
import { apiBase, getServerConfig } from '../state/sync.js';

const LOCAL_DEBOUNCE_MS = 80;
const REMOTE_DEBOUNCE_MS = 350;
const ECHO_SUPPRESS_MS = 900;

const pendingTopics = new Set();
const lastLocalFlushAt = new Map();
let flushTimer = null;
let flushIsLocal = false;

function dispatchExpanded(rawTopics, { source = 'remote' } = {}) {
  const expanded = expandChangedTopics(rawTopics);
  if (!expanded.size) return;

  if (source === 'local') {
    const now = Date.now();
    for (const t of rawTopics) lastLocalFlushAt.set(t, now);
  }

  const has = (t) => expanded.has('*') || expanded.has(t);
  if (has('queue') || has('approvals') || has('runs') || has('scheduled-emails')) window.dispatchEvent(new Event('nectar:queue'));
  if (has('approvals')) window.dispatchEvent(new Event('nectar:approvals'));
  if (
    has('notifications') || has('email') || has('whatsapp') || has('calls') || has('scans') || has('autopilot') ||
    has('tasks') || has('projects') || has('compliance') || has('viewings') || has('contacts') ||
    has('loans') || has('insurance') || has('tenancies') || has('deals') || has('rental-rules') || has('bank')
  ) {
    window.dispatchEvent(new Event('nectar:notifications'));
  }
  if (has('inbox-counts') || has('email') || has('calls')) {
    window.dispatchEvent(new Event('nectar:inbox-counts'));
  }
  if (source !== 'local' && (has('properties') || has('property-ownership') || has('entities'))) {
    window.dispatchEvent(new Event('nectar:properties'));
  }
  window.dispatchEvent(new CustomEvent('nectar:revalidate', { detail: { topics: expanded, source } }));
}

function flushPending() {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (!pendingTopics.size) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const topics = [...pendingTopics];
  const source = flushIsLocal ? 'local' : 'remote';
  pendingTopics.clear();
  flushIsLocal = false;
  dispatchExpanded(topics, { source });
}

/**
 * Queue one or more resource topics for coalesced, silent live revalidation.
 * Local mutations flush quickly (~80ms); remote bursts coalesce (~350ms).
 */
export function notifyTopicsChanged(topics, { source = 'remote' } = {}) {
  if (typeof window === 'undefined') return;
  const list = Array.isArray(topics) ? topics : [topics];
  const now = Date.now();
  let added = false;

  for (const raw of list) {
    if (!raw) continue;
    const topic = String(raw);
    if (source === 'remote') {
      // Suppress immediate self-echo for a topic we just flushed locally.
      // Never suppress inbound messaging or alert events so concurrent updates still show.
      const isRealtimeFeed = ['email', 'whatsapp', 'calls', 'approvals', 'notifications', 'scans', 'autopilot'].includes(topic);
      const localAt = lastLocalFlushAt.get(topic) || 0;
      if (!isRealtimeFeed && now - localAt < ECHO_SUPPRESS_MS) continue;
    }
    pendingTopics.add(topic);
    added = true;
  }

  if (!added) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

  if (source === 'local') {
    flushIsLocal = true;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flushPending, LOCAL_DEBOUNCE_MS);
  } else if (!flushTimer) {
    flushTimer = setTimeout(flushPending, REMOTE_DEBOUNCE_MS);
  }
}

function dispatchEventBlock(rawBlock) {
  let event = 'message';
  const dataLines = [];
  for (const line of rawBlock.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length && event === 'message') return;
  let payload = null;
  const raw = dataLines.join('\n');
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = raw;
    }
  }
  if (event === 'ready') return;
  const topics = topicsFromLiveEvent(event, payload);
  if (topics.length) notifyTopicsChanged(topics, { source: 'remote' });
  window.dispatchEvent(new CustomEvent('nectar:live-event', { detail: { event, payload } }));
}

export function useLiveEvents(enabled) {
  useEffect(() => {
    const onLocalChange = (e) => {
      const topic = e.detail?.topic;
      if (topic) notifyTopicsChanged(topic, { source: 'local' });
    };
    window.addEventListener('nectar:local-change', onLocalChange);
    return () => window.removeEventListener('nectar:local-change', onLocalChange);
  }, []);

  useEffect(() => {
    if (!enabled || typeof fetch !== 'function') return undefined;
    let stopped = false;
    let controller = null;
    let timer = null;
    let backoffMs = 2000;
    let missed = false;

    const schedule = () => {
      if (stopped) return;
      clearTimeout(timer);
      missed = true;
      setStreamConnected(false);
      const delay = backoffMs;
      backoffMs = Math.min(30000, Math.round(backoffMs * 1.7));
      timer = setTimeout(connect, delay);
    };

    const connect = async () => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const cfg = getServerConfig();
      const base = apiBase(cfg.url);
      if (base === null) return;

      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const res = await fetch(`${base}/api/events`, {
          method: 'GET',
          signal: controller.signal,
          credentials: 'same-origin',
          headers: {
            accept: 'text/event-stream',
            ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
          },
        });
        if (signal.aborted) return;
        if (!res.ok || !res.body) {
          // Stop retrying aggressively on auth failures.
          if (res.status === 401 || res.status === 403) return;
          schedule();
          return;
        }
        backoffMs = 2000;
        setStreamConnected(true);
        if (missed) notifyTopicsChanged(['*']);
        missed = false;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, idx).replace(/\r\n/g, '\n');
            buffer = buffer.slice(idx + 2);
            dispatchEventBlock(block);
          }
        }
        if (!stopped && !signal.aborted) schedule();
      } catch (e) {
        if (!stopped && e?.name !== 'AbortError') schedule();
      }
    };

    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setStreamConnected(false);
        hiddenAt = Date.now();
        clearTimeout(timer);
        controller?.abort();
      } else {
        backoffMs = 2000;
        if (hiddenAt && Date.now() - hiddenAt > 5000) {
          notifyTopicsChanged(['*'], { source: 'remote' });
        } else {
          flushPending();
        }
        hiddenAt = 0;
        connect();
      }
    };
    const onOnline = () => {
      backoffMs = 2000;
      notifyTopicsChanged(['*'], { source: 'remote' });
      connect();
    };

    connect();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      setStreamConnected(false);
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled]);
}
