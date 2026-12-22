// Notes what happens in this browser for History › Logs: pages opened, buttons pressed, requests that
// failed and errors. Never what is typed. Kept by the server for 24 hours (server/src/domain/logs.js).
import { apiBase, getServerConfig } from '../state/sync.js';

const MAX = 200;
let waiting = [];
let timer = null;
let on = false;

export function logEvent(message, { level = 'info', details = {}, ms } = {}) {
  if (!on || apiBase(getServerConfig().url) === null) return;
  waiting.push({ at: new Date().toISOString(), level, message: String(message).slice(0, 500), ms, details: { page: pageOf(), ...details } });
  waiting = waiting.slice(-MAX);
  timer ||= setTimeout(send, 4000);
}

/** The page without anything after the ?, where filters and the code in a sign-in link are. */
const pageOf = () => window.location.hash.split('?')[0] || '#/';

async function send(last = false) {
  clearTimeout(timer);
  timer = null;
  const entries = waiting.splice(0, 100);
  if (!entries.length) return;
  const { url, token } = getServerConfig();
  try {
    await fetch(`${apiBase(url)}/api/logs`, {
      method: 'POST', keepalive: last === true, body: JSON.stringify({ entries }),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    if (waiting.length) timer ||= setTimeout(send, 4000);
  } catch {
    // Offline: keep them, so the log shows what happened once the server is back.
    waiting = [...entries, ...waiting].slice(-MAX);
    timer ||= setTimeout(send, 30000);
  }
}

const nameOf = (el) => (el.getAttribute('aria-label') || el.innerText || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);

export function startAppLog() {
  if (on) return;
  on = true;
  logEvent('App opened', { details: { browser: navigator.userAgent, screen: `${window.innerWidth} × ${window.innerHeight}` } });
  window.addEventListener('hashchange', () => logEvent(`Opened ${pageOf()}`));
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('button, a, [role="button"], [role="menuitem"], [role="tab"]');
    const name = el && nameOf(el);
    if (name) logEvent(`Pressed “${name}”`);
  }, true);
  window.addEventListener('error', (e) => e.message && logEvent(`Error: ${e.message}`, { level: 'error', details: { file: e.filename, line: e.lineno, stack: e.error?.stack } }));
  window.addEventListener('unhandledrejection', (e) => {
    if (e.reason?.name !== 'AbortError') logEvent(`Error: ${e.reason?.message || e.reason}`, { level: 'error', details: { stack: e.reason?.stack } });
  });
  window.addEventListener('pagehide', () => send(true));
}
