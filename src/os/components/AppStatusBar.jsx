// App-wide status banners (offline / queued sync, new release available) and toast stack.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconButton, TextButton, cx } from '../../components/ui.jsx';
import { flushOfflineQueue, offlineQueueCount } from '../../lib/offlineQueue.js';
import { api } from '../api.js';
import { showToast } from '../toast.js';
import { useAppUpdate } from '../useVersion.js';

const TOAST_TONE = {
  neutral: 'border-line bg-surface text-ink',
  success: 'border-good/30 bg-surface text-ink',
  warning: 'border-warn/35 bg-surface text-ink',
  danger: 'border-bad/35 bg-surface text-bad',
};

export default function AppStatusBar() {
  const { updateAvailable, serverVersion } = useAppUpdate();
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [queued, setQueued] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const refreshQueue = useCallback(() => {
    offlineQueueCount().then(setQueued).catch(() => {});
  }, []);

  const syncNow = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await flushOfflineQueue((item) => {
        const method = String(item.method || 'POST').toUpperCase();
        if (method === 'PATCH') return api.patch(item.path, item.body);
        if (method === 'PUT') return api.put(item.path, item.body);
        if (method === 'DELETE') return api.del(item.path);
        return api.post(item.path, item.body);
      });
      setQueued(res.remaining);
      if (res.sent > 0) {
        showToast(res.sent === 1 ? 'Synced 1 offline item' : `Synced ${res.sent} offline items`, { tone: 'success' });
        window.dispatchEvent(new Event('nectar:offline-synced'));
      } else if (res.failed > 0) {
        showToast('Some offline items could not sync yet.', { tone: 'warning' });
      }
    } finally {
      setSyncing(false);
    }
  }, [syncing]);

  useEffect(() => {
    refreshQueue();
    const onOffline = () => setOnline(false);
    const onOnline = () => {
      setOnline(true);
      offlineQueueCount().then((n) => {
        setQueued(n);
        if (n > 0) syncNow();
      }).catch(() => {});
    };
    const onQueue = () => refreshQueue();
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('nectar:network-offline', onOffline);
    window.addEventListener('nectar:network-online', onOnline);
    window.addEventListener('nectar:offline-queue', onQueue);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('nectar:network-offline', onOffline);
      window.removeEventListener('nectar:network-online', onOnline);
      window.removeEventListener('nectar:offline-queue', onQueue);
    };
  }, [refreshQueue, syncNow]);

  const dismissToast = useCallback((id) => {
    const t = timers.current.get(id);
    if (t) { clearTimeout(t); timers.current.delete(id); }
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    const onToast = (e) => {
      const detail = e?.detail;
      if (!detail?.message) return;
      setToasts((prev) => [...prev.slice(-3), detail]);
      const ms = detail.duration ?? 4000;
      if (ms > 0) {
        const timer = setTimeout(() => dismissToast(detail.id), ms);
        timers.current.set(detail.id, timer);
      }
    };
    window.addEventListener('nectar:toast', onToast);
    return () => {
      window.removeEventListener('nectar:toast', onToast);
      for (const t of timers.current.values()) clearTimeout(t);
      timers.current.clear();
    };
  }, [dismissToast]);

  return (
    <>
      {(!online || queued > 0) && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-ink">
          <div className="min-w-0 flex-1">
            {!online
              ? (queued > 0
                ? `You're offline. ${queued} ${queued === 1 ? 'item' : 'items'} queued to sync when you reconnect.`
                : "You're offline. Field notes will save locally and sync when you reconnect.")
              : `${queued} offline ${queued === 1 ? 'item is' : 'items are'} waiting to sync.`}
          </div>
          {online && queued > 0 && (
            <Button size="sm" variant="secondary" disabled={syncing} onClick={syncNow}>
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          )}
        </div>
      )}

      {updateAvailable && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/25 bg-brand-soft px-3 py-2 text-xs text-ink">
          <div className="min-w-0 flex-1">
            A new version of NectarOS{serverVersion ? ` (v${serverVersion})` : ''} is ready.
          </div>
          <Button size="sm" variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      )}

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-3 left-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-end gap-2 sm:left-auto lg:bottom-5 lg:right-5"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={cx(
                'panel-pop pointer-events-auto flex w-full max-w-sm items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs shadow-lg',
                TOAST_TONE[t.tone] || TOAST_TONE.neutral,
              )}
            >
              <span className="min-w-0 flex-1">{t.message}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {t.action?.label && (
                  <TextButton onClick={() => { t.action.onClick?.(); dismissToast(t.id); }}>
                    {t.action.label}
                  </TextButton>
                )}
                <IconButton label="Dismiss" onClick={() => dismissToast(t.id)} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
