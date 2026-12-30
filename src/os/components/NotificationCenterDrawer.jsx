// Lazy-loaded Notification Center drawer (opened by NotificationCenter.jsx).
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, EmptyState, Heading, IconButton, Notice, Segmented, Tag, TextButton, cx } from '../../components/ui.jsx';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { formatNotificationTime, isMessageNotification } from '../../lib/notifications.js';
import { navigate } from '../../router.js';
import { api } from '../api.js';
import { ActionsMenu, ErrorNotice } from '../components.jsx';
import { addDays, todayIso } from '../format.js';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';
import { ProjectToo } from './DailyBrief.jsx';
import { useNotificationCenter } from './NotificationCenter.jsx';

const DecisionModal = lazy(() => import('./DecisionModal.jsx'));
const CreateTaskModal = lazy(() => import('./CallsInbox.jsx').then((m) => ({ default: m.CreateTaskModal })));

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
  if (type === 'email_urgent' || type === 'email_attention' || type === 'email_reminder' || type === 'email_new' || type === 'email_unsent') {
    path = (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    );
  } else if (type === 'whatsapp_new') {
    path = (
      <path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5Z" />
    );
  } else if (type === 'call_action' || type === 'call_transcript' || type === 'call_new') {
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

/** Expandable right-hand Notification Center panel. */
export default function NotificationCenterDrawer() {
  const session = useSession();
  const nc = useNotificationCenter();
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'urgent' | 'messages'
  const [busyKey, setBusyKey] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionNote, setActionNote] = useState(null);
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
  const messagesCount = nc.data?.messagesCount ?? items.filter((i) => !i.dismissed && isMessageNotification(i)).length;
  const dismissedCount = nc.data?.dismissedCount || 0;
  const disabledCount = (nc.data?.disabledTypes || []).length;

  const visibleItems = filterMode === 'urgent'
    ? items.filter((i) => i.tone === 'danger' || i.marked_urgent || i.type === 'approval')
    : filterMode === 'messages'
      ? items.filter((i) => isMessageNotification(i))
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
    const wasUrgent = item.tone === 'danger' || item.marked_urgent || item.type === 'approval';
    const wasMessage = isMessageNotification(item);
    nc.setData({
      ...prev,
      items: itemsList,
      total: Math.max(0, (prev.total || 0) - 1),
      urgentCount: wasUrgent ? Math.max(0, (prev.urgentCount || 0) - 1) : (prev.urgentCount || 0),
      messagesCount: wasMessage ? Math.max(0, (prev.messagesCount ?? messagesCount) - 1) : (prev.messagesCount ?? messagesCount),
    });
    return prev;
  };

  const dismissOne = async (item) => {
    const snapshot = removeOptimistic(item);
    const keys = Array.isArray(item.meta?.item_keys) && item.meta.item_keys.length ? item.meta.item_keys : null;
    setBusyKey(`dismiss:${item.id}`);
    setActionError(null);
    setUndoItem(keys ? { id: item.id, keys, title: item.title } : { id: item.id, title: item.title });
    try {
      await api.post('/api/notifications/dismiss', keys ? { item_keys: keys } : { item_key: item.id });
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
    const keys = Array.isArray(item.meta?.item_keys) && item.meta.item_keys.length ? item.meta.item_keys : null;
    setBusyKey(`snooze:${item.id}`);
    setActionError(null);
    setUndoItem(keys
      ? { id: item.id, keys, title: item.title, snoozedLabel: label }
      : { id: item.id, title: item.title, snoozedLabel: label });
    try {
      const { project } = await api.post(
        '/api/notifications/snooze',
        keys ? { item_key: item.id, item_keys: keys, until } : { item_key: item.id, until },
      );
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

  const toggleUrgent = async (item) => {
    const next = !item.marked_urgent;
    setBusyKey(`urgent:${item.id}`);
    setActionError(null);
    try {
      await api.post('/api/notifications/urgent', { item_key: item.id, urgent: next });
      showToast(next ? 'Marked as urgent.' : 'Removed urgent flag.');
      await nc.reload({ silent: true });
    } catch (err) {
      setActionError(err);
      showToast(err?.message || 'Could not update urgency.', { tone: 'danger' });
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
    const keys = visibleItems
      .filter((i) => !i.dismissed)
      .flatMap((i) => (Array.isArray(i.meta?.item_keys) && i.meta.item_keys.length ? i.meta.item_keys : [i.id]));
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

  const OPTIMISTIC_ACTIONS = new Set(['task_done', 'email_done', 'whatsapp_read', 'call_read', 'call_archive', 'reject']);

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
      } else if (action.id === 'whatsapp_read') {
        await api.patch(`/api/whatsapp/threads/${encodeURIComponent(item.meta?.thread_phone || item.record_id)}`, { status: 'read' });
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
        className="anim-fade fixed inset-0 z-[100] flex justify-end bg-scrim/35 backdrop-blur-[1px] no-print"
        onClick={nc.close}
      >
        <aside
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Notification centre"
          onClick={(e) => e.stopPropagation()}
          className="anim-drawer-right flex h-[100dvh] w-full max-w-[440px] flex-col border-l border-line bg-elevated shadow-float outline-none"
        >
          {/* Header */}
          <div className="border-b border-line bg-elevated pt-safe">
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
              <p className="mt-0.5 truncate text-xs leading-snug text-muted">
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/40 px-4 py-2 text-xs">
              <Segmented
                label="Show"
                value={filterMode}
                onChange={setFilterMode}
                options={[
                  { value: 'all', label: `All (${total})` },
                  { value: 'urgent', label: nc.data?.urgentCount > 0 ? `Urgent (${nc.data.urgentCount})` : 'Urgent' },
                  { value: 'messages', label: messagesCount > 0 ? `Messages (${messagesCount})` : 'Messages' },
                ]}
              />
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
            {actionNote && (
              <div className="mb-2.5">
                <Notice tone="warning">
                  {actionNote.text}{' '}
                  {actionNote.href && (
                    <TextButton tone="inherit" onClick={() => go(actionNote.href)} className="underline">
                      {actionNote.linkLabel}
                    </TextButton>
                  )}
                </Notice>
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
              <div className="panel p-3 sm:p-4 text-sm">
                <p className="font-semibold text-ink">Connect a server to use notifications</p>
                <p className="mt-1 text-xs text-muted">
                  Tasks, calls, transcripts, urgent emails and approvals appear here once connected.
                </p>
                <div className="mt-3">
                  <Button variant="primary" onClick={() => go('/settings/server')}>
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
              <EmptyState
                icon="check"
                title={filterMode === 'urgent' ? 'No urgent notifications' : filterMode === 'messages' ? 'No message updates' : 'All caught up'}
                body={filterMode === 'urgent'
                  ? 'Nothing urgent or awaiting approval right now.'
                  : filterMode === 'messages'
                    ? 'No email, WhatsApp, or call updates right now.'
                    : 'Nothing needs your attention right now.'}
                action={dismissedCount > 0 && !nc.showDismissed ? (
                  <TextButton onClick={() => nc.setShowDismissed(true)}>
                    Show {dismissedCount} dismissed item{dismissedCount === 1 ? '' : 's'}
                  </TextButton>
                ) : null}
              />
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
                          ? 'border-line opacity-65'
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
                                  <IconButton
                                    icon="alert"
                                    tone="danger"
                                    active={Boolean(item.marked_urgent)}
                                    label={item.marked_urgent ? `Remove urgent flag from ${item.title}` : `Mark ${item.title} as urgent`}
                                    disabled={Boolean(busyKey)}
                                    onClick={() => toggleUrgent(item)}
                                  />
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
                            <p className="mt-1 line-clamp-2 text-xs leading-snug text-ink/80">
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
          {dismissedCount > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-2.5 pb-safe text-xs">
              <TextButton tone="muted"
                disabled={busyKey === 'restore-all'}
                onClick={restoreAll}
              >
                {busyKey === 'restore-all' ? 'Restoring…' : `Restore all dismissed (${dismissedCount})`}
              </TextButton>
            </div>
          )}
        </aside>
      </div>

      {decision && (
        <Suspense fallback={null}>
          <DecisionModal id={decision} onClose={() => setDecision(null)} onDone={(res) => {
            setActionError(null);
            setActionNote(null);
            if (res?.status === 'failed') {
              setActionError(new Error(res.result?.error || 'It was approved but could not be carried out. Check approval history.'));
            } else if (['place_call', 'direct_call'].includes(res?.payload?.action) && res.result?.simulated) {
              setActionNote({ text: 'Nobody was rung. Calls are set to simulated in', href: '/settings/recipes', linkLabel: 'Settings › Recipes' });
            } else if (res?.result?.warning) {
              setActionError(new Error(res.result.warning));
            }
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

