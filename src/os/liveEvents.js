// Real-time Server-Sent Events client for instant notification and approval updates.
// Uses fetch streaming instead of EventSource so Bearer tokens and same-origin cookies both work.
import { useEffect } from 'react';
import { apiBase, getServerConfig } from '../state/sync.js';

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
  if (event === 'approval') {
    window.dispatchEvent(new Event('nectar:approvals'));
    window.dispatchEvent(new Event('nectar:notifications'));
  } else if (['scan', 'email', 'whatsapp', 'call', 'autopilot', 'notification', 'update'].includes(event)) {
    window.dispatchEvent(new Event('nectar:notifications'));
  }
  window.dispatchEvent(new CustomEvent('nectar:live-event', { detail: { event, payload } }));
}

export function useLiveEvents(enabled) {
  useEffect(() => {
    if (!enabled || typeof fetch !== 'function') return undefined;
    let stopped = false;
    let controller = null;
    let timer = null;
    let backoffMs = 2000;

    const schedule = () => {
      if (stopped) return;
      clearTimeout(timer);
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
        if (!res.ok || !res.body) {
          // Stop retrying aggressively on auth failures.
          if (res.status === 401 || res.status === 403) return;
          schedule();
          return;
        }
        backoffMs = 2000;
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
        if (!stopped) schedule();
      } catch (e) {
        if (!stopped && e?.name !== 'AbortError') schedule();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(timer);
        controller?.abort();
      } else {
        backoffMs = 2000;
        connect();
      }
    };
    const onOnline = () => {
      backoffMs = 2000;
      connect();
    };

    connect();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled]);
}
