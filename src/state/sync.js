// Optional server sync. With no server set, the app works exactly as before (browser only).
// The server address comes from VITE_API_URL at build time, or from Assumptions > Server sync,
// which saves it in this browser. Use "same-origin" when the server also serves the app.
const SERVER_KEY = 'brr-deal-finder:server';

export function getServerConfig() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SERVER_KEY) || '{}');
  } catch {
    saved = {};
  }
  const envUrl = import.meta.env?.VITE_API_URL;
  return { url: saved.url ?? envUrl ?? '', token: saved.token ?? '' };
}

export function setServerConfig(cfg) {
  localStorage.setItem(SERVER_KEY, JSON.stringify({ url: cfg.url?.trim() || '', token: cfg.token?.trim() || '' }));
}

export function apiBase(url) {
  if (!url) return null;
  if (url === 'same-origin') return '';
  return url.replace(/\/+$/, '');
}

export async function api(cfg, method, path, body) {
  const base = apiBase(cfg.url);
  if (base === null) throw new Error('No server set');
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw Object.assign(new Error(data?.error || `Server replied ${res.status}`), { status: res.status });
  return data;
}

/** The part of the app state the server stores. */
export function syncable(state) {
  const { deals, assumptions, buyBox, settings, areaRents } = state;
  return { deals, assumptions, buyBox, settings, areaRents };
}
