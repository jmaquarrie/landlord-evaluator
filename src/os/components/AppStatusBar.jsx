import { createPortal } from 'react-dom';
// App-wide status banners (offline / queued sync, new release available) and toast stack.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Glyph, IconButton, TextButton, cx } from '../../components/ui.jsx';
import { captureScope, offlineBody, withQueueLock, flushOfflineQueue, offlineQueueCount } from '../../lib/offlineQueue.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { request } from '../api.js';
import { useSession } from '../session.jsx';
import { useStore } from '../../state/store.jsx';
import { showToast } from '../toast.js';
import { useAppUpdate } from '../useVersion.js';

const TOAST_TONE = {
  neutral: 'border-line bg-elevated text-ink',
  success: 'border-emerald-600/30 bg-elevated text-ink',
  warning: 'border-amber-500/35 bg-elevated text-ink',
  danger: 'border-rose-500/35 bg-elevated text-rose-700',
};

const TOAST_ICON = {
  neutral: { name: 'info', className: 'text-muted' },
  success: { name: 'check', className: 'text-emerald-700' },
  warning: { name: 'clock', className: 'text-amber-700' },
  danger: { name: 'ban', className: 'text-rose-700' },
};

function TopProgressBar() {
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  useEffect(() => {
    let delay = null;
    const onBusy = (e) => {
      if (e.detail) {
        if (!delay && !visibleRef.current) {
          delay = setTimeout(() => {
            delay = null;
            visibleRef.current = true;
            setVisible(true);
          }, 180);
        }
      } else {
        if (delay) { clearTimeout(delay); delay = null; }
        if (visibleRef.current) {
          visibleRef.current = false;
          setVisible(false);
        }
      }
    };
    window.addEventListener('nectar:busy', onBusy);
    return () => {
      window.removeEventListener('nectar:busy', onBusy);
      if (delay) clearTimeout(delay);
    };
  }, []);
  if (!visible) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[140] h-[2px] overflow-hidden bg-brand/15 no-print">
      <div className="anim-progress h-full w-full bg-brand" />
    </div>
  );
}

export default function AppStatusBar() {
  const { updateAvailable, serverVersion } = useAppUpdate();
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [legacy, setLegacy] = useState(0);
  const [queued, setQueued] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const store = useStore();
  const account = captureScope(useSession(), store.server);
  const scope = store.server.status === 'loading' ? null : account;
  const current = useRef();
  current.current = { scope, store };
  const running = useRef(false);
  const refreshQueue = useCallback(() => {
    if (scope) offlineQueueCount(scope).then(setQueued).catch(() => {});
  }, [scope]);

  const syncNow = useCallback(async (legacyOnly = false) => {
    if (!scope || running.current || current.current.scope !== scope) return;
    running.current = true;
    setSyncing(true);
    try {
      const res = await withQueueLock(() => flushOfflineQueue(async item => {
        if (scope !== current.current.scope) throw new Error('Account changed');
        const saved = await request(item.method, item.path, offlineBody(item), {cfg: current.current.store.server});
        if (saved?.deal_id && item.body?.checklist && scope === current.current.scope) {
          const { deals, updateDeal } = current.current.store;
          const deal = deals.find(d => d.id === saved.deal_id);
          if (deal) updateDeal(deal.id, { viewing: {
            ...deal.viewing, answers: item.body.checklist.answers,
            notes: saved.notes ?? deal.viewing?.notes,
            on: saved.scheduled_for?.slice(0, 10) || deal.viewing?.on,
          } });
        }
      }, legacyOnly ? undefined : scope));
      if (scope !== current.current.scope) return;
      if (legacyOnly) setLegacy(res.remaining);
      else setQueued(res.remaining);
      if (res.sent > 0) {
        showToast(res.sent === 1 ? 'Synced 1 offline item' : `Synced ${res.sent} offline items`, { tone: 'success' });
        window.dispatchEvent(new Event('nectar:offline-synced'));
      } else if (res.failed > 0) {
        showToast('Some offline items could not sync yet.', { tone: 'warning' });
      }
    } catch {
      showToast('Could not access offline storage.', { tone: 'warning' });
    } finally {
      running.current = false;
      setSyncing(false);
    }
  }, [scope]);

  useEffect(() => {
    if (!scope) { setQueued(0); return; }
    offlineQueueCount().then(setLegacy).catch(() => {});
    let disconnected = navigator.onLine === false;
    const onOffline = () => { disconnected = true; setOnline(false); };
    const onOnline = (event) => {
      if (!disconnected && event?.type === 'nectar:network-online') return;
      disconnected = false;
      setOnline(true);
      offlineQueueCount(scope).then((n) => {
        setQueued(n);
        if (n > 0) syncNow();
      }).catch(() => {});
    };
    if (disconnected) refreshQueue();
    else onOnline();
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
  }, [refreshQueue, syncNow, scope]);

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
      <TopProgressBar />
      {scope && legacy > 0 && online && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Older offline notes without an account · {legacy}
          <Button size="sm" disabled={syncing} onClick={async () => {
            if (await confirmDialog({ title: 'Sync older notes?', message: 'Only continue if the offline notes saved before this update belong to your current account and server.', confirmLabel: 'Sync to this account' })) await syncNow(true);
          }}>Review sync</Button>
        </div>
      )}
      {(!online || queued > 0) && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <div className="min-w-0 flex-1">
            {!online
              ? (queued > 0
                ? `You're offline. ${queued} ${queued === 1 ? 'item' : 'items'} queued to sync when you reconnect.`
                : "You're offline. Field notes will save locally and sync when you reconnect.")
              : `${queued} offline ${queued === 1 ? 'item is' : 'items are'} waiting to sync.`}
          </div>
          {online && queued > 0 && (
            <Button size="sm" variant="secondary" disabled={syncing} onClick={() => syncNow()}>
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

      {/* On the page itself, clear of the Ask button, in the same place as the Undo bar. */}
      {toasts.length > 0 && createPortal(
        <div
          aria-live="polite"
          className="pointer-events-none fixed left-3 right-28 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[90] flex flex-col items-start gap-2 lg:inset-x-3 lg:bottom-6 lg:items-center"
        >
          {toasts.map((t) => {
            const ic = TOAST_ICON[t.tone] || TOAST_ICON.neutral;
            return (
              <div
                key={t.id}
                role="status"
                className={cx(
                  'panel-pop anim-toast pointer-events-auto flex w-full max-w-sm items-center justify-between gap-2.5 px-3 py-2.5 text-xs',
                  TOAST_TONE[t.tone] || TOAST_TONE.neutral,
                )}
              >
                <Glyph name={ic.name} className={cx('shrink-0', ic.className)} />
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
            );
          })}
        </div>, document.body,
      )}
    </>
  );
}
