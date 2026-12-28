// Hook for server-synced saved views with localStorage cache and browser-only fallback.
import { useCallback, useEffect, useState } from 'react';
import { api, useLoad } from './api.js';
import { useSession } from './session.jsx';

const cacheKey = (scope) => `nectaros:saved-views:${scope}`;

function readCache(scope) {
  try {
    const raw = JSON.parse(localStorage.getItem(cacheKey(scope)) || '[]');
    return Array.isArray(raw) ? raw.filter((v) => v?.name) : [];
  } catch {
    return [];
  }
}

function writeCache(scope, list) {
  try {
    localStorage.setItem(cacheKey(scope), JSON.stringify(list));
  } catch { /* Private browsing may block storage. */ }
}

export function useSavedViews(scope, { server = true } = {}) {
  const session = useSession();
  const ready = Boolean(server && session?.status === 'ready');
  const [views, setViews] = useState(() => readCache(scope));

  const remote = useLoad(
    () => (ready ? api.get('/api/saved-views', { scope }).catch(() => null) : Promise.resolve(null)),
    `saved-views:${scope}:${ready}`,
  );

  useEffect(() => {
    if (!ready || !Array.isArray(remote.data)) return;
    setViews(remote.data);
    writeCache(scope, remote.data);
  }, [ready, remote.data, scope]);

  const save = useCallback(async (name, config = {}, { is_shared = false } = {}) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    const optimistic = {
      id: `local:${Date.now()}:${trimmed.toLowerCase()}`,
      scope,
      name: trimmed,
      config,
      is_shared: Boolean(is_shared),
    };
    setViews((prev) => {
      const idx = prev.findIndex((v) => v.name.toLowerCase() === trimmed.toLowerCase());
      const next = idx >= 0
        ? prev.map((v, i) => (i === idx ? { ...v, name: trimmed, config, is_shared: Boolean(is_shared) } : v))
        : [...prev, optimistic];
      writeCache(scope, next);
      return next;
    });
    if (!ready) return optimistic;
    try {
      const saved = await api.post('/api/saved-views', { scope, name: trimmed, config, is_shared });
      setViews((prev) => {
        const next = prev.map((v) => (v.name.toLowerCase() === trimmed.toLowerCase() ? saved : v));
        writeCache(scope, next);
        return next;
      });
      return saved;
    } catch {
      return optimistic;
    }
  }, [ready, scope]);

  const remove = useCallback(async (idOrName) => {
    const match = views.find((v) => v.id === idOrName || v.name === idOrName);
    setViews((prev) => {
      const next = prev.filter((v) => v.id !== idOrName && v.name !== idOrName);
      writeCache(scope, next);
      return next;
    });
    if (ready && match?.id && !String(match.id).startsWith('local:')) {
      try {
        await api.del(`/api/saved-views/${encodeURIComponent(match.id)}`);
      } catch { /* Keep local state clean; reload reconciles. */ }
    }
  }, [ready, scope, views]);

  return { views, save, remove, loading: remote.loading };
}
