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

/** "192.168.1.152:8787/" -> "http://192.168.1.152:8787" */
export function cleanServer(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  return `${u.protocol}//${u.host}`;
}

/** Chrome only lets the extension call the server once you've allowed that address. */
export function originPattern(server) {
  const u = new URL(server);
  return `${u.protocol}//${u.hostname}/*`;
}

export async function hasServerPermission(server) {
  try { return await chrome.permissions.contains({ origins: [originPattern(server)] }); } catch { return false; }
}

/** Calls the NectarOS API. Throws an Error with a plain-English message. */
export async function api(settings, method, path, body) {
  if (!settings.server) throw new Error('Set the NectarOS address in the extension settings first.');
  let res;
  try {
    res = await fetch(`${settings.server}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(settings.token ? { Authorization: `Bearer ${settings.token}` } : {}),
        'X-Actor': 'extension',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Can't reach NectarOS at ${settings.server}. Are you on your home network, and is the server running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = data?.error || `NectarOS answered ${res.status}`;
    const err = new Error(res.status === 401 ? `${msg}. Sign in again in the extension settings.` : msg);
    err.status = res.status;
    throw err;
  }
  return data;
}
