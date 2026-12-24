// Each deal stage's column settings (closed, won, completion). The server's copy wins; this device keeps
// the last one it saw, so the board and the menu's count agree and still work with no server.
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useSession } from './session.jsx';

const KEY = 'nectaros:deal_stage_meta';
const CHANGED = 'nectar:stage-meta';
const isMeta = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function readLocalStageMeta() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '{}');
    return isMeta(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeLocalStageMeta(meta) {
  try {
    localStorage.setItem(KEY, JSON.stringify(meta));
  } catch {
    // Private browsing may limit storage.
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: meta }));
}

/** The stage settings, kept up to date when a column is changed on the board. */
export function useStageMeta() {
  const session = useSession();
  const [meta, setMeta] = useState(readLocalStageMeta);
  useEffect(() => {
    const sync = (e) => setMeta(e.detail);
    window.addEventListener(CHANGED, sync);
    return () => window.removeEventListener(CHANGED, sync);
  }, []);
  useEffect(() => {
    if (session.status !== 'ready') return;
    api.get('/api/config/settings')
      .then((all) => { if (isMeta(all?.deal_stage_meta)) writeLocalStageMeta(all.deal_stage_meta); })
      .catch(() => {});
  }, [session.status]);
  return meta;
}
