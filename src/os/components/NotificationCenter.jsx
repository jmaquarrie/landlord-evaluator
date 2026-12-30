// Notification Center: top-right bell button + provider + lazy drawer loader.
import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Glyph, cx } from '../../components/ui.jsx';
import { api } from '../api.js';
import { listenForAlerts } from '../push.js';
import { entityFilter, useSession } from '../session.jsx';

const NotificationCenterDrawer = lazy(() => import('./NotificationCenterDrawer.jsx'));

const NotificationCenterContext = createContext(null);
const POLL_INTERVAL_MS = 180000;

export function NotificationCenterProvider({ children }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const entityId = entityFilter(session).entity_id || null;
  const reqIdRef = useRef(0);
  useEffect(listenForAlerts, []);

  const load = useCallback(async ({ includeDismissed = showDismissed, silent = false } = {}) => {
    if (session.status !== 'ready') {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const reqId = ++reqIdRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await api.get('/api/notifications', {
        ...(entityId ? { entity_id: entityId } : {}),
        ...(includeDismissed ? { include_dismissed: 'true' } : {}),
      });
      if (reqId === reqIdRef.current) {
        setData(res);
        setError(null);
      }
    } catch (err) {
      if (reqId === reqIdRef.current) {
        setError(err);
      }
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, [session.status, entityId, showDismissed]);

  useEffect(() => {
    if (session.status !== 'ready') {
      setData(null);
      return undefined;
    }
    load({ includeDismissed: showDismissed, silent: Boolean(data) });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.status, session.me?.user?.id, entityId, showDismissed]);

  useEffect(() => {
    if (open && session.status === 'ready') {
      load({ includeDismissed: showDismissed, silent: Boolean(data) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (session.status !== 'ready') return undefined;
    let pending = null;
    const onRefresh = () => load({ includeDismissed: showDismissed, silent: true });
    const scheduleRefresh = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(pending);
      pending = setTimeout(onRefresh, 250);
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible') onRefresh();
    };
    window.addEventListener('nectar:notifications', scheduleRefresh);
    window.addEventListener('nectar:approvals', scheduleRefresh);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') onRefresh();
    }, POLL_INTERVAL_MS);
    return () => {
      clearTimeout(pending);
      window.removeEventListener('nectar:notifications', scheduleRefresh);
      window.removeEventListener('nectar:approvals', scheduleRefresh);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      clearInterval(timer);
    };
  }, [session.status, load, showDismissed]);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const total = data?.total || 0;
    try {
      if (total > 0 && typeof navigator.setAppBadge === 'function') {
        Promise.resolve(navigator.setAppBadge(total)).catch(() => {});
      } else if (typeof navigator.clearAppBadge === 'function') {
        Promise.resolve(navigator.clearAppBadge()).catch(() => {});
      }
    } catch {
      // Badging API unavailable or rejected.
    }
  }, [data?.total]);

  const value = useMemo(
    () => ({
      open,
      setOpen,
      toggle: () => setOpen((o) => !o),
      close: () => setOpen(false),
      showDismissed,
      setShowDismissed,
      data,
      setData,
      loading,
      error,
      reload: (opts) => load(opts),
    }),
    [open, showDismissed, data, loading, error, load],
  );

  return (
    <NotificationCenterContext.Provider value={value}>
      {children}
    </NotificationCenterContext.Provider>
  );
}

export function useNotificationCenter() {
  return useContext(NotificationCenterContext);
}

/** Bell button for the top-right desktop top bar and mobile header. */
export function NotificationBellButton({ mobile = false }) {
  const nc = useNotificationCenter();
  if (!nc) return null;
  const total = nc.data?.total || 0;
  const urgent = nc.data?.urgentCount || 0;
  const badge = total > 99 ? '99+' : String(total);
  const ariaLabel = total > 0
    ? `Notifications (${total} item${total === 1 ? '' : 's'} needing attention)`
    : 'Notifications';

  return (
    <button
      type="button"
      data-tour={mobile ? 'notifications-mobile' : 'notifications'}
      onClick={nc.toggle}
      aria-expanded={nc.open}
      aria-haspopup="dialog"
      aria-label={ariaLabel}
      title={ariaLabel}
      className={cx(
        'relative flex shrink-0 items-center justify-center rounded-lg transition',
        mobile ? 'h-9 w-9 text-menu-ink/80 hover:bg-menu-soft hover:text-menu-ink' : 'h-8 w-8 text-muted hover:bg-paper hover:text-ink',
        nc.open && (mobile ? 'bg-menu-soft' : 'bg-paper'),
      )}
    >
      <Glyph name="bell" className={mobile ? 'h-[18px] w-[18px]' : 'h-4 w-4'} />
      {total > 0 && (
        <span
          aria-hidden="true"
          className={cx(
            'absolute -right-0.5 -top-0.5 flex min-w-[17px] items-center justify-center rounded-full px-1 text-2xs font-semibold leading-[17px] text-white tabular-nums ring-2',
            mobile ? 'ring-menu' : 'ring-surface',
            urgent > 0 ? 'bg-rose-600' : 'bg-solid',
          )}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

/** Expandable right-hand Notification Center panel (loads lazily on open). */
export function NotificationCenterPanel() {
  const nc = useNotificationCenter();
  if (!nc?.open || typeof document === 'undefined') return null;
  return (
    <Suspense fallback={null}>
      <NotificationCenterDrawer />
    </Suspense>
  );
}
