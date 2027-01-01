import { streamConnected, watchFallback } from './refreshFallback.js';

// Event delivery is already coalesced by useLoad. Only poll for time-based changes or missed events.
export function watchInbox(email, calls, timed = false) {
  function refresh() {
    if (document.hidden) return;
    if (email) email();
    if (calls) calls();
  }
  const stop = watchFallback(refresh, { timed });
  document.addEventListener('visibilitychange', refresh);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', refresh);
  };
}

// Stop the long poll offscreen. On return, catch up even when a change happened
// before the new listener connected. An old request cannot restart its loop.
export function watchEmailChanges(read, changed, resume) {
  let controller, timer;
  function stop() {
    clearTimeout(timer);
    controller?.abort();
  }
  function start() {
    stop();
    if (document.hidden || streamConnected()) return;
    controller = new AbortController();
    const { signal } = controller;
    async function wait() {
      try {
        const result = await read(signal);
        if (signal.aborted) return;
        if (result.changed) changed();
        timer = setTimeout(wait, 100);
      } catch {
        if (!signal.aborted) timer = setTimeout(wait, 5000);
      }
    }
    wait();
  }
  function visibility() {
    start();
    if (!document.hidden) resume();
  }
  window.addEventListener('nectar:stream', start);
  document.addEventListener('visibilitychange', visibility);
  start();
  return () => {
    window.removeEventListener('nectar:stream', start);
    document.removeEventListener('visibilitychange', visibility);
    stop();
  };
}
