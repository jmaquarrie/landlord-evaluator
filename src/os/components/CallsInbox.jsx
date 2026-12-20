import {ActivityButton} from '../components/Activity.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextInput, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const TZ = 'Europe/London';

export function formatLondonDateTime(iso, options) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...options,
  });
}

function formatCallShortTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const nowYear = new Date().toLocaleDateString('en-GB', { timeZone: TZ, year: 'numeric' });
  const callYear = d.toLocaleDateString('en-GB', { timeZone: TZ, year: 'numeric' });
  return d.toLocaleString('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    ...(nowYear !== callYear ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatAtSec(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return '00:00';
  const s = Math.max(0, Math.floor(Number(sec)));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const URGENCY_TONE = {
  urgent: 'solidDanger',
  normal: 'neutral',
  low: 'neutral',
};

const CATEGORY_TONE = {
  booking: 'info',
  trade: 'warning',
  agent: 'accent',
  finance: 'purple',
  legal: 'purple',
  family: 'success',
  spam: 'neutral',
  other: 'neutral',
};

const MOCK_SCENARIOS = [
  { id: 'urgent', label: 'Urgent (letting agent)' },
  { id: 'trade', label: 'Trade returning call' },
  { id: 'dentist', label: 'Dentist reminder' },
  { id: 'finance', label: 'Finance / broker' },
  { id: 'spam', label: 'Spam call' },
  { id: 'guest', label: 'Guest enquiry' },
];

function DirectionIcon({ direction }) {
  const inbound = direction !== 'outbound';
  return (
    <span
      title={inbound ? 'Inbound call' : 'Outbound call'}
      aria-label={inbound ? 'Inbound call' : 'Outbound call'}
      className={cx(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        inbound ? 'bg-teal-soft text-teal' : 'bg-paper text-ink',
      )}
    >
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {inbound ? (
          <>
            <path d="M14.5 5.5 5.5 14.5" />
            <path d="M12.5 14.5h-7v-7" />
          </>
        ) : (
          <>
            <path d="M5.5 14.5 14.5 5.5" />
            <path d="M7.5 5.5h7v7" />
          </>
        )}
      </svg>
    </span>
  );
}

function optionKey(opt, index) {
  if (opt && typeof opt === 'object') {
    return String(opt.key ?? opt.id ?? opt.value ?? opt.label ?? index);
  }
  return String(opt ?? index);
}

function optionLabel(opt, index) {
  if (opt && typeof opt === 'object') {
    return opt.label ?? opt.title ?? opt.name ?? opt.contractor ?? opt.key ?? opt.value ?? `Option ${index + 1}`;
  }
  return String(opt);
}

function optionDetail(opt) {
  if (!opt || typeof opt !== 'object') return null;
  const parts = [];
  if (opt.price != null) parts.push(`£${Number(opt.price).toLocaleString('en-GB')}`);
  else if (opt.amount != null) parts.push(`£${Number(opt.amount).toLocaleString('en-GB')}`);
  else if (opt.quote != null) parts.push(String(opt.quote));
  if (opt.summary || opt.description || opt.note || opt.availability) {
    parts.push(opt.summary || opt.description || opt.note || opt.availability);
  }
  return parts.filter(Boolean).join(' · ') || null;
}

/**
 * High-visibility strip at the very top of Today for pending approvals.
 * Renders null when there are no pending approvals.
 */
export function PendingApprovalsStrip({ onChanged }) {
  const list = useLoad(() => api.get('/api/approvals', { status: 'pending', limit: 100 }), 'pending-approvals-strip');
  const [choices, setChoices] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const skipSelfEventRef = useRef(false);

  const reload = useCallback(() => {
    list.reload();
  }, [list.reload]);

  useEffect(() => {
    const onApprovalsEvent = () => {
      if (skipSelfEventRef.current) {
        skipSelfEventRef.current = false;
        return;
      }
      reload();
    };
    window.addEventListener('nectar:approvals', onApprovalsEvent);
    return () => window.removeEventListener('nectar:approvals', onApprovalsEvent);
  }, [reload]);

  const items = list.data || [];
  if (!list.loading && !list.error && items.length === 0) return null;
  if (list.loading && !list.data) return null;

  const decide = async (approval, decision) => {
    setBusyId(approval.id);
    setError(null);
    try {
      const options = Array.isArray(approval.payload?.options) ? approval.payload.options : null;
      const selectedChoice = options?.length
        ? (choices[approval.id] ?? optionKey(options[0], 0))
        : undefined;
      const res = await api.post(`/api/approvals/${approval.id}/decide`, {
        decision,
        ...(decision === 'approve' && selectedChoice !== undefined ? { choice: selectedChoice } : {}),
      });
      if (res?.status === 'failed') {
        setError(new Error(res.result?.error || 'The approved action failed. Check approval history.'));
      }
      skipSelfEventRef.current = true;
      window.dispatchEvent(new Event('nectar:approvals'));
      reload();
      onChanged?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  };

  if (list.error && items.length === 0) {
    return <ErrorNotice error={list.error} onRetry={reload} />;
  }

  return (
    <section
      aria-label="Pending approvals"
      className="rounded-xl border border-amber-300/80 bg-amber-50/70 p-2.5 shadow-card sm:p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500 ring-2 ring-amber-200" aria-hidden="true" />
          <h2 className="text-[13px] font-semibold text-ink sm:text-sm">
            Needs your decision
          </h2>
          <Tag tone="warning" className="tabular-nums">{items.length}</Tag>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <a href="#/settings/recipes" className="text-amber-900/75 hover:text-ink hover:underline">
            Mirrored to Telegram when configured
          </a>
          <a href="#/settings/assistant" className="font-medium text-teal hover:underline">
            Approval history
          </a>
        </div>
      </div>

      {error && (
        <div className="mb-2">
          <ErrorNotice error={error} />
        </div>
      )}

      <div className="space-y-1.5">
        {items.map((a) => {
          const options = Array.isArray(a.payload?.options) && a.payload.options.length > 0 ? a.payload.options : null;
          const activeChoice = options ? (choices[a.id] ?? optionKey(options[0], 0)) : undefined;
          const question = a.payload?.question && a.payload.question !== a.title ? a.payload.question : null;
          const isBusy = busyId === a.id;

          return (
            <div
              key={a.id}
              className="rounded-lg border border-amber-200/90 bg-white px-2.5 py-2 shadow-card"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13px] font-semibold leading-snug text-ink">{a.title}</span>
                    {a.kind && <Tag tone="warning">{a.kind}</Tag>}
                    {a.record_type === 'recipe_run' && a.record_id && (
                      <a
                        href={`#/recipes/runs/${encodeURIComponent(a.record_id)}`}
                        className="text-xs font-medium text-teal hover:underline"
                      >
                        View recipe run →
                      </a>
                    )}
                  </div>
                  {question && <p className="mt-0.5 text-[13px] font-medium leading-snug text-ink/90">{question}</p>}
                  {a.summary && (
                    <p className="mt-0.5 whitespace-pre-wrap text-xs leading-snug text-muted">
                      {a.summary}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="primary"
                    className="rounded-full px-3"
                    disabled={!!busyId}
                    onClick={() => decide(a, 'approve')}
                  >
                    {isBusy ? 'Saving…' : a.payload?.action === 'send_email' ? 'Send' : 'Approve'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full px-3"
                    disabled={!!busyId}
                    onClick={() => decide(a, 'reject')}
                  >
                    Reject
                  </Button>
                </div>
              </div>

              {options && (
                <div
                  role="radiogroup"
                  aria-label={`Options for ${a.title}`}
                  className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {options.map((opt, idx) => {
                    const key = optionKey(opt, idx);
                    const label = optionLabel(opt, idx);
                    const detail = optionDetail(opt);
                    const selected = activeChoice === key;
                    return (
                      <label
                        key={key}
                        className={cx(
                          'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition',
                          selected ? 'border-teal bg-teal-soft/50 text-ink' : 'border-line bg-paper/50 text-ink/80 hover:bg-paper',
                        )}
                      >
                        <input
                          type="radio"
                          name={`approval-choice-${a.id}`}
                          value={key}
                          checked={selected}
                          onChange={() => setChoices((prev) => ({ ...prev, [a.id]: key }))}
                          className="mt-0.5 accent-teal"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-ink">{label}</span>
                          {detail && <span className="mt-0.5 block text-muted">{detail}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CreateTaskModal({ call, onClose, onCreated }) {
  const projects = useLoad(() => api.get('/api/projects', { limit: 100 }), 'call-task-projects');
  const [projectId, setProjectId] = useState('');
  const defaultName = useMemo(() => {
    const firstAction = Array.isArray(call?.action_items) && call.action_items[0];
    if (typeof firstAction === 'string' && firstAction.trim()) return firstAction.trim().slice(0, 200);
    if (firstAction && typeof firstAction === 'object') {
      const text = firstAction.title || firstAction.text || firstAction.name;
      if (text) return String(text).slice(0, 200);
    }
    const who = call?.contact_name || call?.from_number || 'caller';
    return call?.summary ? `${who}: ${call.summary}`.slice(0, 200) : `Follow up call with ${who}`;
  }, [call]);
  const [name, setName] = useState(defaultName);
  const [dueOn, setDueOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const candidates = (projects.data || []).filter(p => !call.property_id || p.property_id === call.property_id);
  const onlyProject = call.property_id && candidates.length === 1 ? candidates[0].id : '';
  useEffect(() => { setProjectId(onlyProject); },[onlyProject]);

  const submit = async (e) => {
    e.preventDefault();
    if (!projectId || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/calls/${call.id}/task`, {
        project_id: projectId,
        name: name.trim(),
        ...(dueOn ? { due_on: dueOn } : {}),
      });
      onCreated?.(res);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Create task from call"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" disabled={busy || !projectId || !name.trim()} onClick={submit}>
            {busy ? 'Creating…' : 'Create task'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <ErrorNotice error={error || projects.error} />
        {projects.loading ? (
          <Loading />
        ) : !call.property_id && !candidates.length ? (
          <Notice tone="warning">No projects found. Create a project in Tasks first.</Notice>
        ) : (
          <Select
            label="Project"
            value={projectId}
            onChange={setProjectId}
            options={[{value:'',label:'Choose a project'},
              ...candidates.map(p=>({value:p.id,label:p.name})),
              ...(call.property_id ? [{value:'new-maintenance',label:'+ New maintenance project'}] : [])]}
          />
        )}
        <TextInput label="Task name" maxLength={200} value={name} onChange={setName} autoFocus />
        <TextInput label="Due date (optional)" type="date" value={dueOn} onChange={setDueOn} />
      </form>
    </Modal>
  );
}

function ForwardCallModal({ call, onClose, onForwarded }) {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/calls/${call.id}/forward`, to.trim() ? { to: to.trim() } : {});
      onForwarded?.(res);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Forward call summary"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={submit}>
            {busy ? 'Forwarding…' : 'Send email'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <ErrorNotice error={error} />
        <TextInput
          label="Recipient email (optional)"
          type="email"
          placeholder="Leave blank to use default forwarding address"
          hint="Configured in Settings > Recipes (Forward email)."
          value={to}
          onChange={setTo}
          autoFocus
        />
      </form>
    </Modal>
  );
}

function RunRecipePickerModal({ call, onClose, onStarted }) {
  const recipes = useLoad(() => api.get('/api/recipes',{is_one_shot:false}), 'call-run-recipes');
  const [pickedRecipeId, setPickedRecipeId] = useState(null);
  const [StartRunModalComp, setStartRunModalComp] = useState(null);
  const [loadingModal, setLoadingModal] = useState(false);

  const initialInputs = useMemo(() => {
    const out = {};
    if (call?.contact_id) {
      out.contact_id = call.contact_id;
      out.contactId = call.contact_id;
    }
    if (call?.contact_name) out.contact_name = call.contact_name;
    const phone = call?.direction === 'outbound' ? call?.to_number : call?.from_number;
    if (phone) out.phone = phone;
    if (call?.property_id) {
      out.property_id = call.property_id;
      out.propertyId = call.property_id;
    }
    if (call?.summary) out.summary = call.summary;
    if (call?.id) out.call_id = call.id;
    return out;
  }, [call]);

  const pickRecipe = async (recipe) => {
    setLoadingModal(true);
    try {
      const mod = await import('../pages/RecipesPage.jsx').catch(() => null);
      if (mod?.StartRunModal) {
        setStartRunModalComp(() => mod.StartRunModal);
        setPickedRecipeId(recipe.id);
      } else {
        onClose();
        navigate('/recipes');
      }
    } finally {
      setLoadingModal(false);
    }
  };

  if (pickedRecipeId && StartRunModalComp) {
    return (
      <StartRunModalComp
        recipeId={pickedRecipeId}
        initialInputs={initialInputs}
        onClose={onClose}
        onStarted={(run) => {
          onStarted?.(run);
          onClose();
        }}
      />
    );
  }

  const list = recipes.data || [];

  return (
    <Modal
      open
      title="Run recipe from call"
      onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <div className="space-y-3">
        <ErrorNotice error={recipes.error} onRetry={recipes.reload} />
        {recipes.loading || loadingModal ? (
          <Loading />
        ) : list.length === 0 ? (
          <div className="space-y-2 text-sm text-muted">
            <p>No recipes available yet.</p>
            <Button size="sm" onClick={() => { onClose(); navigate('/recipes'); }}>
              Open Recipes →
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {list.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-ink">{r.name}</span>
                    {r.enabled === false && <Tag>Paused</Tag>}
                  </div>
                  {r.description && <p className="mt-0.5 truncate text-xs text-muted">{r.description}</p>}
                </div>
                <Button size="sm" variant="primary" onClick={() => pickRecipe(r)}>
                  Run…
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function TranscriptModal({ callId, initialCall = null, onClose, onChanged, onOpenRunModal }) {
  const detail = useLoad(() => api.get(`/api/calls/${callId}`), `call-detail-${callId}`);
  const [busyAction, setBusyAction] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [forwardModalOpen, setForwardModalOpen] = useState(false);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const markedReadRef = useRef(false);

  const call = detail.data || initialCall;

  useEffect(() => {
    markedReadRef.current = false;
  }, [callId]);

  useEffect(() => {
    if (!call || markedReadRef.current) return;
    if (call.inbox_state === 'new') {
      markedReadRef.current = true;
      api.post(`/api/calls/${call.id}/read`)
        .then(() => {
          detail.setData((prev) => (prev ? { ...prev, inbox_state: 'read' } : prev));
          onChanged?.();
        })
        .catch(() => {});
    }
  }, [call, detail, onChanged]);

  const runAction = async (key, fn) => {
    setBusyAction(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleForward = () => {
    runAction('forward', async () => {
      try {
        const res = await api.post(`/api/calls/${call.id}/forward`, {});
        detail.reload();
        onChanged?.();
        setNotice(`Forwarded${res?.forwarded_to ? ` to ${res.forwarded_to}` : ''}.`);
      } catch (e) {
        if (/email|recipient|forward/i.test(e?.message || '')) {
          setForwardModalOpen(true);
        } else {
          throw e;
        }
      }
    });
  };

  const [callback,setCallback]=useState(false);
  const handleCallback=()=>setCallback(true);

  const handleArchive = () => {
    runAction('archive', async () => {
      await api.post(`/api/calls/${call.id}/archive`);
      onChanged?.();
      onClose();
    });
  };

  const callerNumber = call?.direction === 'outbound' ? call?.to_number : call?.from_number;
  const callerTitle = call?.contact_name || callerNumber || 'Unknown caller';
  const extractedEntries = call?.extracted && typeof call.extracted === 'object'
    ? Object.entries(call.extracted).filter(([, v]) => v !== null && v !== undefined && v !== '')
    : [];
  const reasons = Array.isArray(call?.triage?.reasons) ? call.triage.reasons : [];
  const actionItems = Array.isArray(call?.action_items) ? call.action_items : [];
  const transcript = Array.isArray(call?.transcript) ? call.transcript : [];
  const urgency = call?.triage?.urgency || 'normal';
  const category = call?.triage?.category || 'other';

  return (
    <>
      <Modal
        open
        wide
        title={callerTitle}
        onClose={onClose}
        footer={
          call ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" disabled={!!busyAction} onClick={handleForward}>
                  {busyAction === 'forward' ? 'Forwarding…' : 'Forward to email'}
                </Button>
                <Button size="sm" disabled={!!busyAction} onClick={() => setTaskModalOpen(true)}>
                  Create task
                </Button>
                <Button
                  size="sm"
                  disabled={!!busyAction}
                  onClick={() => {
                    if (typeof onOpenRunModal === 'function') onOpenRunModal({ call });
                    else setRunModalOpen(true);
                  }}
                >
                  Run recipe…
                </Button>
                <Button size="sm" disabled={!!busyAction} onClick={handleCallback}>
                  {busyAction === 'callback' ? 'Calling…' : 'Call back'}
                </Button>
                {call.inbox_state !== 'archived' && (
                  <Button size="sm" disabled={!!busyAction} onClick={handleArchive}>
                    {busyAction === 'archive' ? 'Archiving…' : 'Archive'}
                  </Button>
                )}
              </div>
              <Button variant="primary" size="sm" onClick={onClose}>Close</Button>
            </div>
          ) : (
            <Button size="sm" onClick={onClose}>Close</Button>
          )
        }
      >
        <div className="space-y-3">
          <ErrorNotice error={error || detail.error} onRetry={detail.reload} />
          {notice && <Notice tone="success">{notice}</Notice>}

          {detail.loading && !call ? (
            <Loading />
          ) : !call ? (
            <p className="text-sm text-muted">Call not found.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-line bg-paper/60 p-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <DirectionIcon direction={call.direction} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-semibold text-ink">
                      {call.contact_id ? (
                        <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="text-teal hover:underline" onClick={onClose}>
                          {callerTitle}
                        </a>
                      ) : (
                        <span>{callerTitle}</span>
                      )}
                      {call.contact_company && <span className="font-normal text-muted">· {call.contact_company}</span>}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
                      {call.from_number && <span>From {call.from_number}</span>}
                      {call.to_number && <span>→ {call.to_number}</span>}
                      <span>· {formatLondonDateTime(call.started_at)}</span>
                      <span className="inline-flex items-center rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums text-ink/75 ring-1 ring-inset ring-line">
                        {formatDuration(call.duration_sec)}
                      </span>
                      {call.status && call.status !== 'completed' && <span>· {call.status.replace('_', ' ')}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Tag tone={URGENCY_TONE[urgency] || 'neutral'} className="text-[10px] uppercase tracking-wider">
                    {urgency}
                  </Tag>
                  <Tag tone={CATEGORY_TONE[category] || 'neutral'} className="text-[10px] uppercase tracking-wider">
                    {category}
                  </Tag>
                  {call.forwarded_to && <Tag tone="accent" title={`Forwarded to ${call.forwarded_to}`}>Forwarded</Tag>}
                  {call.property_id && (
                    <a
                      href={`#/property/${encodeURIComponent(call.property_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-teal hover:underline"
                    >
                      {call.property_name || 'Property'}
                    </a>
                  )}
                  {call.run_id && (
                    <a
                      href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-teal/25 bg-teal-soft/60 px-2 py-0.5 text-[11px] font-medium text-teal hover:underline"
                    >
                      {call.run_recipe_name || 'Recipe run'} →
                    </a>
                  )}
                </div>
              </div>

              {call.recording_url && (
                <div className="rounded-md border border-line bg-white p-2.5">
                  <div className="mb-1.5 text-xs font-medium text-muted">Recording</div>
                  <audio controls src={call.recording_url} className="w-full" />
                </div>
              )}

              {call.summary && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">AI summary</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">{call.summary}</p>
                </div>
              )}

              {reasons.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Triage reasons</h3>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-ink/80">
                    {reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {actionItems.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Action items</h3>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-ink">
                    {actionItems.map((item, i) => (
                      <li key={i}>
                        {typeof item === 'string' ? item : item?.title || item?.text || item?.name || JSON.stringify(item)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {extractedEntries.length > 0 && (
                <div>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Extracted details</h3>
                  <div className="overflow-hidden rounded-md border border-line">
                    <table className="w-full text-sm">
                      <tbody>
                        {extractedEntries.map(([k, v]) => (
                          <tr key={k} className="border-b border-line last:border-b-0">
                            <th scope="row" className="w-1/3 bg-paper/50 px-3 py-1.5 text-left text-xs font-medium text-muted">
                              {k.replace(/_/g, ' ')}
                            </th>
                            <td className="px-3 py-1.5 text-ink">
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Transcript</h3>
                {transcript.length === 0 ? (
                  <p className="text-sm text-muted">No transcript available for this call.</p>
                ) : (
                  <ol className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-line bg-paper/30 p-3">
                    {transcript.map((turn, idx) => (
                      <li key={idx} className="flex gap-2.5 text-sm">
                        <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-muted">
                          {formatAtSec(turn.atSec)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-ink">{turn.speaker || 'Speaker'}: </span>
                          <span className="whitespace-pre-wrap text-ink/90">{turn.text}</span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>

      {callback && <CallbackBuilder call={call} close={()=>setCallback(false)}/>}
      {taskModalOpen && call && (
        <CreateTaskModal
          call={call}
          onClose={() => setTaskModalOpen(false)}
          onCreated={() => {
            setNotice('Task created.');
            onChanged?.();
          }}
        />
      )}
      {forwardModalOpen && call && (
        <ForwardCallModal
          call={call}
          onClose={() => setForwardModalOpen(false)}
          onForwarded={(res) => {
            detail.reload();
            onChanged?.();
            setNotice(`Forwarded${res?.forwarded_to ? ` to ${res.forwarded_to}` : ''}.`);
          }}
        />
      )}
      {runModalOpen && call && (
        <RunRecipePickerModal
          call={call}
          onClose={() => setRunModalOpen(false)}
          onStarted={() => {
            detail.reload();
            onChanged?.();
          }}
        />
      )}
    </>
  );
}

/**
 * Calls card for Today view with Inbox / Archived toggle, urgent pinning,
 * transcript modal, task creation, forwarding, recipe launch and mock simulation.
 */
export function CallsInboxPanel({ onOpenRunModal }) {
  const [view, setView] = useState('inbox');
  const calls = useLoad(
    () => api.get('/api/calls', { inbox: view === 'archived' ? 'archived' : 'new,read' }),
    `calls-inbox-${view}`,
  );
  const providers = useLoad(
    () => api.get('/api/settings/providers').catch(() => ({ calls: 'mock' })),
    'calls-providers',
  );
  const [simOpen, setSimOpen] = useState(false);
  const simRef = useRef(null);
  const [activeCall, setActiveCall] = useState(null);
  const [taskCall, setTaskCall] = useState(null);
  const [forwardCall, setForwardCall] = useState(null);
  const [runCall, setRunCall] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!simOpen) return undefined;
    const onPointer = (e) => {
      if (!simRef.current?.contains(e.target)) setSimOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setSimOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [simOpen]);

  const isMock = (providers.data?.calls || 'mock') === 'mock';

  const sortedCalls = useMemo(() => {
    const rows = [...(calls.data || [])];
    if (view !== 'inbox') return rows;
    return rows.sort((a, b) => {
      const au = a.triage?.urgency === 'urgent' ? 0 : 1;
      const bu = b.triage?.urgency === 'urgent' ? 0 : 1;
      if (au !== bu) return au - bu;
      return String(b.started_at || '').localeCompare(String(a.started_at || ''));
    });
  }, [calls.data, view]);

  const simulateCall = async (scenario) => {
    setSimOpen(false);
    setBusyKey(`sim:${scenario}`);
    setError(null);
    setFeedback(null);
    try {
      await api.post('/api/dev/mock/inbound-call', { scenario });
      if (view !== 'inbox') setView('inbox');
      else calls.reload();
      setFeedback('Simulated inbound call added.');
    } catch (e) {
      setError(e);
    } finally {
      setBusyKey(null);
    }
  };

  const forward = async (c) => {
    setBusyKey(`forward:${c.id}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.post(`/api/calls/${c.id}/forward`, {});
      calls.reload();
      setFeedback(`Forwarded call from ${c.contact_name || c.from_number || 'caller'}${res?.forwarded_to ? ` to ${res.forwarded_to}` : ''}.`);
    } catch (e) {
      if (/email|recipient|forward/i.test(e?.message || '')) {
        setForwardCall(c);
      } else {
        setError(e);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const [callback,setCallback]=useState(null);
  const callBack=setCallback;

  const archiveCall = async (c) => {
    setBusyKey(`archive:${c.id}`);
    setError(null);
    setFeedback(null);
    try {
      await api.post(`/api/calls/${c.id}/archive`);
      calls.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusyKey(null);
    }
  };

  const newCount = view === 'inbox' ? sortedCalls.filter((c) => c.inbox_state === 'new').length : 0;

  return (
    <>
      <Card
        title={
          <span className="inline-flex items-center gap-1.5">
            <span>Calls</span>
            {newCount > 0 && (
              <span className="rounded-full bg-lime px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums text-ink">
                {newCount} new
              </span>
            )}
          </span>
        }
        subtitle="Call transcripts, triage and follow-up actions"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented
              size="sm"
              label="Calls view"
              value={view}
              onChange={setView}
              options={[
                { value: 'inbox', label: 'Inbox' },
                { value: 'archived', label: 'Archived' },
              ]}
            />
            {isMock && (
              <div ref={simRef} className="relative">
                <Button
                  size="sm"
                  disabled={!!busyKey}
                  aria-haspopup="menu"
                  aria-expanded={simOpen}
                  onClick={() => setSimOpen((o) => !o)}
                >
                  {busyKey?.startsWith('sim:') ? 'Simulating…' : 'Simulate call ▾'}
                </Button>
                {simOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-30 mt-1 min-w-[190px] rounded-xl border border-line bg-white py-1 text-[13px] shadow-float"
                  >
                    {MOCK_SCENARIOS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        role="menuitem"
                        onClick={() => simulateCall(s.id)}
                        className="block w-full px-3 py-1.5 text-left text-ink hover:bg-paper"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        }
      >
        <div className="space-y-2">
          <ErrorNotice error={error || calls.error} onRetry={calls.reload} />
          {feedback && <Notice tone="success">{feedback}</Notice>}

          {calls.loading && !calls.data ? (
            <Loading />
          ) : sortedCalls.length === 0 ? (
            <p className="py-1.5 text-[13px] text-muted">
              {view === 'archived'
                ? 'No archived calls.'
                : 'No calls in the inbox. New inbound and outbound call summaries appear here.'}
            </p>
          ) : (
            <div className="space-y-1.5">
              {sortedCalls.map((c) => {
                const urgency = c.triage?.urgency || 'normal';
                const category = c.triage?.category || 'other';
                const isUrgent = urgency === 'urgent';
                const isNew = c.inbox_state === 'new';
                const phoneNumber = c.direction === 'outbound' ? c.to_number : c.from_number;
                const displayName = c.contact_name || phoneNumber || 'Unknown caller';

                return (
                  <article
                    key={c.id}
                    className={cx(
                      'rounded-xl border p-2.5 shadow-card transition hover:shadow-card-hover',
                      isUrgent
                        ? 'border-rose-300 bg-rose-50/60'
                        : isNew
                          ? 'border-teal/35 bg-teal-soft/20'
                          : 'border-line bg-white',
                    )}
                  >
                    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <DirectionIcon direction={c.direction} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            {isNew && (
                              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-teal" title="Unread" />
                            )}
                            {c.contact_id ? (
                              <a
                                href={`#/contact/${encodeURIComponent(c.contact_id)}`}
                                className="truncate text-[13px] font-semibold text-teal hover:underline"
                              >
                                {displayName}
                              </a>
                            ) : (
                              <span className="truncate text-[13px] font-semibold text-ink">{displayName}</span>
                            )}
                            {c.contact_company && (
                              <span className="truncate text-xs text-muted">{c.contact_company}</span>
                            )}
                            {c.contact_name && phoneNumber && (
                              <span className="text-xs tabular-nums text-muted">{phoneNumber}</span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
                            <span>{formatCallShortTime(c.started_at)}</span>
                            <span className="inline-flex items-center rounded-md bg-paper px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums text-ink/75 ring-1 ring-inset ring-line">
                              {formatDuration(c.duration_sec)}
                            </span>
                            {c.status && c.status !== 'completed' && (
                              <span>· {c.status.replace('_', ' ')}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <Tag
                          tone={URGENCY_TONE[urgency] || 'neutral'}
                          className="text-[10px] uppercase tracking-wider"
                        >
                          {urgency}
                        </Tag>
                        <Tag
                          tone={CATEGORY_TONE[category] || 'neutral'}
                          className="text-[10px] uppercase tracking-wider"
                        >
                          {category}
                        </Tag>
                        {c.forwarded_to && (
                          <Tag tone="accent" title={`Forwarded to ${c.forwarded_to}`}>
                            Forwarded
                          </Tag>
                        )}
                        {c.property_id && (
                          <a
                            href={`#/property/${encodeURIComponent(c.property_id)}`}
                            className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-teal hover:underline"
                          >
                            {c.property_name || 'Property'}
                          </a>
                        )}
                        {c.run_id && (
                          <a
                            href={`#/recipes/runs/${encodeURIComponent(c.run_id)}`}
                            className="inline-flex items-center rounded-full border border-teal/25 bg-teal-soft/60 px-2 py-0.5 text-[11px] font-medium text-teal hover:underline"
                          >
                            {c.run_recipe_name || 'Recipe run'}
                          </a>
                        )}
                      </div>
                    </div>

                    {c.summary && (
                      <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-ink/90 sm:line-clamp-1" title={c.summary}>
                        {c.summary}
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="primary" onClick={() => setActiveCall(c)}>
                        Transcript
                      </Button>
                      <Button size="sm" disabled={!!busyKey} onClick={() => forward(c)}>
                        {busyKey === `forward:${c.id}` ? 'Forwarding…' : 'Forward'}
                      </Button>
                      <Button size="sm" disabled={!!busyKey} onClick={() => setTaskCall(c)}>
                        Task
                      </Button>
                      <Button
                        size="sm"
                        disabled={!!busyKey}
                        onClick={() => {
                          if (typeof onOpenRunModal === 'function') onOpenRunModal({ call: c });
                          else setRunCall(c);
                        }}
                      >
                        Run recipe
                      </Button>
                      <Button size="sm" disabled={!!busyKey} onClick={() => callBack(c)}>
                        {busyKey === `callback:${c.id}` ? 'Calling…' : 'Call back'}
                      </Button>
                      {view !== 'archived' && c.inbox_state !== 'archived' && (
                        <Button size="sm" variant="ghost" disabled={!!busyKey} onClick={() => archiveCall(c)}>
                          {busyKey === `archive:${c.id}` ? 'Archiving…' : 'Archive'}
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {activeCall && (
        <TranscriptModal
          callId={activeCall.id}
          initialCall={activeCall}
          onClose={() => setActiveCall(null)}
          onChanged={calls.reload}
          onOpenRunModal={onOpenRunModal}
        />
      )}

      {callback && <CallbackBuilder call={callback} close={()=>setCallback(null)}/>}
      {taskCall && (
        <CreateTaskModal
          call={taskCall}
          onClose={() => setTaskCall(null)}
          onCreated={() => {
            setFeedback('Task created from call.');
            calls.reload();
          }}
        />
      )}

      {forwardCall && (
        <ForwardCallModal
          call={forwardCall}
          onClose={() => setForwardCall(null)}
          onForwarded={(res) => {
            setFeedback(`Forwarded${res?.forwarded_to ? ` to ${res.forwarded_to}` : ''}.`);
            calls.reload();
          }}
        />
      )}

      {runCall && (
        <RunRecipePickerModal
          call={runCall}
          onClose={() => setRunCall(null)}
          onStarted={() => {
            setFeedback('Recipe run started.');
            calls.reload();
          }}
        />
      )}
    </>
  );
}

function CallbackBuilder({call,close}) {
  const [when,setWhen]=useState('');
  const [goal,setGoal]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const phone=call.direction==='outbound'?call.to_number:call.from_number;
  const name=call.contact_name || phone;
  const build=async()=>{
    setBusy(true);setError(null);
    try{
      const until=when ? new Date(when).toISOString() : null;
      if(until && Date.parse(until)<=Date.now()) throw Error('Choose a future time.');
      const draft=await api.post('/api/recipes/calls/draft-script',{
        goal,contactName:name,propertyContext:call.property_name || ''});
      const steps=[
        {id:'review',type:'approval.ask',config:{title:'Call back '+name,summary:[when || 'Next permitted time',goal,draft.script].join('\n')},
          next:{onSuccess:until?'schedule':'callback',onFailure:null,onExpired:null}},
        ...(until?[{id:'schedule',type:'wait.duration',config:{until},next:'callback'}]:[]),
        {id:'callback',type:'call.place',config:{to:phone,contactId:call.contact_id,contactName:name,brief:goal+'\n'+draft.script,gatherInfoOnly:true},next:null},
      ];
      const recipe=await api.post('/api/recipes',{name:'Call back '+name,description:goal,is_one_shot:true,
        attached_record_type:'call',attached_record_id:call.id,trigger:{kind:'manual'},inputs:[],
        limits:{maxCallsPerRun:1,mayCommit:false,maxSpendGBP:0},steps});
      close();
      navigate('/recipes/'+recipe.id);
    }catch(e){setError(e);setBusy(false);}
  };
  return <Modal open onClose={close} title={'Plan a call to '+name} footer={<Button variant="primary" disabled={busy || !goal.trim() || !phone || call.contact_do_not_call} onClick={build}>{busy?'Preparing…':'Build one shot for review'}</Button>}>
    <div className="space-y-3 text-sm">
      <ErrorNotice error={error}/>
      {(!phone || call.contact_do_not_call) && <Notice tone="danger">Check the phone number and do-not-call flag.</Notice>}
      {call.summary && <p>{call.summary}</p>}
      <ActivityButton type="call" id={call.id} label="Review calls and activity"/>
      <label className="block">What should the assistant do?
        <textarea className="mt-1 w-full rounded border border-line p-2" rows={4} value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Ask whether Tuesday at 10 is still available and report back."/></label>
      <label className="block">Earliest callback in your local time
        <input className="mt-1 block rounded border border-line p-2" type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)}/></label>
      <p>Leave blank for the next permitted calling window. Review the script and start the run to request approval. The call still follows your calling hours and cannot commit to a booking.</p>
    </div>
  </Modal>;
}
