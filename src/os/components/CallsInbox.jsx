import { DecisionClock, DecisionDetails, DecisionSnooze, decisionDate } from './DecisionDetails.jsx';
import EventLink from './EventLink.jsx';
import { ActivityButton, ActivityList } from '../components/Activity.jsx';
import TranscriptBubbles from '../components/TranscriptBubbles.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextInput, cx } from '../../components/ui.jsx';
import { decisionHref } from '../../lib/decisions.js';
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

export function formatCallShortTime(iso) {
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

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatAtSec(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return '00:00';
  const s = Math.max(0, Math.floor(Number(sec)));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const URGENCY_TONE = {
  urgent: 'solidDanger',
  normal: 'neutral',
  low: 'neutral',
};

export const CATEGORY_TONE = {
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

export function DirectionIcon({ direction }) {
  const inbound = direction !== 'outbound';
  return (
    <span
      title={inbound ? 'Inbound call' : 'Outbound call'}
      aria-label={inbound ? 'Inbound call' : 'Outbound call'}
      className={cx(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        inbound ? 'bg-brand-soft text-brand' : 'bg-paper text-ink',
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
export function PendingApprovalsStrip({ onChanged, cards, recordPath }) {
  const list = useLoad(() => api.get('/api/approvals', {
    status:'pending', limit:500, record_id:recordPath?.split('/').at(-1), view:recordPath ? undefined : 'today',
  }), 'pending-approvals-strip'+(recordPath || ''));
  const [choices, setChoices] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [snooze, setSnooze] = useState(null);
  const [now, setNow] = useState(Date.now);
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

  // Reload at the next reminder or expiry, and when returning from a background tab.
  useEffect(() => {
    const wake = () => { setNow(Date.now()); reload(); };
    const deadlines = (list.data || []).flatMap(a => [Date.parse(a.snoozed_until), Date.parse(a.expires_at)])
      .filter(time => time > now);
    const timer = deadlines.length ? setTimeout(wake, Math.min(86400000, Math.max(1, Math.min(...deadlines) - Date.now()))) : null;
    window.addEventListener('focus', wake);
    return () => { clearTimeout(timer); window.removeEventListener('focus', wake); };
  }, [list.data, now, reload]);

  async function changeSnooze(item, time) {
    setBusyId(item.id);
    setError(null);
    try {
      const result = await api.patch('/api/approvals/' + item.id + '/snooze', {
        until: time === null ? null : new Date(time).toISOString(),
      });
      list.setData(rows => rows?.map(row => row.id === item.id ? {...row, ...result} : row));
      setNow(Date.now());
      setSnooze(null);
      reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  }

  const pending = (list.data || []).filter(a => {
    if (a.expires_at && Date.parse(a.expires_at) <= now) return false;
    if (!recordPath) return true;
    const path = decisionHref(a)?.replace(/^#/, '').split('?')[0];
    return path === recordPath || path?.startsWith(recordPath + '/');
  });
  const sleeping = pending.filter(a => Date.parse(a.snoozed_until) > now)
    .sort((a,b) => Date.parse(a.snoozed_until) - Date.parse(b.snoozed_until));
  const items = pending.filter(a => !(Date.parse(a.snoozed_until) > now));
  if (!list.error && pending.length === 0) return null;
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

  if (list.error && pending.length === 0) {
    return <ErrorNotice error={list.error} onRetry={reload} />;
  }

  return (
    <section
      aria-label="Pending approvals" data-folded={cards?.hidden.includes('approvals')}
      className="rounded-xl border border-amber-300/80 bg-amber-50/70 p-2.5 shadow-card sm:p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500 ring-2 ring-amber-200" aria-hidden="true" />
          <button className="text-[13px] font-semibold text-ink sm:text-sm" aria-expanded={!cards?.hidden.includes('approvals')} onClick={()=>cards?.toggle('approvals')}>
            {cards?.hidden.includes('approvals')?'▸':'▾'} Needs your decision
          </button>
          <Tag tone="warning" className="tabular-nums">{items.length}</Tag>
          {!!sleeping.length && <span className="text-xs text-muted">{sleeping.length} snoozed</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <a href="#/settings/recipes" className="text-amber-900/75 hover:text-ink hover:underline">
            Mirrored to Telegram when configured
          </a>
          <a href="#/settings/ai" className="font-medium text-brand hover:underline">
            Approval history
          </a>
        </div>
      </div>

      {snooze && pending.some(a => a.id === snooze.id) &&
        <DecisionSnooze item={snooze} busy={!!busyId} error={error} save={changeSnooze}
          close={() => { setSnooze(null); setError(null); }} />}
      {!snooze && error && (
        <div className="mb-2">
          <ErrorNotice error={error} />
        </div>
      )}

      <div className="space-y-1.5">
        {items.map((a) => {
          const options = Array.isArray(a.payload?.options) && a.payload.options.length > 0 ? a.payload.options : null;
          const activeChoice = options ? (choices[a.id] ?? optionKey(options[0], 0)) : undefined;
          const question = typeof a.payload?.question === 'string' && a.payload.question !== a.title ? a.payload.question : null;
          const isBusy = busyId === a.id;
          const href = recordPath ? null : decisionHref(a);

          return (
            <div
              key={a.id}
              onClick={(e) => {
                // The whole card opens the record, except its own controls and any text being selected.
                if (href && !e.target.closest('a,button,label,input,details') && !window.getSelection()?.toString()) window.location.hash = href;
              }}
              className={cx('rounded-lg border border-amber-200/90 bg-white px-2.5 py-2 shadow-card', href && 'cursor-pointer hover:border-brand/50')}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 break-words">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {href
                      ? <a href={href} className="text-[13px] font-semibold leading-snug text-ink hover:text-brand hover:underline">{a.title} →</a>
                      : <span className="text-[13px] font-semibold leading-snug text-ink">{a.title}</span>}
                    {a.kind && <Tag tone="warning">{a.kind}</Tag>}
                  </div>
                  {question && <p className="mt-0.5 text-[13px] font-medium leading-snug text-ink/90">{question}</p>}
                  {recordPath && a.payload?.action === 'add_lines' && Array.isArray(a.payload.lines) &&
                    <div className="my-2 rounded-lg bg-paper p-3 text-xs">
                      <strong>Extracted from email · awaiting approval</strong>
                      {a.payload.lines.map((line,i)=><div key={i} className="mt-2 flex justify-between gap-2 border-t border-line pt-2">
                        <div>{line.date} · {line.category}<br/>{line.description}</div>
                        <strong>{Number(line.amount).toLocaleString('en-GB',{style:'currency',currency:'GBP'})}</strong>
                      </div>)}
                    </div>}
                  <DecisionDetails item={a}/>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {!recordPath && <DecisionClock item={a} disabled={!!busyId} onClick={() => { setError(null); setSnooze(a); }} />}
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
                          selected ? 'border-brand bg-brand-soft/50 text-ink' : 'border-line bg-paper/50 text-ink/80 hover:bg-paper',
                        )}
                      >
                        <input
                          type="radio"
                          name={`approval-choice-${a.id}`}
                          value={key}
                          checked={selected}
                          onChange={() => setChoices((prev) => ({ ...prev, [a.id]: key }))}
                          className="mt-0.5 accent-brand"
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
      {!!sleeping.length && (
        <details className="mt-2 text-xs">
          <summary className="w-fit cursor-pointer py-1 font-semibold">Snoozed until {decisionDate(sleeping[0].snoozed_until)} · UK time</summary>
          {sleeping.map(a => (
            <div key={a.id} className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-2">
              <div className="min-w-0 flex-1 basis-40 break-words">
                <strong>{a.title}</strong>
                <p className="text-muted">{decisionDate(a.snoozed_until)}</p>
              </div>
              <DecisionClock item={a} disabled={!!busyId} onClick={() => { setError(null); setSnooze(a); }} />
              <Button size="sm" disabled={!!busyId} onClick={() => changeSnooze(a,null)}>Show now</Button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function EmailIcon({ urgent }) {
  return (
    <span
      title={urgent ? 'Urgent email' : 'Email needing reply'}
      aria-label={urgent ? 'Urgent email' : 'Email needing reply'}
      className={cx(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        urgent ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800',
      )}
    >
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
        <path d="m3 5.5 7 5 7-5" />
      </svg>
    </span>
  );
}

export function SparkleGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M10 2.25 11.75 7.5 17 9.25l-5.25 1.75L10 16.25 8.25 11 3 9.25 8.25 7.5 10 2.25ZM15.5 13.25l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75.75-2Z" />
    </svg>
  );
}

function futureDateIso(days = 1) {
  const d = new Date(Date.now() + Number(days || 0) * 86400000);
  return d.toISOString().slice(0, 10);
}

function buildOneShotSteps(title, summary, actions, fallbackContactName) {
  const valid = (actions || []).filter((a) => {
    if (a.type === 'email.send') return Boolean(a.to?.trim() && a.subject?.trim() && a.body?.trim());
    if (a.type === 'call.place') return Boolean(a.to?.trim() && (a.brief || a.body || '').trim());
    if (a.type === 'wait.duration') return Number(a.days) > 0;
    return false;
  });
  const stepIds = valid.map((_, idx) => `step_${idx + 1}`);
  const firstId = stepIds[0] || null;
  const steps = [
    {
      id: 'review',
      type: 'approval.ask',
      config: {
        title: title.slice(0, 140),
        summary: summary.slice(0, 1800),
      },
      next: { onSuccess: firstId, onFailure: null, onExpired: null },
    },
  ];
  valid.forEach((a, idx) => {
    const id = stepIds[idx];
    const nextId = stepIds[idx + 1] || null;
    if (a.type === 'email.send') {
      steps.push({
        id,
        type: 'email.send',
        config: {
          to: a.to.trim(),
          subject: a.subject.trim(),
          body: a.body.trim(),
        },
        next: nextId,
      });
    } else if (a.type === 'wait.duration') {
      steps.push({
        id,
        type: 'wait.duration',
        config: {
          days: Math.max(1, Math.round(Number(a.days) || 1)),
          stopOnReply: a.stopOnReply !== false,
        },
        next: nextId,
      });
    } else if (a.type === 'call.place') {
      steps.push({
        id,
        type: 'call.place',
        config: {
          to: a.to.trim(),
          contactName: a.contactName || fallbackContactName || '',
          brief: (a.brief || a.body || '').trim(),
          gatherInfoOnly: true,
        },
        next: nextId,
      });
    }
  });
  return { steps, count: valid.length };
}

export function CreateTaskModal({ call = null, email = null, onClose, onCreated }) {
  const isEmail = Boolean(email && !call);
  const item = call || email;
  const projects = useLoad(() => api.get('/api/projects', { limit: 100 }), `task-projects-${isEmail ? 'email' : 'call'}`);
  const [projectId, setProjectId] = useState('');
  const defaultName = useMemo(() => {
    if (isEmail) {
      const subject = email?.subject || '(no subject)';
      return email?.property_name ? `${subject} · ${email.property_name}`.slice(0, 200) : subject.slice(0, 200);
    }
    const firstAction = Array.isArray(call?.action_items) && call.action_items[0];
    if (typeof firstAction === 'string' && firstAction.trim()) return firstAction.trim().slice(0, 200);
    if (firstAction && typeof firstAction === 'object') {
      const text = firstAction.title || firstAction.text || firstAction.name;
      if (text) return String(text).slice(0, 200);
    }
    const who = call?.contact_name || call?.from_number || 'caller';
    return call?.summary ? `${who}: ${call.summary}`.slice(0, 200) : `Follow up call with ${who}`;
  }, [call, email, isEmail]);
  const [name, setName] = useState(defaultName);
  const [dueOn, setDueOn] = useState('');
  const [markDone, setMarkDone] = useState(isEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const candidates = (projects.data || []).filter((p) => !item?.property_id || p.property_id === item.property_id);
  const onlyProject = item?.property_id && candidates.length === 1 ? candidates[0].id : '';
  useEffect(() => { setProjectId(onlyProject); }, [onlyProject]);

  const submit = async (e) => {
    e.preventDefault();
    if (!projectId || !name.trim() || !item) return;
    setBusy(true);
    setError(null);
    try {
      const endpoint = isEmail ? `/api/email/${email.id}/task` : `/api/calls/${call.id}/task`;
      const res = await api.post(endpoint, {
        project_id: projectId,
        name: name.trim(),
        ...(dueOn ? { due_on: dueOn } : {}),
        ...(isEmail ? { mark_done: markDone } : {}),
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
      title={isEmail ? 'Create task from email' : 'Create task from call'}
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
        ) : !item?.property_id && !candidates.length ? (
          <Notice tone="warning">No projects found. Create a project in Tasks first.</Notice>
        ) : (
          <Select
            label="Project"
            value={projectId}
            onChange={setProjectId}
            options={[
              { value: '', label: 'Choose a project' },
              ...candidates.map((p) => ({ value: p.id, label: p.name })),
              ...(item?.property_id ? [{ value: 'new-maintenance', label: '+ New maintenance project' }] : []),
            ]}
          />
        )}
        <TextInput label="Task name" maxLength={200} value={name} onChange={setName} autoFocus />
        <TextInput label="Due date (optional)" type="date" value={dueOn} onChange={setDueOn} />
        {isEmail && (
          <label className="flex items-center gap-2 text-xs text-ink">
            <input type="checkbox" className="h-4 w-4 accent-brand" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} />
            Also mark email as done
          </label>
        )}
      </form>
    </Modal>
  );
}

export function AiNextStepModal({ kind, item, onClose, onCompleted }) {
  const isEmail = kind === 'email';
  const [instruction, setInstruction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [mode, setMode] = useState('one_shot_recipe');
  const [busy, setBusy] = useState(null);

  // Editable draft fields synced from AI plan
  const [recipeName, setRecipeName] = useState('');
  const [recipeDesc, setRecipeDesc] = useState('');
  const [recipeActions, setRecipeActions] = useState([]);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskName, setTaskName] = useState('');
  const [taskDueOn, setTaskDueOn] = useState('');
  const [markEmailDone, setMarkEmailDone] = useState(isEmail);
  const [cbGoal, setCbGoal] = useState('');
  const [cbScript, setCbScript] = useState('');
  const [cbWhen, setCbWhen] = useState('');

  const projects = useLoad(() => api.get('/api/projects', { limit: 100 }), `ai-ns-projects-${kind}`);

  const applyResponse = (res) => {
    setData(res);
    const p = res?.plan;
    if (!p) return;
    setRecipeName(p.oneShotRecipe?.name || '');
    setRecipeDesc(p.oneShotRecipe?.description || '');
    setRecipeActions(Array.isArray(p.oneShotRecipe?.actions) ? p.oneShotRecipe.actions.map((a) => ({ ...a })) : []);
    setEmailTo(p.emailReply?.to || res.email || '');
    setEmailSubject(p.emailReply?.subject || '');
    setEmailBody(p.emailReply?.body || '');
    setTaskName(p.task?.name || '');
    setTaskDueOn(p.task?.dueDays != null ? futureDateIso(p.task.dueDays) : '');
    setCbGoal(p.callback?.goal || '');
    setCbScript(p.callback?.script || '');
    if (p.recommendedAction) {
      if (p.recommendedAction === 'callback' && (!res.phone || res.contact?.do_not_call)) {
        setMode(isEmail ? 'email_reply' : 'one_shot_recipe');
      } else {
        setMode(p.recommendedAction);
      }
    }
  };

  const fetchPlan = async (customInstruction = '') => {
    setLoading(true);
    setError(null);
    try {
      const endpoint = isEmail
        ? `/api/email/${encodeURIComponent(item.id)}/ai-next-step`
        : `/api/calls/${encodeURIComponent(item.id)}/ai-next-step`;
      const res = await api.post(endpoint, customInstruction.trim() ? { instruction: customInstruction.trim() } : {});
      applyResponse(res);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPlan('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, item.id]);

  const candidates = useMemo(
    () => (projects.data || []).filter((p) => !item?.property_id || p.property_id === item.property_id),
    [projects.data, item?.property_id],
  );
  useEffect(() => {
    if (!taskProjectId && item?.property_id && candidates.length === 1) {
      setTaskProjectId(candidates[0].id);
    }
  }, [candidates, item?.property_id, taskProjectId]);

  const updateRecipeAction = (idx, patch) => {
    setRecipeActions((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const createOneShot = async ({ startAndApprove = true, overrideActions = null, overrideName = null } = {}) => {
    setBusy(startAndApprove ? 'run' : 'builder');
    setError(null);
    try {
      const nameToUse = (overrideName || recipeName || `Follow up: ${data?.title || item.id}`).trim().slice(0, 120);
      const actionsToUse = overrideActions || recipeActions;
      const summaryLines = actionsToUse.map((a, i) => {
        if (a.type === 'email.send') return `${i + 1}. Email ${a.to || '(missing recipient)'}: ${a.subject}`;
        if (a.type === 'wait.duration') return `${i + 1}. Wait ${a.days} day${Number(a.days) === 1 ? '' : 's'}${a.stopOnReply !== false ? ' (stop on reply)' : ''}`;
        return `${i + 1}. AI call ${a.to || '(missing phone)'}: ${(a.brief || '').slice(0, 120)}`;
      }).join('\n');
      const { steps, count } = buildOneShotSteps(nameToUse, summaryLines, actionsToUse, data?.contact?.name || data?.title || '');
      if (!count) throw new Error('Add at least one valid email recipient, phone number, or wait step.');

      const recipe = await api.post('/api/recipes', {
        name: nameToUse,
        description: recipeDesc.trim() || `AI next step from ${isEmail ? 'email' : 'call'}`,
        is_one_shot: true,
        attached_record_type: kind,
        attached_record_id: item.id,
        trigger: { kind: 'manual' },
        inputs: [],
        limits: {
          maxCallsPerRun: actionsToUse.filter((a) => a.type === 'call.place').length || 0,
          mayCommit: false,
          maxSpendGBP: 0,
        },
        steps,
      });

      if (!startAndApprove) {
        onCompleted?.(`Opened one-shot recipe “${recipe.name}”.`);
        onClose();
        navigate(`/recipes/${recipe.id}`);
        return;
      }

      await api.post(`/api/recipes/${recipe.id}/runs`, {
        dryRun: false,
        record_type: kind,
        record_id: item.id,
      });
      window.dispatchEvent(new Event('nectar:approvals'));
      onCompleted?.(`Automation queued for your approval in Today & Telegram: “${recipe.name}”.`);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveEmailDraft = async ({ send = false } = {}) => {
    setBusy(send ? 'send' : 'draft');
    setError(null);
    try {
      if (!emailTo.trim() || !emailSubject.trim() || !emailBody.trim()) {
        throw new Error('Enter recipient email, subject, and message.');
      }
      if (!isEmail) {
        await createOneShot({
          startAndApprove: true,
          overrideName: `Email ${data?.title || emailTo}`.slice(0, 120),
          overrideActions: [{ type: 'email.send', to: emailTo.trim(), subject: emailSubject.trim(), body: emailBody.trim() }],
        });
        return;
      }
      const draft = await api.post(`/api/email/${encodeURIComponent(item.id)}/drafts/blank`, {});
      await api.patch(`/api/email/drafts/${encodeURIComponent(draft.id)}`, {
        to: emailTo.trim(),
        subject: emailSubject.trim(),
        body: emailBody.trim(),
      });
      if (send) {
        await api.post(`/api/email/drafts/${encodeURIComponent(draft.id)}/send`, {
          to: emailTo.trim(),
          subject: emailSubject.trim(),
          body: emailBody.trim(),
        });
        await api.patch(`/api/email/${encodeURIComponent(item.id)}`, {
          status: 'done',
          resolved: true,
          needs_attention: false,
        }).catch(() => {});
        window.dispatchEvent(new Event('nectar:approvals'));
        onCompleted?.(`Reply queued to send to ${emailTo.trim()}.`);
      } else {
        onCompleted?.('Draft reply saved.');
      }
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const handleCreateTask = async () => {
    if (!taskProjectId || !taskName.trim()) {
      setError(new Error('Choose a project and enter a task name.'));
      return;
    }
    setBusy('task');
    setError(null);
    try {
      const endpoint = isEmail ? `/api/email/${item.id}/task` : `/api/calls/${item.id}/task`;
      await api.post(endpoint, {
        project_id: taskProjectId,
        name: taskName.trim(),
        ...(taskDueOn ? { due_on: taskDueOn } : {}),
        ...(isEmail ? { mark_done: markEmailDone } : {}),
      });
      onCompleted?.(`Task created: ${taskName.trim()}`);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const handleCallback = async () => {
    const phone = data?.phone;
    if (!phone || data?.contact?.do_not_call) {
      setError(new Error('Check the phone number and do-not-call flag.'));
      return;
    }
    if (!cbGoal.trim()) {
      setError(new Error('Enter the goal for the callback.'));
      return;
    }
    const actions = [];
    if (cbWhen) {
      const until = new Date(cbWhen).toISOString();
      if (Date.parse(until) <= Date.now()) {
        setError(new Error('Choose a future time or leave blank.'));
        return;
      }
      actions.push({ type: 'call.place', to: phone, contactName: data?.title || '', brief: `${cbGoal.trim()}\n${cbScript.trim()}` });
      setBusy('callback');
      setError(null);
      try {
        const steps = [
          {
            id: 'review',
            type: 'approval.ask',
            config: { title: `Call back ${data?.title || phone}`, summary: `${cbWhen}\n${cbGoal.trim()}\n${cbScript.trim()}`.slice(0, 1800) },
            next: { onSuccess: 'schedule', onFailure: null, onExpired: null },
          },
          { id: 'schedule', type: 'wait.duration', config: { until }, next: 'callback' },
          { id: 'callback', type: 'call.place', config: { to: phone, contactName: data?.title || '', brief: `${cbGoal.trim()}\n${cbScript.trim()}`, gatherInfoOnly: true }, next: null },
        ];
        const recipe = await api.post('/api/recipes', {
          name: `Call back ${data?.title || phone}`.slice(0, 120),
          description: cbGoal.trim().slice(0, 280),
          is_one_shot: true,
          attached_record_type: kind,
          attached_record_id: item.id,
          trigger: { kind: 'manual' },
          inputs: [],
          limits: { maxCallsPerRun: 1, mayCommit: false, maxSpendGBP: 0 },
          steps,
        });
        await api.post(`/api/recipes/${recipe.id}/runs`, { dryRun: false, record_type: kind, record_id: item.id });
        window.dispatchEvent(new Event('nectar:approvals'));
        onCompleted?.(`Callback queued for approval in Today & Telegram: ${data?.title || phone}.`);
        onClose();
      } catch (e) {
        setError(e);
      } finally {
        setBusy(null);
      }
      return;
    }
    await createOneShot({
      startAndApprove: true,
      overrideName: `Call back ${data?.title || phone}`.slice(0, 120),
      overrideActions: [{ type: 'call.place', to: phone, contactName: data?.title || '', brief: `${cbGoal.trim()}\n${cbScript.trim()}` }],
    });
  };

  const canCallback = Boolean(data?.phone && !data?.contact?.do_not_call);
  const modeOptions = [
    { value: 'one_shot_recipe', label: 'Automate' },
    { value: 'email_reply', label: 'Email reply' },
    { value: 'create_task', label: 'Create task' },
    ...(canCallback ? [{ value: 'callback', label: 'Call back' }] : []),
  ];

  return (
    <Modal
      open
      wide
      title={`AI next step · ${isEmail ? 'Email' : 'Call'}`}
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button size="sm" onClick={onClose} disabled={!!busy}>Close</Button>
          {!loading && data && (
            <div className="flex flex-wrap items-center gap-1.5">
              {mode === 'one_shot_recipe' && (
                <>
                  <Button size="sm" disabled={!!busy} onClick={() => createOneShot({ startAndApprove: false })}>
                    {busy === 'builder' ? 'Opening…' : 'Open in Recipe Builder'}
                  </Button>
                  <Button size="sm" variant="primary" disabled={!!busy} onClick={() => createOneShot({ startAndApprove: true })}>
                    {busy === 'run' ? 'Queueing…' : 'Create & request approval'}
                  </Button>
                </>
              )}
              {mode === 'email_reply' && (
                <>
                  {isEmail && (
                    <Button size="sm" disabled={!!busy} onClick={() => handleSaveEmailDraft({ send: false })}>
                      {busy === 'draft' ? 'Saving…' : 'Save draft'}
                    </Button>
                  )}
                  <Button size="sm" variant="primary" disabled={!!busy} onClick={() => handleSaveEmailDraft({ send: true })}>
                    {busy === 'send' || busy === 'run'
                      ? 'Queueing…'
                      : isEmail ? 'Approve & send' : 'Queue via approval'}
                  </Button>
                </>
              )}
              {mode === 'create_task' && (
                <Button size="sm" variant="primary" disabled={!!busy || !taskProjectId || !taskName.trim()} onClick={handleCreateTask}>
                  {busy === 'task' ? 'Creating…' : 'Create task'}
                </Button>
              )}
              {mode === 'callback' && (
                <Button size="sm" variant="primary" disabled={!!busy || !cbGoal.trim()} onClick={handleCallback}>
                  {busy === 'callback' || busy === 'run' ? 'Queueing…' : 'Create callback for approval'}
                </Button>
              )}
            </div>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />

        {/* Source context strip */}
        <div className="rounded-xl border border-line bg-paper/60 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">{data?.title || item.subject || item.contact_name || 'Item'}</span>
            {data?.property?.name && <Tag tone="accent">{data.property.name}</Tag>}
          </div>
          {(data?.summary || item.summary || item.attention_reason) && (
            <p className="mt-1 line-clamp-2 text-muted">{data?.summary || item.summary || item.attention_reason}</p>
          )}
        </div>

        {/* Instruction refinement row */}
        <div className="flex flex-wrap items-end gap-2">
          <TextInput
            className="min-w-0 w-full sm:min-w-[240px] sm:flex-1"
            label="Tell AI what you want to happen next (optional)"
            placeholder="e.g. Ask for two availability slots and chase in 2 days"
            value={instruction}
            onChange={setInstruction}
          />
          <Button size="sm" disabled={loading || !!busy} onClick={() => fetchPlan(instruction)}>
            {loading ? 'Thinking…' : 'Regenerate'}
          </Button>
        </div>

        {loading && !data ? (
          <Loading />
        ) : data ? (
          <>
            {/* Rationale banner */}
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-brand/25 bg-brand-soft/40 px-3 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag tone={data.aiPowered ? 'accent' : 'neutral'}>
                    <SparkleGlyph />
                    {data.aiPowered ? 'AI recommended' : 'Smart suggestion'}
                  </Tag>
                  <span className="text-ink">{data.plan?.rationale}</span>
                </div>
                {!data.aiPowered && (
                  <p className="mt-1 text-[11px] text-muted">
                    Configure a Workshop agent in{' '}
                    <a href="#/settings/ai" onClick={onClose} className="font-medium text-brand hover:underline">
                      Settings › AI and Hermes
                    </a>{' '}
                    for richer personalised drafts.
                  </p>
                )}
              </div>
            </div>

            <Segmented label="Next step mode" value={mode} onChange={setMode} options={modeOptions} />

            {mode === 'one_shot_recipe' && (
              <div className="space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <TextInput label="One-shot recipe name" value={recipeName} onChange={setRecipeName} />
                  <TextInput label="Description" value={recipeDesc} onChange={setRecipeDesc} />
                </div>
                <div className="space-y-2">
                  {recipeActions.map((a, idx) => (
                    <div key={idx} className="space-y-2 rounded-xl border border-line bg-paper/40 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Tag tone={a.type === 'email.send' ? 'info' : a.type === 'call.place' ? 'warning' : 'neutral'}>
                          Step {idx + 1} · {a.type === 'email.send' ? 'Email' : a.type === 'call.place' ? 'AI call' : 'Wait'}
                        </Tag>
                        {recipeActions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setRecipeActions((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-xs font-medium text-rose-600 hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      {a.type === 'email.send' && (
                        <>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <TextInput label="To" type="email" value={a.to || ''} onChange={(v) => updateRecipeAction(idx, { to: v })} />
                            <TextInput label="Subject" value={a.subject || ''} onChange={(v) => updateRecipeAction(idx, { subject: v })} />
                          </div>
                          <textarea
                            rows={3}
                            className="w-full rounded-lg border border-line bg-white p-2 text-[13px] text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft"
                            value={a.body || ''}
                            onChange={(e) => updateRecipeAction(idx, { body: e.target.value })}
                          />
                        </>
                      )}
                      {a.type === 'wait.duration' && (
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <TextInput
                            className="w-28"
                            label="Wait days"
                            type="number"
                            min={1}
                            max={30}
                            value={String(a.days ?? 2)}
                            onChange={(v) => updateRecipeAction(idx, { days: Number(v) || 1 })}
                          />
                          <label className="mt-4 flex items-center gap-1.5 text-ink">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-brand"
                              checked={a.stopOnReply !== false}
                              onChange={(e) => updateRecipeAction(idx, { stopOnReply: e.target.checked })}
                            />
                            Stop automatically if they reply
                          </label>
                        </div>
                      )}
                      {a.type === 'call.place' && (
                        <>
                          <TextInput label="Phone number" value={a.to || ''} onChange={(v) => updateRecipeAction(idx, { to: v })} />
                          <textarea
                            rows={2}
                            className="w-full rounded-lg border border-line bg-white p-2 text-[13px] text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft"
                            value={a.brief || ''}
                            onChange={(e) => updateRecipeAction(idx, { brief: e.target.value })}
                          />
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <Notice tone="warning">
                  Safety gate active: starts with an owner approval card in Today &amp; Telegram before sending any email or placing a call.
                </Notice>
              </div>
            )}

            {mode === 'email_reply' && (
              <div className="space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <TextInput label="To" type="email" value={emailTo} onChange={setEmailTo} placeholder="recipient@example.co.uk" />
                  <TextInput label="Subject" value={emailSubject} onChange={setEmailSubject} />
                </div>
                <label className="block text-[11px] font-medium text-muted">
                  Message
                  <textarea
                    rows={6}
                    className="mt-1 w-full rounded-lg border border-line bg-white p-2.5 text-[13px] text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft"
                    value={emailBody}
                    onChange={(e) => setEmailBody(e.target.value)}
                  />
                </label>
                {!isEmail && (
                  <p className="text-xs text-muted">Queues a single safety-gated approval step before sending.</p>
                )}
              </div>
            )}

            {mode === 'create_task' && (
              <div className="space-y-2.5">
                {projects.loading ? (
                  <Loading />
                ) : (
                  <Select
                    label="Project"
                    value={taskProjectId}
                    onChange={setTaskProjectId}
                    options={[
                      { value: '', label: 'Choose a project' },
                      ...candidates.map((p) => ({ value: p.id, label: p.name })),
                      ...(item?.property_id ? [{ value: 'new-maintenance', label: '+ New maintenance project' }] : []),
                    ]}
                  />
                )}
                <TextInput label="Task name" maxLength={200} value={taskName} onChange={setTaskName} />
                <TextInput label="Due date (optional)" type="date" value={taskDueOn} onChange={setTaskDueOn} />
                {isEmail && (
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <input type="checkbox" className="h-4 w-4 accent-brand" checked={markEmailDone} onChange={(e) => setMarkEmailDone(e.target.checked)} />
                    Also mark email as done
                  </label>
                )}
              </div>
            )}

            {mode === 'callback' && (
              <div className="space-y-2.5">
                <TextInput label="Goal" value={cbGoal} onChange={setCbGoal} />
                <label className="block text-[11px] font-medium text-muted">
                  AI call script
                  <textarea
                    rows={4}
                    className="mt-1 w-full rounded-lg border border-line bg-white p-2.5 text-[13px] text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft"
                    value={cbScript}
                    onChange={(e) => setCbScript(e.target.value)}
                  />
                </label>
                <TextInput label="Earliest callback (optional local time)" type="datetime-local" value={cbWhen} onChange={setCbWhen} />
                <Notice tone="warning">Follows calling hours and waits for your approval before placing the call.</Notice>
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export function RunRecipePickerModal({ call = null, email = null, onClose, onStarted }) {
  const isEmail = Boolean(email && !call);
  const recipes = useLoad(() => api.get('/api/recipes',{is_one_shot:false}), 'call-run-recipes');
  const [pickedRecipeId, setPickedRecipeId] = useState(null);
  const [StartRunModalComp, setStartRunModalComp] = useState(null);
  const [loadingModal, setLoadingModal] = useState(false);

  const initialInputs = useMemo(() => {
    const out = {};
    if (isEmail) {
      if (email?.contact_id) {
        out.contact_id = email.contact_id;
        out.contactId = email.contact_id;
      }
      if (email?.from_name) out.name = email.from_name;
      if (email?.from_address) out.email = email.from_address;
      if (email?.property_id) {
        out.property_id = email.property_id;
        out.propertyId = email.property_id;
      }
      if (email?.subject) out.subject = email.subject;
      if (email?.attention_reason || email?.snippet) out.summary = email.attention_reason || email.snippet;
      if (email?.id) {
        out.email_id = email.id;
        out.recordType = 'email';
        out.recordId = email.id;
      }
      return out;
    }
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
  }, [call, email, isEmail]);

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
      title={isEmail ? 'Run recipe from email' : 'Run recipe from call'}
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
  const [aiModalOpen, setAiModalOpen] = useState(false);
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
                <Button size="sm" variant="primary" disabled={!!busyAction} onClick={() => setAiModalOpen(true)}>
                  <SparkleGlyph />
                  AI next step
                </Button>
                <Button size="sm" disabled={!!busyAction} onClick={() => setTaskModalOpen(true)}>
                  Create task
                </Button><EventLink/>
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
                  {busyAction === 'callback' ? 'Calling…' : 'AI callback'}
                </Button>
                {callerNumber && (
                  <a
                    href={`tel:${String(callerNumber).replace(/[^\d+]/g, '')}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-ink transition hover:border-brand hover:text-brand"
                  >
                    Call from device
                  </a>
                )}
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
                        <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="text-brand hover:underline" onClick={onClose}>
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
                    {(call.resolved_initiated_by || call.assistant_name || call.provider) && (
                      <div className="mt-0.5 text-[11px] text-muted">
                        {call.direction === 'inbound' ? 'Answered by' : 'Made by'}{' '}
                        <span className="font-medium text-ink">
                          {call.assistant_name || call.resolved_initiated_by || call.provider}
                        </span>
                        {call.provider && <span className="uppercase"> · {call.provider}</span>}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Tag tone={URGENCY_TONE[urgency] || 'neutral'} className="text-[10px] uppercase tracking-wider">
                    {urgency}
                  </Tag>
                  <Tag tone={CATEGORY_TONE[category] || 'neutral'} className="text-[10px] uppercase tracking-wider">
                    {category}
                  </Tag>
                  {call.resolved_company_id && (
                    <a
                      href={`#/company/${encodeURIComponent(call.resolved_company_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                    >
                      {call.company_name || 'Company'}
                    </a>
                  )}
                  {call.property_id && (
                    <a
                      href={`#/property/${encodeURIComponent(call.property_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                    >
                      {call.property_name || 'Property'}
                    </a>
                  )}
                  {call.resolved_deal_id && (
                    <a
                      href={`#/deal/${encodeURIComponent(call.resolved_deal_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                    >
                      {call.deal_title || 'Deal'}
                    </a>
                  )}
                  {call.run_id && (
                    <a
                      href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`}
                      onClick={onClose}
                      className="inline-flex items-center rounded-full border border-brand/25 bg-brand-soft/60 px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                    >
                      {call.run_recipe_name || 'Recipe run'} →
                    </a>
                  )}
                  <a
                    href={`#/calls/${encodeURIComponent(call.id)}`}
                    onClick={onClose}
                    className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-ink/75 hover:border-brand hover:text-brand"
                  >
                    Open in Calls →
                  </a>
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
                <TranscriptBubbles
                  transcript={transcript}
                  contactName={callerTitle}
                  assistantName={call.assistant_name || 'AI Assistant'}
                  maxHeightClass="max-h-72"
                />
              </div>

              <details className="rounded-xl border border-line bg-white p-3">
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted hover:text-ink">
                  Notes & activity
                </summary>
                <div className="mt-3">
                  <ActivityList type="call" id={call.id} />
                </div>
              </details>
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
      {aiModalOpen && call && (
        <AiNextStepModal
          kind="call"
          item={call}
          onClose={() => setAiModalOpen(false)}
          onCompleted={(msg) => {
            setNotice(msg);
            detail.reload();
            onChanged?.();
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
 * Merged Calls & Emails inbox for Today view (also works as calls-only when `emails` is omitted).
 * Supports AI next-step automation, urgent pinning, transcript modal, task creation,
 * recipe launch, mark done, archive, and mock simulation.
 */
export function CallsInboxPanel({ emails = null, onEmailsChanged = null, onOpenRunModal }) {
  const mergedMode = Array.isArray(emails);
  const [view, setView] = useState(mergedMode ? 'all' : 'inbox');
  const effectiveView = mergedMode ? view : (view === 'archived' ? 'archived' : 'inbox');
  const isArchivedView = effectiveView === 'archived';
  const calls = useLoad(
    () => api.get('/api/calls', { inbox: isArchivedView ? 'archived' : 'new,read' }),
    `calls-inbox-${isArchivedView ? 'archived' : 'active'}`,
  );
  const providers = useLoad(
    () => api.get('/api/settings/providers').catch(() => ({ calls: 'mock' })),
    'calls-providers',
  );
  const [simOpen, setSimOpen] = useState(false);
  const simRef = useRef(null);
  const [activeCall, setActiveCall] = useState(null);
  const [taskTarget, setTaskTarget] = useState(null); // { kind: 'call'|'email', item }
  const [aiTarget, setAiTarget] = useState(null); // { kind: 'call'|'email', item }
  const [runTarget, setRunTarget] = useState(null); // { kind: 'call'|'email', item }
  const [dismissedEmailIds, setDismissedEmailIds] = useState(() => new Set());
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setDismissedEmailIds(new Set());
  }, [emails]);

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

  const openUrgentEmails = useMemo(() => {
    if (!mergedMode) return [];
    return (emails || []).filter(
      (e) =>
        e.needs_attention &&
        !e.resolved &&
        e.status !== 'done' &&
        e.status !== 'ignored' &&
        !dismissedEmailIds.has(e.id),
    );
  }, [mergedMode, emails, dismissedEmailIds]);

  const activeCalls = useMemo(() => {
    const rows = [...(calls.data || [])];
    if (isArchivedView) return rows;
    return rows.sort((a, b) => {
      const au = a.triage?.urgency === 'urgent' ? 0 : 1;
      const bu = b.triage?.urgency === 'urgent' ? 0 : 1;
      if (au !== bu) return au - bu;
      return String(b.started_at || '').localeCompare(String(a.started_at || ''));
    });
  }, [calls.data, isArchivedView]);

  const mergedItems = useMemo(() => {
    if (effectiveView === 'archived' || effectiveView === 'calls' || effectiveView === 'inbox') {
      return activeCalls.map((item) => ({ kind: 'call', item, urgent: item.triage?.urgency === 'urgent', ts: item.started_at || '' }));
    }
    if (effectiveView === 'emails') {
      return [...openUrgentEmails]
        .sort((a, b) => {
          const au = a.attention_level === 'urgent' ? 0 : 1;
          const bu = b.attention_level === 'urgent' ? 0 : 1;
          if (au !== bu) return au - bu;
          return String(b.received_at || '').localeCompare(String(a.received_at || ''));
        })
        .map((item) => ({ kind: 'email', item, urgent: item.attention_level === 'urgent', ts: item.received_at || '' }));
    }
    // 'all': combine active calls + urgent emails
    return [
      ...activeCalls.map((item) => ({ kind: 'call', item, urgent: item.triage?.urgency === 'urgent', ts: item.started_at || '' })),
      ...openUrgentEmails.map((item) => ({ kind: 'email', item, urgent: item.attention_level === 'urgent', ts: item.received_at || '' })),
    ].sort((a, b) => {
      if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
      return String(b.ts).localeCompare(String(a.ts));
    });
  }, [effectiveView, activeCalls, openUrgentEmails]);

  const simulateCall = async (scenario) => {
    setSimOpen(false);
    setBusyKey(`sim:${scenario}`);
    setError(null);
    setFeedback(null);
    try {
      await api.post('/api/dev/mock/inbound-call', { scenario });
      if (isArchivedView || effectiveView === 'emails') setView(mergedMode ? 'all' : 'inbox');
      else calls.reload();
      setFeedback('Simulated inbound call added.');
    } catch (e) {
      setError(e);
    } finally {
      setBusyKey(null);
    }
  };

  const [callback, setCallback] = useState(null);
  const callBack = setCallback;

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

  const markEmailDone = async (e) => {
    setBusyKey(`done:${e.id}`);
    setError(null);
    setFeedback(null);
    try {
      await api.patch(`/api/email/${encodeURIComponent(e.id)}`, {
        status: 'done',
        resolved: true,
        needs_attention: false,
      });
      setDismissedEmailIds((prev) => new Set([...prev, e.id]));
      setFeedback(`Marked email done: ${e.subject || '(no subject)'}`);
      onEmailsChanged?.();
    } catch (err) {
      setError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const newCallCount = !isArchivedView ? activeCalls.filter((c) => c.inbox_state === 'new').length : 0;
  const urgentCount =
    (!isArchivedView ? activeCalls.filter((c) => c.triage?.urgency === 'urgent').length : 0) +
    openUrgentEmails.filter((e) => e.attention_level === 'urgent').length;

  const filterOptions = mergedMode
    ? [
        { value: 'all', label: 'All' },
        { value: 'calls', label: activeCalls.length && !isArchivedView ? `Calls (${activeCalls.length})` : 'Calls' },
        { value: 'emails', label: openUrgentEmails.length ? `Emails (${openUrgentEmails.length})` : 'Emails' },
        { value: 'archived', label: 'Archived' },
      ]
    : [
        { value: 'inbox', label: 'Inbox' },
        { value: 'archived', label: 'Archived' },
      ];

  return (
    <>
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{mergedMode ? 'Calls & Emails' : 'Calls'}</span>
            {urgentCount > 0 && (
              <Tag tone="solidDanger" className="tabular-nums">
                {urgentCount} urgent
              </Tag>
            )}
            {newCallCount > 0 && (
              <span className="rounded-full bg-brand-bright px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums text-ink">
                {newCallCount} new
              </span>
            )}
          </span>
        }
        subtitle={
          mergedMode
            ? 'Calls, urgent emails to answer and AI next-step automation'
            : 'Call transcripts, triage and AI next-step automation'
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented
              size="sm"
              label={mergedMode ? 'Calls and emails filter' : 'Calls view'}
              value={effectiveView}
              onChange={setView}
              options={filterOptions}
            />
            {mergedMode && (
              <a href="#/email" className="px-1 text-xs font-medium text-brand hover:underline">
                All email →
              </a>
            )}
            {isMock && effectiveView !== 'emails' && (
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

          {calls.loading && !calls.data && effectiveView !== 'emails' ? (
            <Loading />
          ) : mergedItems.length === 0 ? (
            <p className="py-1.5 text-[13px] text-muted">
              {isArchivedView
                ? 'No archived calls.'
                : effectiveView === 'emails'
                  ? 'No urgent emails needing a reply right now.'
                  : mergedMode
                    ? 'All caught up — no calls or urgent emails needing action.'
                    : 'No calls in the inbox. New inbound and outbound call summaries appear here.'}
            </p>
          ) : (
            <div className="space-y-1.5">
              {mergedItems.map((entry) => {
                if (entry.kind === 'email') {
                  const e = entry.item;
                  const isUrgent = e.attention_level === 'urgent';
                  const sender = e.from_name || e.from_address || 'Unknown sender';
                  const preview = e.attention_reason || e.snippet || '';
                  return (
                    <article
                      key={`em-${e.id}`}
                      className={cx(
                        'rounded-xl border p-2.5 shadow-card transition hover:shadow-card-hover',
                        isUrgent ? 'border-rose-300 bg-rose-50/60' : 'border-amber-200 bg-amber-50/40',
                      )}
                    >
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <EmailIcon urgent={isUrgent} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              {e.status === 'new' && (
                                <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-brand" title="Unread" />
                              )}
                              <a
                                href={`#/email/${encodeURIComponent(e.id)}`}
                                className="truncate text-[13px] font-semibold text-ink hover:text-brand hover:underline"
                              >
                                {e.subject || '(no subject)'}
                              </a>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
                              <span className="font-medium text-ink/80">{sender}</span>
                              <span>· {formatCallShortTime(e.received_at)}</span>
                              {e.files > 0 && <span>· {e.files} file{e.files === 1 ? '' : 's'}</span>}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <Tag
                            tone={isUrgent ? 'solidDanger' : 'warning'}
                            className="text-[10px] uppercase tracking-wider"
                          >
                            {isUrgent ? 'Urgent' : 'Needs reply'}
                          </Tag>
                          <Tag tone="info" className="text-[10px] uppercase tracking-wider">
                            {e.domain_type && e.domain_type !== 'other' ? e.domain_type : 'Email'}
                          </Tag>
                          {e.draft_status && (
                            <Tag tone="accent" className="text-[10px] uppercase tracking-wider">
                              Draft
                            </Tag>
                          )}
                          {e.property_id && (
                            <a
                              href={`#/property/${encodeURIComponent(e.property_id)}`}
                              className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                            >
                              {e.property_name || 'Property'}
                            </a>
                          )}
                        </div>
                      </div>

                      {preview && (
                        <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-ink/90 sm:line-clamp-1" title={preview}>
                          {preview}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="primary" onClick={() => navigate(`/email/${encodeURIComponent(e.id)}`)}>
                          Open
                        </Button>
                        <Button size="sm" variant="primary" disabled={!!busyKey} onClick={() => setAiTarget({ kind: 'email', item: e })}>
                          <SparkleGlyph />
                          AI next step
                        </Button>
                        <Button size="sm" disabled={!!busyKey} onClick={() => setTaskTarget({ kind: 'email', item: e })}>
                          Task
                        </Button>
                        <Button size="sm" disabled={!!busyKey} onClick={() => setRunTarget({ kind: 'email', item: e })}>
                          Run recipe
                        </Button>
                        <Button size="sm" variant="ghost" disabled={!!busyKey} onClick={() => markEmailDone(e)}>
                          {busyKey === `done:${e.id}` ? 'Saving…' : 'Mark done'}
                        </Button>
                      </div>
                    </article>
                  );
                }

                const c = entry.item;
                const urgency = c.triage?.urgency || 'normal';
                const category = c.triage?.category || 'other';
                const isUrgent = urgency === 'urgent';
                const isNew = c.inbox_state === 'new';
                const phoneNumber = c.direction === 'outbound' ? c.to_number : c.from_number;
                const displayName = c.contact_name || phoneNumber || 'Unknown caller';

                return (
                  <article
                    key={`call-${c.id}`}
                    className={cx(
                      'rounded-xl border p-2.5 shadow-card transition hover:shadow-card-hover',
                      isUrgent
                        ? 'border-rose-300 bg-rose-50/60'
                        : isNew
                          ? 'border-brand/35 bg-brand-soft/20'
                          : 'border-line bg-white',
                    )}
                  >
                    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <DirectionIcon direction={c.direction} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            {isNew && (
                              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-brand" title="Unread" />
                            )}
                            {c.contact_id ? (
                              <a
                                href={`#/contact/${encodeURIComponent(c.contact_id)}`}
                                className="truncate text-[13px] font-semibold text-brand hover:underline"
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
                        {c.property_id && (
                          <a
                            href={`#/property/${encodeURIComponent(c.property_id)}`}
                            className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
                          >
                            {c.property_name || 'Property'}
                          </a>
                        )}
                        {c.run_id && (
                          <a
                            href={`#/recipes/runs/${encodeURIComponent(c.run_id)}`}
                            className="inline-flex items-center rounded-full border border-brand/25 bg-brand-soft/60 px-2 py-0.5 text-[11px] font-medium text-brand hover:underline"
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

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Button size="sm" variant="primary" onClick={() => setActiveCall(c)}>
                        Transcript
                      </Button>
                      <Button size="sm" variant="primary" disabled={!!busyKey} onClick={() => setAiTarget({ kind: 'call', item: c })}>
                        <SparkleGlyph />
                        AI next step
                      </Button>
                      <Button size="sm" disabled={!!busyKey} onClick={() => setTaskTarget({ kind: 'call', item: c })}>
                        Task
                      </Button>
                      <Button
                        size="sm"
                        disabled={!!busyKey}
                        onClick={() => {
                          if (typeof onOpenRunModal === 'function') onOpenRunModal({ call: c });
                          else setRunTarget({ kind: 'call', item: c });
                        }}
                      >
                        Run recipe
                      </Button>
                      <Button size="sm" disabled={!!busyKey} onClick={() => callBack(c)}>
                        {busyKey === `callback:${c.id}` ? 'Calling…' : 'Call back'}
                      </Button>
                      {!isArchivedView && c.inbox_state !== 'archived' && (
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

      {aiTarget && (
        <AiNextStepModal
          kind={aiTarget.kind}
          item={aiTarget.item}
          onClose={() => setAiTarget(null)}
          onCompleted={(msg) => {
            setFeedback(msg);
            if (aiTarget.kind === 'call') calls.reload();
            else onEmailsChanged?.();
          }}
        />
      )}

      {callback && <CallbackBuilder call={callback} close={() => setCallback(null)} />}

      {taskTarget && (
        <CreateTaskModal
          call={taskTarget.kind === 'call' ? taskTarget.item : null}
          email={taskTarget.kind === 'email' ? taskTarget.item : null}
          onClose={() => setTaskTarget(null)}
          onCreated={() => {
            setFeedback(`Task created from ${taskTarget.kind}.`);
            if (taskTarget.kind === 'call') calls.reload();
            else onEmailsChanged?.();
          }}
        />
      )}

      {runTarget && (
        <RunRecipePickerModal
          call={runTarget.kind === 'call' ? runTarget.item : null}
          email={runTarget.kind === 'email' ? runTarget.item : null}
          onClose={() => setRunTarget(null)}
          onStarted={() => {
            setFeedback('Recipe run started.');
            if (runTarget.kind === 'call') calls.reload();
            else onEmailsChanged?.();
          }}
        />
      )}
    </>
  );
}


export function CallbackBuilder({call,close}) {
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
