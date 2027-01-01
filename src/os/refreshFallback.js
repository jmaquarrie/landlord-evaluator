// useLoad already refreshes on live events. Keep a slower safety check for missed writes.
let connected = false;
export function setStreamConnected(value) {
  if (value === connected) return;
  connected = value;
  window.dispatchEvent(new Event('nectar:stream'));
}
export const streamConnected = () => connected;

export function watchFallback(refresh, { timed = false } = {}) {
  let timer;
  const schedule = () => {
    clearInterval(timer);
    if (document.hidden) return;
    timer = setInterval(() => {
      if (!document.hidden && globalThis.navigator?.onLine !== false) refresh();
    }, connected && !timed ? 300000 : 60000);
  };
  schedule();
  document.addEventListener('visibilitychange', schedule);
  window.addEventListener('nectar:stream', schedule);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', schedule);
    window.removeEventListener('nectar:stream', schedule);
  };
}
