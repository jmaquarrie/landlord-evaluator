// Settings shared by the popup and the options page. Kept in chrome.storage.local on this
// computer only (not synced), because the sign-in token is in here.
export const DEFAULT_SERVER = 'http://192.168.1.152:8787';

export async function loadSettings() {
  const s = await chrome.storage.local.get(['server', 'token', 'signedInAs']);
  return { server: s.server || '', token: s.token || '', signedInAs: s.signedInAs || '' };
}

export async function saveSettings(patch) {
  await chrome.storage.local.set(patch);
}

const isHomeName = (host) => /^[\d.]+$/.test(host) || host.startsWith('[') || !host.includes('.') || /\.(lan|local|home|internal|localhost)$/i.test(host);

/**
 * "192.168.1.152:8787/" -> "http://192.168.1.152:8787", "app.example.com" -> "https://app.example.com".
 * A web address is always https, so a password never crosses the internet unprotected.
 */
export function cleanServer(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Not a web address');
  return `${isHomeName(u.hostname) ? u.protocol : 'https:'}//${u.host}`;
}

/** Chrome only lets the extension call the server once you've allowed that address. */
export function originPattern(server) {
  const u = new URL(server);
  return `${u.protocol}//${u.hostname}/*`;
}

export async function hasServerPermission(server) {
  try { return await chrome.permissions.contains({ origins: [originPattern(server)] }); } catch { return false; }
}

/**
 * Calls the NectarOS API. Throws an Error with a plain-English message. The error has `gate: true`
 * when the address has its own sign-in page (Cloudflare Access) and this browser isn't through it,
 * and `twoStep: true` when NectarOS wants the code from an authenticator app.
 */
export async function api(settings, method, path, body) {
  if (!settings.server) throw new Error('Set the NectarOS address in the extension settings first.');
  const fail = (message, extra) => { throw Object.assign(new Error(message), extra); };
  let res;
  try {
    res = await fetch(`${settings.server}${path}`, {
      method,
      // Cookies carry this browser's pass through a sign-in page in front of NectarOS. NectarOS
      // itself goes by the token, so one is always sent: with none, it would go by the cookie of
      // whoever is signed in to the app in this browser, and refuse.
      credentials: 'include',
      redirect: 'manual',
      cache: 'no-store',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${settings.token || 'none'}`,
        'X-Actor': 'extension',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const home = isHomeName(new URL(settings.server).hostname);
    fail(`Can't reach NectarOS at ${settings.server}. ${home ? 'Are you on your home network, and is the server running?' : 'Check the spelling, and that the address opens NectarOS in this browser.'}`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  // NectarOS always answers in JSON and never sends an API call elsewhere, so this is something in front of it.
  if (res.type === 'opaqueredirect' || (!data && [401, 403].includes(res.status))) {
    fail(`${settings.server} has its own sign-in page, and this browser isn't signed in to it.`, { gate: true });
  }
  if (!data && res.status >= 500) fail(`${settings.server} answers, but NectarOS behind it doesn't (error ${res.status}). Is the server running?`, { status: res.status });
  if (!data) fail(`Something answers at ${settings.server}, but it isn't NectarOS. Check the address.`, { status: res.status });
  if (!res.ok) {
    const msg = data.error || `NectarOS answered ${res.status}`;
    const expired = res.status === 401 && path !== '/api/auth/login';
    fail(expired ? `${msg.replace(/: sign in again$/, '')}. Sign in again in the extension settings.` : msg, { status: res.status, twoStep: !!data.details?.twoStep });
  }
  return data;
}

/** Checks NectarOS is what answers, before a sign-in is sent there. */
export async function checkServer(server) {
  const health = await api({ server }, 'GET', '/api/health');
  if (health.ok !== true) throw new Error(`Something answers at ${server}, but it isn't NectarOS. Check the address.`);
}

/** An error as HTML for the status box, with a way through the sign-in page when that is the trouble. */
export function errorHtml(e, server, then = 'try again') {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return esc(e.message) + (e.gate ? ` <a href="${esc(server)}" target="_blank" rel="noopener">Sign in there</a>, then ${esc(then)}.` : '');
}
