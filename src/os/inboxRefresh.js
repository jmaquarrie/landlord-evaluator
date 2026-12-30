export function watchInbox(email, calls) {
  let mailTimer, callTimer;
  function refresh() {
    if (document.hidden) return;
    if (email) email();
    if (calls) calls();
  }
  // A batch of incoming messages should trigger a single recount.
  function live({ detail }) {
    if (document.hidden) return;
    if (detail?.event === 'email' && email && !mailTimer) {
      mailTimer = setTimeout(() => { mailTimer = null; if (!document.hidden) email(); }, 300);
    }
    if (detail?.event === 'call' && calls && !callTimer) {
      callTimer = setTimeout(() => { callTimer = null; if (!document.hidden) calls(); }, 300);
    }
  }
  const timer = setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('nectar:live-event', live);
  return () => {
    clearInterval(timer);
    clearTimeout(mailTimer);
    clearTimeout(callTimer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('nectar:live-event', live);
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
    if (document.hidden) return;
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
  document.addEventListener('visibilitychange', visibility);
  start();
  return () => {
    document.removeEventListener('visibilitychange', visibility);
    stop();
  };
}
