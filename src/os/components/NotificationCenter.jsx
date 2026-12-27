// Notification Center: top-right bell button + expandable right-hand panel showing
// items needing attention in reverse chronological order (most recent at the top),
// with hide-only dismissal and relevant per-item actions.
import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Tag, cx, TextButton, Segmented, IconButton, Heading } from '../../components/ui.jsx';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { formatNotificationTime } from '../../lib/notifications.js';
import { navigate } from '../../router.js';
import { api } from '../api.js';
import { ActionsMenu, ErrorNotice } from '../components.jsx';
import { addDays, todayIso } from '../format.js';
import { listenForAlerts } from '../push.js';
import { entityFilter, useSession } from '../session.jsx';
import { showToast } from '../toast.js';
import { ProjectToo } from './DailyBrief.jsx';

const DecisionModal = lazy(() => import('./DecisionModal.jsx'));
const CreateTaskModal = lazy(() => import('./CallsInbox.jsx').then((m) => ({ default: m.CreateTaskModal })));

const NotificationCenterContext = createContext(null);

const POLL_INTERVAL_MS = 180000;

function TypeIcon({ type, tone }) {
  const toneCls =
    tone === 'danger'
      ? 'bg-rose-100 text-rose-700'
      : tone === 'warning'
        ? 'bg-amber-100 text-amber-800'
        : tone === 'accent'
          ? 'bg-brand-soft text-brand'
          : 'bg-paper text-muted';

  let path;
  if (type === 'email_urgent' || type === 'email_attention' || type === 'email_reminder') {
    path = (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    );
  } else if (type === 'call_action' || type === 'call_transcript') {
    path = (
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />
    );
  } else if (type === 'task_due') {
    path = (
      <>
        <path d="m9 11 3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </>
    );
  } else if (type === 'approval') {
    path = (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4l2.5 2.5" />
      </>
    );
  } else if (type === 'viewing_upcoming') {
    path = (
      <>
        <rect x="3" y="4" width="18" height="17" rx="2" />
        <path d="M8 2v4M16 2v4M3 10h18" />
      </>
    );
  } else if (type === 'follow_up') {
    path = (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20a8 8 0 0 1 16 0" />
      </>
    );
  } else if (type === 'compliance' || type === 'renewal_due') {
    path = (
      <>
        <path d="M12 3 4 7v6c0 5 3.4 7.8 8 9 4.6-1.2 8-4 8-9V7l-8-4Z" />
        <path d="M12 8v4M12 16h.01" />
      </>
    );
  } else if (type === 'statement_draft') {
    path = (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M8 13h8M8 17h5" />
      </>
    );
  } else if (type === 'recipe_attention') {
    path = (
      <>
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="12" cy="18" r="2.5" />
        <path d="M8.5 6h7M7.5 8l3.5 7.5M16.5 8l-3.5 7.5" />
      </>
    );
  } else {
    path = (
      <>
        <path d="M3 12h4l2 3h6l2-3h4" />
        <path d="M5.4 5h13.2a2 2 0 0 1 2 1.7L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6l1.4-5.3A2 2 0 0 1 5.4 5Z" />
      </>
    );
  }

  return (
    <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', toneCls)} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {path}
      </svg>
    </span>
  );
}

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

  // Initial load + reload on session/entity/showDismissed change.
  useEffect(() => {
    if (session.status !== 'ready') {
      setData(null);
      return undefined;
    }
    load({ includeDismissed: showDismissed, silent: Boolean(data) });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.status, session.me?.user?.id, entityId, showDismissed]);

  // Refresh whenever the panel opens.
  useEffect(() => {
    if (open && session.status === 'ready') {
      load({ includeDismissed: showDismissed, silent: Boolean(data) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Listen for app events & gentle polling while tab is visible.
  useEffect(() => {
    if (session.status !== 'ready') return undefined;
    const onRefresh = () => load({ includeDismissed: showDismissed, silent: true });
    const onFocus = () => {
      if (document.visibilityState === 'visible') onRefresh();
    };
    window.addEventListener('nectar:notifications', onRefresh);
    window.addEventListener('nectar:approvals', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onFocus);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') onRefresh();
    }, POLL_INTERVAL_MS);
    return () => {
      window.removeEventListener('nectar:notifications', onRefresh);
      window.removeEventListener('nectar:approvals', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onFocus);
      clearInterval(timer);
    };
  }, [session.status, load, showDismissed]);

  // Sync native PWA Home Screen badge count when supported (iOS 16.4+, Chromium).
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
        'relative flex items-center justify-center rounded-lg transition',
        mobile
          ? cx('h-9 w-9 text-white hover:bg-white/10', nc.open && 'bg-white/10 text-brand-bright')
          : cx(
              'h-8 w-8 border shadow-card',
              nc.open
                ? 'border-brand/40 bg-brand-soft text-brand'
                : 'border-line bg-surface text-muted hover:border-brand/40 hover:bg-paper hover:text-ink',
            ),
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className={mobile ? 'h-[18px] w-[18px]' : 'h-4 w-4'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.7 21a2 2 0 0 1-3.4 0" />
      </svg>
      {total > 0 && (
        <span
          aria-hidden="true"
          className={cx(
            'absolute -right-1 -top-1 flex min-w-[17px] items-center justify-center rounded-full px-1 text-2xs font-bold leading-[17px] text-white tabular-nums ring-2',
            mobile ? 'ring-menu' : 'ring-surface',
            urgent > 0 ? 'bg-rose-600' : 'bg-amber-500',
          )}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

/** Expandable right-hand Notification Center panel. */
export function NotificationCenterPanel() {
  const session = useSession();
  const nc = useNotificationCenter();
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'urgent'
  const [busyKey, setBusyKey] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [undoItem, setUndoItem] = useState(null); // { id, title }
  const [decision, setDecision] = useState(null);
  const [taskModal, setTaskModal] = useState(null); // { kind: 'call' | 'email', item }
  const panelRef = useRef(null);

  useEffect(() => {
    if (!nc?.open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !taskModal && !decision) {
        e.stopPropagation();
        nc.close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [nc, taskModal, decision]);

  useDialogFocus(panelRef, Boolean(nc?.open));

  // Clear stale undo banner when panel closes.
  useEffect(() => {
    if (!nc?.open) {
      setUndoItem(null);
      setActionError(null);
    }
  }, [nc?.open]);

  if (!nc?.open || typeof document === 'undefined') return null;

  const items = nc.data?.items || [];
  const total = nc.data?.total || 0;
  const dismissedCount = nc.data?.dismissedCount || 0;
  const disabledCount = (nc.data?.disabledTypes || []).length;

  const visibleItems = filterMode === 'urgent'
    ? items.filter((i) => i.tone === 'danger' || i.type === 'approval')
    : items;

  const go = (href) => {
    nc.close();
    const target = String(href || '#/').replace(/^#/, '') || '/';
    navigate(target);
  };

  const removeOptimistic = (item) => {
    const prev = nc.data;
    if (!prev) return prev;
    const itemsList = (prev.items || []).filter((i) => i.id !== item.id);
    const wasUrgent = item.tone === 'danger' || item.type === 'approval';
    nc.setData({
      ...prev,
      items: itemsList,
      total: Math.max(0, (prev.total || 0) - 1),
      urgentCount: wasUrgent ? Math.max(0, (prev.urgentCount || 0) - 1) : (prev.urgentCount || 0),
    });
    return prev;
  };

  const dismissOne = async (item) => {
    const snapshot = removeOptimistic(item);
    setBusyKey(`dismiss:${item.id}`);
    setActionError(null);
    setUndoItem({ id: item.id, title: item.title });
    try {
      await api.post('/api/notifications/dismiss', { item_key: item.id });
      nc.reload({ silent: true });
    } catch (err) {
      if (snapshot) nc.setData(snapshot);
      setUndoItem(null);
      setActionError(err);
      showToast(err?.message || 'Could not dismiss notification.', { tone: 'danger' });
    } finally {
      setBusyKey(null);
    }
  };

  const snoozeOne = async (item, days, label) => {
    const until = `${addDays(todayIso(), days)}T09:00:00.000Z`;
    const snapshot = removeOptimistic(item);
    setBusyKey(`snooze:${item.id}`);
    setActionError(null);
    setUndoItem({ id: item.id, title: item.title, snoozedLabel: label });
    try {
      const { project } = await api.post('/api/notifications/snooze', { item_key: item.id, until });
      if (project) setUndoItem({ id: item.id, title: item.title, snoozedLabel: label, until, project });
      nc.reload({ silent: true });
    } catch (err) {
      if (snapshot) nc.setData(snapshot);
      setUndoItem(null);
      setActionError(err);
      showToast(err?.message || 'Could not snooze notification.', { tone: 'danger' });
    } finally {
      setBusyKey(null);
    }
  };

  // The rest of the project waits until the same time (F-584).
  const snoozeProject = async () => {
    setBusyKey('snooze-project');
    setActionError(null);
    try {
      const { item_keys } = await api.post('/api/notifications/snooze', { item_key: undoItem.id, until: undoItem.until, project: true });
      setUndoItem({ ...undoItem, project: null, keys: item_keys, whole: undoItem.project.name });
      await nc.reload({ silent: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const dismissAllVisible = async () => {
    const keys = visibleItems.filter((i) => !i.dismissed).map((i) => i.id);
    if (!keys.length) return;
    setBusyKey('dismiss-all');
    setActionError(null);
    try {
      await api.post('/api/notifications/dismiss', { item_keys: keys });
      setUndoItem(null);
      await nc.reload({ silent: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const restoreOne = async (itemKey) => {
    setBusyKey(`restore:${itemKey}`);
    setActionError(null);
    try {
      if (Array.isArray(itemKey)) await api.post('/api/notifications/restore', { item_keys: itemKey });
      else await api.del(`/api/notifications/dismiss/${encodeURIComponent(itemKey)}`);
      if (undoItem?.id === [itemKey].flat()[0]) setUndoItem(null);
      await nc.reload({ silent: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const restoreAll = async () => {
    setBusyKey('restore-all');
    setActionError(null);
    try {
      await api.del('/api/notifications/dismiss');
      setUndoItem(null);
      nc.setShowDismissed(false);
      await nc.reload({ includeDismissed: false, silent: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const OPTIMISTIC_ACTIONS = new Set(['task_done', 'email_done', 'call_read', 'call_archive', 'reject']);

  const runAction = async (item, action) => {
    if (action.kind === 'navigate') {
      go(action.href || item.href);
      return;
    }
    if (action.kind === 'modal') {
      if (action.id === 'act') setDecision(item.record_id);
      else if (action.id === 'email_task') {
        setTaskModal({
          kind: 'email',
          item: {
            id: item.record_id,
            subject: item.meta?.subject || item.title,
            property_id: item.meta?.property_id || null,
            property_name: item.meta?.property_name || null,
          },
        });
      } else if (action.id === 'call_task') {
        setTaskModal({
          kind: 'call',
          item: {
            id: item.record_id,
            contact_name: item.meta?.contact_name || null,
            from_number: item.meta?.from_number || null,
            property_id: item.meta?.property_id || null,
            summary: item.meta?.summary || item.detail || '',
            action_items: item.meta?.action_items || [],
          },
        });
      }
      return;
    }

    const key = `${action.id}:${item.id}`;
    const isOptimistic = OPTIMISTIC_ACTIONS.has(action.id);
    const snapshot = isOptimistic ? removeOptimistic(item) : null;
    setBusyKey(key);
    setActionError(null);
    try {
      if (action.id === 'reject') {
        await api.post(`/api/approvals/${encodeURIComponent(item.record_id)}/decide`, {
          decision: 'reject',
        });
        window.dispatchEvent(new Event('nectar:approvals'));
      } else if (action.id === 'email_done') {
        await api.patch(`/api/email/${encodeURIComponent(item.record_id)}`, { status: 'done' });
      } else if (action.id === 'call_read') {
        await api.post(`/api/calls/${encodeURIComponent(item.record_id)}/read`);
      } else if (action.id === 'call_archive') {
        await api.post(`/api/calls/${encodeURIComponent(item.record_id)}/archive`);
      } else if (action.id === 'task_done') {
        await api.patch(`/api/tasks/${encodeURIComponent(item.record_id)}`, {
          done_at: new Date().toISOString(),
        });
      } else if (action.id === 'viewing_done') {
        await api.patch(`/api/viewings/${encodeURIComponent(item.record_id)}`, {
          status: 'completed',
        });
      } else if (action.id === 'followup_snooze') {
        await api.patch(`/api/contacts/${encodeURIComponent(item.record_id)}`, {
          next_follow_up_on: addDays(todayIso(), 7),
        });
      } else if (action.id === 'opportunity_shortlist') {
        await api.patch(`/api/research/inbox/${encodeURIComponent(item.record_id)}`, {
          status: 'shortlisted',
        });
      }
      nc.reload({ silent: true });
    } catch (err) {
      if (snapshot) nc.setData(snapshot);
      setActionError(err);
      showToast(err?.message || 'Could not update item.', { tone: 'danger' });
    } finally {
      setBusyKey(null);
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[100] flex justify-end bg-scrim/30 backdrop-blur-[1px] no-print"
        onClick={nc.close}
      >
        <aside
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Notification center"
          onClick={(e) => e.stopPropagation()}
          className="flex h-full h-[100dvh] w-full max-w-[440px] flex-col border-l border-line bg-paper shadow-float outline-none"
        >
          {/* Header */}
          <div className="border-b border-line bg-surface pt-safe">
            <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Heading as="h2" size="title">
                  Notifications
                </Heading>
                {total > 0 && (
                  <Tag tone={nc.data?.urgentCount> 0 ? 'danger' : 'warning'} className="tabular-nums">
                    {total}
                  </Tag>
                )}
              </div>
              <p className="mt-0.5 truncate text-2xs text-muted">
                Most recent first{session.entity ? ` · ${session.entity.name}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {session.status === 'ready' && (
                <IconButton boxed icon="refresh" label="Refresh notifications" busy={nc.loading} disabled={nc.loading} onClick={() => nc.reload()} />
              )}
              <IconButton boxed icon="settings" label="Notification settings" onClick={() => go('/settings/notifications')} />
              <IconButton label="Close notifications" onClick={nc.close} />
            </div>
            </div>
          </div>

          {/* Filter & bulk bar */}
          {session.status === 'ready' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/80 px-4 py-2 text-xs">
              <Segmented size="sm" label="Show" value={filterMode} onChange={setFilterMode} options={[{ value: 'all', label: `All (${total})` }, { value: 'urgent', label: 'Urgent' }]} />
              <div className="flex items-center gap-2">
                {dismissedCount > 0 && (
                  <TextButton tone="muted" onClick={() => nc.setShowDismissed((v) => !v)}>{nc.showDismissed ? 'Hide dismissed' : `Show dismissed (${dismissedCount})`}</TextButton>
                )}
                {visibleItems.some((i) => !i.dismissed) && (
                  <TextButton tone="muted"
                    onClick={dismissAllVisible}
                    disabled={busyKey === 'dismiss-all'}
                    title="Hide all currently shown notifications without changing underlying records"
                  >
                    {busyKey === 'dismiss-all' ? 'Hiding…' : 'Dismiss all'}
                  </TextButton>
                )}
              </div>
            </div>
          )}

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-3 py-3">
            {actionError && (
              <div className="mb-2.5">
                <ErrorNotice error={actionError} />
              </div>
            )}
            {nc.error && (
              <div className="mb-2.5">
                <ErrorNotice error={nc.error} onRetry={() => nc.reload()} />
              </div>
            )}
            {undoItem && (
              <div
                role="status"
                className="mb-2.5 rounded-lg border border-brand/25 bg-brand-soft px-3 py-2 text-xs text-ink"
              >
                <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {undoItem.whole ? `All ${undoItem.keys.length} open tasks in “${undoItem.whole}” snoozed until ${undoItem.snoozedLabel}.` : undoItem.snoozedLabel
                    ? `Snoozed until ${undoItem.snoozedLabel} (record unchanged).`
                    : 'Dismissed from notifications (record unchanged).'}
                </span>
                <TextButton
                  onClick={() => restoreOne(undoItem.keys || undoItem.id)} className="shrink-0"
                >
                  Undo
                </TextButton>
                </div>
                {undoItem.project && <ProjectToo project={undoItem.project} busy={!!busyKey} onYes={snoozeProject} onNo={() => setUndoItem({ ...undoItem, project: null })} />}
              </div>
            )}

            {session.status !== 'ready' ? (
              <div className="panel p-4 text-sm">
                <p className="font-semibold text-ink">Connect a server to use notifications</p>
                <p className="mt-1 text-xs text-muted">
                  Tasks, calls, transcripts, urgent emails and approvals appear here once connected.
                </p>
                <div className="mt-3">
                  <Button size="sm" variant="primary" onClick={() => go('/settings/server')}>
                    Server settings
                  </Button>
                </div>
              </div>
            ) : nc.loading && !nc.data ? (
              <div className="space-y-2">
                {[0, 1, 2].map((n) => (
                  <div key={n} className="panel-inset h-24 animate-pulse" />
                ))}
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="panel px-4 py-8 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 13 4 4L19 7" />
                  </svg>
                </div>
                <p className="mt-2.5 text-sm font-semibold text-ink">
                  {filterMode === 'urgent' ? 'No urgent notifications' : 'All caught up'}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {filterMode === 'urgent'
                    ? 'Nothing urgent or awaiting approval right now.'
                    : 'Nothing needs your attention right now.'}
                </p>
                {dismissedCount > 0 && !nc.showDismissed && (
                  <TextButton
                    onClick={() => nc.setShowDismissed(true)} className="mt-3"
                  >
                    Show {dismissedCount} dismissed item{dismissedCount === 1 ? '' : 's'}
                  </TextButton>
                )}
              </div>
            ) : (
              <ul className="space-y-2" aria-label="Attention items">
                {visibleItems.map((item) => {
                  const isItemBusy = busyKey && busyKey.endsWith(`:${item.id}`);
                  return (
                    <li
                      key={item.id}
                      className={cx(
                        'rounded-xl border bg-surface p-3 shadow-card transition',
                        item.dismissed
                          ? 'border-line/70 opacity-65'
                          : item.tone === 'danger'
                            ? 'border-rose-200/90'
                            : 'border-line',
                      )}
                    >
                      <div className="flex items-start gap-2.5">
                        <TypeIcon type={item.type} tone={item.tone} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <Tag tone={item.tone} className="shrink-0">
                                {item.label}
                              </Tag>
                              {item.dismissed && (
                                <Tag tone="neutral" className="shrink-0">
                                  Dismissed
                                </Tag>
                              )}
                            </div>
                            <div className="relative flex shrink-0 items-center gap-1">
                              <time
                                dateTime={item.occurred_at}
                                title={item.occurred_at ? new Date(item.occurred_at).toLocaleString('en-GB') : ''}
                                className="text-2xs tabular-nums text-muted"
                              >
                                {formatNotificationTime(item.occurred_at)}
                              </time>
                              {!item.dismissed ? (
                                <>
                                  <ActionsMenu
                                    icon="clock"
                                    label={`Remind me later about ${item.title}`}
                                    disabled={Boolean(busyKey)}
                                    items={[
                                      { label: 'Tomorrow', onClick: () => snoozeOne(item, 1, 'tomorrow') },
                                      { label: 'Next week', onClick: () => snoozeOne(item, 7, 'next week') },
                                      { label: 'Next month', onClick: () => snoozeOne(item, 30, 'next month') },
                                    ]}
                                  />
                                  <IconButton label={`Dismiss ${item.title}`} disabled={Boolean(busyKey)} onClick={() => dismissOne(item)} />
                                </>
                              ) : (
                                <TextButton
                                  disabled={Boolean(busyKey)}
                                  onClick={() => restoreOne(item.id)} className="ml-1"
                                >
                                  Restore
                                </TextButton>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => go(item.href)}
                            className="mt-1 block w-full text-left text-sm font-semibold leading-snug text-ink hover:text-brand"
                          >
                            {item.title}
                          </button>
                          {item.subtitle && (
                            <p className="mt-0.5 truncate text-xs text-muted">{item.subtitle}</p>
                          )}
                          {item.detail && (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink/80">
                              {item.detail}
                            </p>
                          )}

                          {Array.isArray(item.actions) && item.actions.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              {item.actions.map((act) => {
                                const actBusy = busyKey === `${act.id}:${item.id}`;
                                return (
                                  <Button
                                    key={`${act.id}-${act.label}`}
                                    size="sm"
                                    variant={act.variant || 'secondary'}
                                    disabled={Boolean(busyKey) && isItemBusy}
                                    onClick={() => runAction(item, act)}
                                  >
                                    {actBusy ? 'Working…' : act.label}
                                  </Button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-2.5 pb-safe text-xs">
            <TextButton
              onClick={() => go('/settings/notifications')}
            >
              Notification settings
              {disabledCount > 0 ? ` (${disabledCount} hidden)` : ''}
            </TextButton>
            {dismissedCount > 0 && (
              <TextButton tone="muted"
                disabled={busyKey === 'restore-all'}
                onClick={restoreAll}
              >
                {busyKey === 'restore-all' ? 'Restoring…' : `Restore all dismissed (${dismissedCount})`}
              </TextButton>
            )}
          </div>
        </aside>
      </div>

      {decision && (
        <Suspense fallback={null}>
          <DecisionModal id={decision} onClose={() => setDecision(null)} onDone={(res) => {
            const problem = res?.status === 'failed' ? res.result?.error || 'It was approved but could not be carried out. Check approval history.'
              : res?.payload?.action === 'place_call' && res.result?.simulated ? 'Nobody was rung. Calls are set to simulated in Settings › Recipes.' : res?.result?.warning;
            if (problem) setActionError(new Error(problem));
            window.dispatchEvent(new Event('nectar:approvals'));
            nc.reload({ silent: true });
          }} />
        </Suspense>
      )}
      {taskModal && (
        <Suspense fallback={null}>
          <CreateTaskModal
            call={taskModal.kind === 'call' ? taskModal.item : null}
            email={taskModal.kind === 'email' ? taskModal.item : null}
            onClose={() => setTaskModal(null)}
            onCreated={() => {
              setTaskModal(null);
              nc.reload({ silent: true });
            }}
          />
        </Suspense>
      )}
    </>,
    document.body,
  );
}
