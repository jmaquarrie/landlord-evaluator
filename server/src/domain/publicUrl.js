// The address people and outside services use to reach this app: Settings > Domain, or PUBLIC_URL in
// .env until one is saved. Everything that writes a link or a callback asks here, so changing the
// setting changes them all at once.
//
// Two addresses, because a domain often has a sign-in page in front of it (Cloudflare Access):
// - `address`: links in emails, alerts and calendars, sign-in links, and callbacks from Vapi, Twilio,
//   FreeAgent and Google.
// - `localAddress` (optional): what programs on the home network use (Hermes, n8n, the Chrome
//   extension). They can't get past a sign-in page. Blank means they use the domain too.
//
// The saved value is kept in memory per database, so reading it costs nothing on each request.
import { isIP } from 'node:net';
import { badRequest } from './errors.js';
import { setting } from './settings.js';

export const DOMAIN_KEY = 'domain';
const saved = new WeakMap();

/** "app.example.com/" -> "https://app.example.com". Home network names and numbers get http. '' for blank. */
export function cleanAddress(raw, label = 'Domain') {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url;
  try { url = new URL(typed ? text : `https://${text}`); } catch { throw badRequest(`${label}: that doesn't look like an address. Try app.example.com`); }
  if (!/^https?:$/.test(url.protocol)) throw badRequest(`${label}: the address must start with https:// or http://`);
  if (url.username || url.password) throw badRequest(`${label}: leave out the user name and password`);
  if (url.pathname !== '/' || url.search || url.hash) throw badRequest(`${label}: enter only the address, with nothing after it, like https://app.example.com`);
  const local = isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || /\.(lan|local|home|internal)$/i.test(url.hostname);
  if (!typed && local) return cleanAddress(`http://${text}`, label);
  return url.origin;
}

export const cleanDomain = (value) => ({
  address: cleanAddress(value?.address),
  localAddress: cleanAddress(value?.localAddress, 'Home network address'),
});

/** Read the setting again. Called when the server starts and whenever settings are saved. */
export async function loadDomain(db) {
  let value = { address: '', localAddress: '' };
  try { value = cleanDomain(await setting(db, DOMAIN_KEY)); } catch { /* an unusable value counts as none */ }
  saved.set(db, value);
  return value;
}

export const savedDomain = (db) => (db && saved.get(db)) || { address: '', localAddress: '' };

/** The app's address with no trailing slash, or '' when none is known. */
export const publicUrl = (db, env = process.env) => savedDomain(db).address || String(env?.PUBLIC_URL || '').trim().replace(/\/+$/, '');

/** The address for programs on the home network. */
export const machineUrl = (db, env = process.env) => savedDomain(db).localAddress || publicUrl(db, env);

/** The app's address, or failing that the one this request came in on. */
export const urlFor = (db, env, req) => publicUrl(db, env) || (req?.headers?.host ? `${req.protocol || 'http'}://${req.headers.host}` : '');

/** The same callback on the saved domain. Google refuses plain http, so `secure` keeps the .env one then. */
export function onDomain(db, uri, { secure = false } = {}) {
  const { address } = savedDomain(db);
  if (!address || !uri || !URL.canParse(uri) || (secure && !address.startsWith('https:'))) return uri;
  return address + new URL(uri).pathname;
}

/** Sign-in settings (FreeAgent, Google Drive) whose return address follows the domain as it changes. */
export const withDomain = (db, cfg, opts) => cfg && { ...cfg, get redirectUri() { return onDomain(db, cfg.redirectUri, opts); } };

/**
 * Open the app's health page at `address` from here, to see what an outside service would get:
 * ok, a sign-in page in the way, another site, or nothing at all.
 */
export async function checkAddress(address, { fetchImpl = fetch } = {}) {
  const base = cleanAddress(address);
  if (!base) throw badRequest('Enter a domain first');
  let res;
  try {
    res = await fetchImpl(`${base}/api/health`, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch {
    return { address: base, state: 'unreachable' };
  }
  const to = res.headers?.get?.('location') || '';
  if (/cloudflareaccess\.com|\/cdn-cgi\/access\//i.test(to) || [401, 403].includes(res.status)) return { address: base, state: 'sign-in' };
  if (res.status >= 300 && res.status < 400) {
    const target = URL.canParse(to, base) ? new URL(to, base).origin : null;
    return { address: base, state: 'redirect', to: target === base ? null : target };
  }
  const body = await res.json().catch(() => null);
  return { address: base, state: res.ok && body?.ok === true && typeof body.version === 'string' ? 'ok' : 'other' };
}
