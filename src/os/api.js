// Talking to the NectarOS server. The address and session token come from sync.js
// (Settings > Server, saved in this browser).
import { useCallback, useEffect, useRef, useState } from 'react';
import { readTopicsForApiPath, shouldReloadForTopics, topicForApiPath } from '../lib/liveTopics.js';
import { apiBase, getServerConfig } from '../state/sync.js';
import { logEvent } from './appLog.js';

let activeReadTracker = null;
let quietDepth = 0;

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
    this.quiet = false; // part of a page this account hasn't got: left out without a word (ErrorNotice)
  }
}

export function serverConfigured() {
  return apiBase(getServerConfig().url) !== null;
}

// No reason came back, so the reply is from whatever sits in front of NectarOS, or it was cut off.
const plainStatus = (status) => ([502, 503, 504].includes(status)
  ? `NectarOS stopped answering part way (${status}). It may be restarting. Wait a minute, refresh, and check whether it worked before trying again.`
  : `Server replied ${status}`);

/** request('GET', '/api/properties', undefined, { query: { entity_id } }) */
export async function request(method, path, body, { query, cfg = getServerConfig(), signal } = {}) {
  const base = apiBase(cfg.url);
  if (base === null) throw new ApiError(0, 'No server set. Add it in Settings > Server.');
  if (method === 'GET' && activeReadTracker) {
    for (const topic of readTopicsForApiPath(path)) activeReadTracker.add(topic);
  }
  const params = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : null;
  const qs = params ? '?' + params.toString() : '';
  const url = `${base}${path}${qs}`;
  const reply = method === 'GET' && body === undefined && !signal
    ? await sharedFetch(url, cfg, params)
    : await send(url, method, body, cfg, signal);
  // After a change, the next read must not join a request that started before it.
  if (method !== 'GET') {
    inFlight.clear();
    for (const key of remembered.keys()) if (key.includes('|["settings",')) remembered.delete(key);
  }
  let data = null;
  try {
    data = reply.text ? JSON.parse(reply.text) : null;
  } catch {
    data = reply.text;
  }
  const hidden = method === 'GET' && data?.details?.noAccess === true;
  if (!reply.ok && !hidden) logEvent(`${method} ${path.split('?')[0]} refused: ${data?.error || reply.status}`, { level: reply.status >= 500 ? 'error' : 'warning', details: { status: reply.status } });
  if (!reply.ok) {
    const error = new ApiError(reply.status, data?.error || plainStatus(reply.status), data?.details);
    error.quiet = hidden;
    throw error;
  }
  if (method !== 'GET' && /^\/api\/(?:properties|property-ownership|investor\/complete|import)(?:\/|$)/.test(path)) {
    window.dispatchEvent(new Event('nectar:properties'));
  }
  // A change here may have started a recipe action that can still be paused (Countdowns.jsx).
  if (method !== 'GET' && /^\/api\/(?:runs|recipes|approvals|email|calls|tasks|deals)(?:\/|$)/.test(path)) {
    window.dispatchEvent(new Event('nectar:actions'));
  }
  if (method !== 'GET' && typeof window !== 'undefined') {
    const evt = topicForApiPath(path, method);
    if (evt?.resource) {
      window.dispatchEvent(new CustomEvent('nectar:local-change', { detail: { topic: evt.resource } }));
    }
  }
  return data;
}

async function send(url, method, body, cfg, signal) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  let res;
  try {
    res = await fetch(url, {
      method,
      signal,
      headers: {
        ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}),
        ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch (e) {
    if (e?.name !== 'AbortError') {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('nectar:network-offline'));
      logEvent(`Couldn't reach the server: ${method} ${url.split('?')[0]}`, { level: 'error', details: { reason: e?.message } });
    }
    throw new ApiError(0, "Can't reach the server. Check the address and that it's running.");
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('nectar:network-online'));
  return { ok: res.ok, status: res.status, text: await res.text() };
}

const BACKGROUND_GET_RE = /\/api\/(?:runs\/countdowns|email\/changes|health|notifications|research\?summary=true)(?:[/?]|$)/;
let activeGets = 0;
function trackBusy(url, promise) {
  if (typeof window === 'undefined' || quietDepth > 0 || BACKGROUND_GET_RE.test(url)) return promise;
  activeGets += 1;
  if (activeGets === 1) window.dispatchEvent(new CustomEvent('nectar:busy', { detail: true }));
  return promise.finally(() => {
    activeGets = Math.max(0, activeGets - 1);
    if (activeGets === 0) window.dispatchEvent(new CustomEvent('nectar:busy', { detail: false }));
  });
}

// Several parts of a screen often ask for the same list at the same moment (settings, field
// definitions, contacts...). Identical GETs in flight share one request; each caller parses its
// own copy of the reply, so one can't change another's data. Nothing is kept once the reply is
// in, so data is never stale.
const inFlight = new Map();
function sharedFetch(url, cfg, params) {
  // Match equivalent filters regardless of construction order. Preserve the wire URL.
  const start = params ? url.lastIndexOf('?') : -1;
  params?.sort();
  const key = JSON.stringify([cfg.token, start < 0 ? url : url.slice(0, start), params?.toString() || '']);
  let pending = inFlight.get(key);
  if (!pending) {
    pending = trackBusy(url, send(url, 'GET', undefined, cfg).finally(() => {
      // A write may have cleared this entry and a newer read may already own its key.
      if (inFlight.get(key) === pending) inFlight.delete(key);
    }));
    inFlight.set(key, pending);
  }
  return pending;
}

export const api = {
  get: (path, query, signal) => request('GET', path, undefined, { query, signal }),
  post: (path, body) => request('POST', path, body),
  patch: (path, body) => request('PATCH', path, body),
  put: (path, body) => request('PUT', path, body),
  del: (path) => request('DELETE', path),
};

/** Builds a download/view URL for an attachment (token in header isn't possible for <a>, so fetch). */
export function openAttachment(att) {
  const elsewhere = att.link_url || (/^application\/vnd\.google-apps/.test(att.mime || '') && att.drive_file_id && `https://drive.google.com/open?id=${encodeURIComponent(att.drive_file_id)}`);
  if (elsewhere) { window.open(elsewhere, '_blank', 'noopener'); return Promise.resolve(); }
  return openFile(`/api/attachments/file/${att.id}`);
}

/** The contents of an attachment, for showing a photo on the page. */
export const fileBlob = (id) => blobAt(`/api/attachments/file/${id}`);
export async function fileAt(path) {
  const cfg = getServerConfig();
  const res = await fetch(`${apiBase(cfg.url)}${path}`, {
    headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
  });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error || 'Could not open the file');
  return { blob: await res.blob(), name: nameOf(res) };
}
/** A call's recording, fetched through the server, which holds the Vapi key. */
export const recordingBlob = (id) => blobAt(`/api/calls/${encodeURIComponent(id)}/recording`);
const blobAt = async (path) => (await fileAt(path)).blob;
// Only these open in a tab. A web page or drawing opened from here would run as the app, with your
// sign-in, so anything else is saved instead.
const OPENS = /^(application\/pdf|image\/(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff)|text\/plain|audio\/[\w.+-]+|video\/[\w.+-]+)$/;
const nameOf = (res) => {
  const head = res.headers.get('content-disposition') || '';
  const name = /filename\*=UTF-8''([^;]+)/.exec(head)?.[1];
  return name ? decodeURIComponent(name) : /filename="([^"]+)"/.exec(head)?.[1] || null;
};
function saveAs(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** Saves a file made in the browser. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  saveAs(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Saves a file the server holds, under the name the server gives it. */
export async function saveFrom(path) {
  const { blob, name } = await fileAt(path);
  saveBlob(blob, name || 'file');
}

/** Asks the server to make a file, then saves it under the name the server gives it. */
export async function saveFile(path, body, fallback) {
  const cfg = getServerConfig();
  let res;
  try {
    res = await fetch(`${apiBase(cfg.url)}${path}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
    });
  } catch { throw new ApiError(0, 'Could not reach the server. Try again.'); }
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error || 'Could not make the file');
  const url = URL.createObjectURL(await res.blob());
  saveAs(url, nameOf(res) || fallback);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Opens a file the server serves (PDF, photo) in a new tab, sending the sign-in token. */
export async function openFile(path) {
  const { blob, name } = await fileAt(path);
  const url = URL.createObjectURL(blob);
  if (OPENS.test(blob.type.split(';')[0])) window.open(url, '_blank', 'noopener');
  else saveAs(url, name || 'file');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// The last reply for screens that ask to be remembered, so going back to one shows it at once
// while a fresh copy loads. Held in memory only, and separately for each sign-in.
const remembered = new Map();
const REMEMBER = 30;
const memoryKey = (key) => `${getServerConfig().token || ''}|${key}`;
function remember(key, data) {
  remembered.delete(memoryKey(key));
  remembered.set(memoryKey(key), data);
  if (remembered.size > REMEMBER) remembered.delete(remembered.keys().next().value);
}
/** A dropped connection or server fault says nothing about the data already on screen. */
const temporary = (error) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

/**
 * Loads data and reloads when `key` changes. `loader` returns a promise.
 * With `{ remember: true }` the last reply for that key is shown straight away while it reloads;
 * the key must then be unique across the app.
 * Returns { data, error, loading, refreshing, reload, setData }.
 */
export function useLoad(loader, key, { remember: keep = false, topics: explicitTopics = null, live = true } = {}) {
  const recall = () => (keep ? remembered.get(memoryKey(key)) ?? null : null);
  const [state, setState] = useState(() => {
    const data = recall();
    return { key, data, error: null, loading: data === null, refreshing: data !== null };
  });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const requestId = useRef(0);
  const trackedTopicsRef = useRef(new Set(explicitTopics || []));
  const lastJsonRef = useRef(null);
  const lastSilentAtRef = useRef(0);
  const silentTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(silentTimerRef.current);
    };
  }, []);

  const callLoader = useCallback((silent = false) => {
    const seen = new Set(explicitTopics || []);
    const prevTracker = activeReadTracker;
    activeReadTracker = seen;
    if (silent) quietDepth += 1;
    let promise;
    try {
      promise = loaderRef.current();
    } finally {
      activeReadTracker = prevTracker;
      if (silent) quietDepth = Math.max(0, quietDepth - 1);
    }
    if (seen.size) trackedTopicsRef.current = seen;
    return promise;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explicitTopics ? explicitTopics.join('|') : '']);

  const run = useCallback(async () => {
    clearTimeout(silentTimerRef.current);
    silentTimerRef.current = null;
    const id = ++requestId.current;
    // Loading means "nothing to show yet": a reload keeps the old data on screen, without a flash.
    setState((s) => {
      const kept = Object.is(s.key, key) && s.data !== null ? s.data : recall();
      return { key, data: kept, loading: kept === null, refreshing: kept !== null, error: null };
    });
    try {
      const data = await callLoader(false);
      if (id !== requestId.current || !mountedRef.current) return;
      try { lastJsonRef.current = JSON.stringify(data); } catch { lastJsonRef.current = null; }
      if (keep) remember(key, data);
      setState({ key, data, error: null, loading: false });
    } catch (error) {
      if (id !== requestId.current || !mountedRef.current) return;
      if (keep && !temporary(error)) remembered.delete(memoryKey(key));
      setState((s) => ({ key, data: keep && temporary(error) ? s.data : null, error, loading: false }));
    }
  }, [key, keep, callLoader]);

  const silentRun = useCallback(async () => {
    if (!mountedRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const now = Date.now();
    const wait = 400 - (now - lastSilentAtRef.current);
    if (wait > 0) {
      if (!silentTimerRef.current) {
        silentTimerRef.current = setTimeout(() => {
          silentTimerRef.current = null;
          silentRun();
        }, wait);
      }
      return;
    }
    lastSilentAtRef.current = now;
    const id = ++requestId.current;
    try {
      const data = await callLoader(true);
      if (id !== requestId.current || !mountedRef.current) return;
      let nextJson = null;
      try { nextJson = JSON.stringify(data); } catch { nextJson = null; }
      if (nextJson !== null && nextJson === lastJsonRef.current) return;
      lastJsonRef.current = nextJson;
      if (keep) remember(key, data);
      setState({ key, data, error: null, loading: false });
    } catch {
      // Keep existing data visible on a silent background refresh failure.
    }
  }, [key, keep, callLoader]);

  useEffect(() => {
    lastJsonRef.current = null;
    trackedTopicsRef.current = new Set(explicitTopics || []);
    run();
    return () => { requestId.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // Keep a confirmation snapshot stable until explicitly refreshed.
  useEffect(() => {
    if (!live) return;
    window.addEventListener('nectar:refresh', run);
    return () => window.removeEventListener('nectar:refresh', run);
  }, [run, live]);

  // Live SSE updates and local modal/record saves silently revalidate matching views.
  useEffect(() => {
    if (!live) return;
    const onRevalidate = (e) => {
      const changed = e.detail?.topics;
      if (shouldReloadForTopics(trackedTopicsRef.current, changed)) {
        silentRun();
      }
    };
    window.addEventListener('nectar:revalidate', onRevalidate);
    return () => window.removeEventListener('nectar:revalidate', onRevalidate);
  }, [silentRun, live]);

  const setData = useCallback((fn) => setState((s) => {
    const data = typeof fn === 'function' ? fn(s.data) : fn;
    try { lastJsonRef.current = JSON.stringify(data); } catch { lastJsonRef.current = null; }
    if (keep) remember(key, data);
    return { ...s, data };
  }), [key, keep]);
  const recalled = Object.is(key, state.key) ? null : recall();
  const visible = Object.is(key, state.key) ? state : { data: recalled, loading: recalled === null, error: null };
  return { ...visible, reload: run, setData };
}

export async function loadAll(resource, query={}) {
  const result = [];
  while (true) {
    const rows = await api.get('/api/'+resource,{...query,limit:5000,offset:result.length});
    result.push(...rows);
    if (rows.length < 5000) return result;
  }
}
