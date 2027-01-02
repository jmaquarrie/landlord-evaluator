import {newSms} from '../components/DirectCall.jsx';
import { useSession } from '../session.jsx';
import CallRecording from './CallRecording.jsx';
import { DecisionClock, DecisionDetails, DecisionRun, DecisionSnooze, decisionDate } from './DecisionDetails.jsx';
import DecisionModal, { decisionOutcome } from './DecisionModal.jsx';
import LinkedText from './LinkedText.jsx';
import EventLink from './EventLink.jsx';
import { CALL_READ_NOTE, useCallDetails } from '../useCallDetails.js';
import { ActivityButton, ActivityList } from '../components/Activity.jsx';
import TranscriptBubbles from '../components/TranscriptBubbles.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Glyph, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx, TextButton, Heading, Caret, DataTable, TextBox } from '../../components/ui.jsx';
import { decisionHref, decisionVerb } from '../../lib/decisions.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import ObjectActions from './ObjectActions.jsx';
import { isWaiting } from './AsksFirst.jsx';
import FormModal, { Fields } from './FormModal.jsx';

import { formatLondonDateTime } from '../format.js';
export { formatLondonDateTime };

const TZ = 'Europe/London';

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

export function DirectionIcon({ direction }) {
  const inbound = direction !== 'outbound';
  return (
    <span
      title={inbound ? 'Inbound call' : 'Outbound call'}
      role="img"
      aria-label={inbound ? 'Inbound call' : 'Outbound call'}
      className={cx(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        inbound ? 'bg-brand-soft text-brand' : 'bg-paper text-ink',
      )}
    >
      <Glyph name={inbound ? 'phoneIn' : 'phoneOut'} className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * High-visibility strip at the very top of Today for pending approvals.
 * Renders null when there are no pending approvals.
 */
import { BankLineModal } from './BankLine.jsx';
export function PendingApprovalsStrip({ onChanged, cards, recordPath, focus = false, bank = [], refreshBank }) {
  const [bankId,setBankId]=useState(null);
  const [selected, setSelected] = useState();
  const [showAll, setShowAll] = useState(false);
  const { isAdmin } = useSession();
  const list = useLoad(() => api.get('/api/approvals', {
    status:'pending', limit:500, record_id:recordPath?.split('/').at(-1), view:recordPath ? undefined : 'today',
  }), 'pending-approvals-strip'+(recordPath || ''));
  const [acting, setActing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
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
  if (focus) items.sort((a, b) => (Date.parse(a.expires_at) || Infinity) - (Date.parse(b.expires_at) || Infinity));
  const visible = focus && !showAll ? items.slice(0, 3) : items;
  const active = selected === null ? null : visible.find(a => a.id === selected) || visible[0];
  if (!list.error && pending.length === 0 && !bank.length && !bankId) return said ? <div className="mb-3">{said}</div> : null;
  if (list.loading && !list.data) return null;

  const decided = (res) => {
    setSaid(decisionOutcome(res));
    skipSelfEventRef.current = true;
    window.dispatchEvent(new Event('nectar:approvals'));
    reload();
    onChanged?.();
  };
  const reject = async (approval) => {
    setBusyId(approval.id);
    setError(null);
    setSaid(null);
    try {
      decided(await api.post(`/api/approvals/${approval.id}/decide`, { decision: 'reject' }));
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  };
  const actionWindow = acting && <DecisionModal key={acting} id={acting} onClose={() => { setActing(null); reload(); }} onDone={decided} />;

  if (list.error && pending.length === 0) {
    return <ErrorNotice error={list.error} onRetry={reload} />;
  }

  return (
    <section
      aria-label="Pending approvals" data-folded={cards?.hidden.includes('approvals')}
      className={focus ? 'mb-3 border-b border-line pb-3' : 'mb-3 rounded-xl border border-line bg-surface p-2.5 shadow-card sm:p-3'}
    >
      {focus ? <div className="mb-3 flex flex-wrap items-center gap-2">
        <Heading as="h2">Needs your decision</Heading>
        <Tag tone="neutral">{items.length+bank.length}</Tag>
        <span className="text-xs text-muted">Across portfolio</span>
        {items.length > 3 && <TextButton className="ml-auto" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : 'View all'}</TextButton>}
      </div> : <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500 ring-2 ring-amber-200" aria-hidden="true" />
          <button type="button" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink" aria-expanded={!cards?.hidden.includes('approvals')} onClick={()=>cards?.toggle('approvals')}>
            <Caret open={!cards?.hidden.includes('approvals')} /> Needs your decision
          </button>
          <Tag tone="warning" className="tabular-nums">{items.length+bank.length}</Tag>
          {!!sleeping.length && <span className="text-xs text-muted">{sleeping.length} snoozed</span>}
        </div>
        {isAdmin && <div className="flex flex-wrap items-center gap-3 text-xs">
          <a href="#/history?approvals=1" className="font-medium text-ink hover:underline">
            Approval history
          </a>
        </div>}
      </div>}

      {!!bank.length && <div className="mb-2 divide-y divide-line rounded-lg border border-line bg-surface px-3 text-sm">
        {bank.slice(0,3).map(line=><button type="button" className="flex w-full items-center gap-2 py-3 text-left" key={line.id} onClick={()=>setBankId(line.id)}>
          <span className="min-w-0 flex-1 truncate">{line.dated_on} · {line.description || 'Bank transaction'}</span>
          <span className="shrink-0 text-brand">Explain {Number(line.amount).toLocaleString('en-GB',{style:'currency',currency:'GBP'})}</span>
        </button>)}
        <a className="block py-2 text-brand" href="#/finance/transactions?review=1">Review all unexplained transactions</a>
      </div>}
      {bankId && <BankLineModal id={bankId} onClose={()=>setBankId(null)} onSaved={()=>{setBankId(null); refreshBank?.(); reload();}}/>}
      {actionWindow}
      {said && <div className="mb-2">{said}</div>}
      {snooze && pending.some(a => a.id === snooze.id) &&
        <DecisionSnooze item={snooze} busy={!!busyId} error={error} save={changeSnooze}
          close={() => { setSnooze(null); setError(null); }} />}
      {!snooze && error && (
        <div className="mb-2">
          <ErrorNotice error={error} />
        </div>
      )}

      <div className="space-y-1.5">
        {visible.map((a) => {
          const question = typeof a.payload?.question === 'string' && a.payload.question !== a.title ? a.payload.question : null;
          const isBusy = busyId === a.id;
          const href = recordPath ? null : decisionHref(a);
          if (focus) {
            const open = active?.id === a.id;
            return <div key={a.id} className={cx('rounded-lg border-l-4 px-2.5 py-1', open ? 'border-brand bg-brand-soft/60 pb-3' : 'border-transparent hover:bg-paper')}>
              <div className="flex items-center gap-2">
                <button type="button" className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold" aria-expanded={open} onClick={() => setSelected(open ? null : a.id)}>
                  <Glyph name={a.kind === 'email' ? 'mail' : a.payload?.action === 'add_lines' ? 'file' : 'flag'} className={cx('shrink-0', open ? 'text-brand' : 'text-muted')} />
                  <span className="min-w-0 flex-1 break-words">{a.title}</span>
                  <Caret open={open} />
                </button>
                <DecisionClock item={a} disabled={!!busyId} onClick={() => { setError(null); setSnooze(a); }} />
              </div>
              {open && <div className="sm:pl-6">
                {question && <p className="break-words text-sm">{question}</p>}
                <DecisionRun run={a.run} />
                <DecisionDetails item={a} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="solid" disabled={!!busyId} onClick={() => { setError(null); setSaid(null); setActing(a.id); }}>{decisionVerb(a)}</Button>
                  {href && <Button href={href}>Open record</Button>}
                  <TextButton disabled={!!busyId} onClick={() => reject(a)}>{isBusy ? 'Saving…' : 'Reject'}</TextButton>
                </div>
              </div>}
            </div>;
          }

          return (
            <div
              key={a.id}
              onClick={(e) => {
                // The whole card opens the record, except its own controls and any text being selected.
                if (href && !e.target.closest('a,button,label,input,details') && !window.getSelection()?.toString()) window.location.hash = href;
              }}
              className={cx('rounded-lg border border-amber-200/90 bg-surface px-2.5 py-2 shadow-card', href && 'cursor-pointer hover:border-brand/50')}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 break-words">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {href
                      ? <a href={href} className="text-sm font-semibold leading-snug text-ink hover:text-brand hover:underline">{a.title}</a>
                      : <span className="text-sm font-semibold leading-snug text-ink">{a.title}</span>}
                    {a.kind && <Tag tone="warning">{a.kind}</Tag>}
                  </div>
                  {question && <p className="mt-0.5 text-sm font-medium leading-snug text-ink/90">{question}</p>}
                  {recordPath && a.payload?.action === 'add_lines' && Array.isArray(a.payload.lines) &&
                    <div className="my-2 rounded-lg bg-paper p-3 text-xs">
                      <strong>Extracted from email · awaiting approval</strong>
                      {a.payload.lines.map((line,i)=><div key={i} className="mt-2 flex justify-between gap-2 border-t border-line pt-2">
                        <div>{line.date} · {line.category}<br/>{line.description}</div>
                        <strong>{Number(line.amount).toLocaleString('en-GB',{style:'currency',currency:'GBP'})}</strong>
                      </div>)}
                    </div>}
                  {['place_call', 'direct_call'].includes(a.payload?.action) && <p className="mt-1 whitespace-pre-wrap text-sm">{a.payload.brief}</p>}
                  <DecisionRun run={a.run} />
                  <DecisionDetails item={a}/>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {!recordPath && <DecisionClock item={a} disabled={!!busyId} onClick={() => { setError(null); setSnooze(a); }} />}
                  <Button disabled={!!busyId} onClick={() => reject(a)}>{isBusy ? 'Saving…' : 'Reject'}</Button>
                  <Button variant="primary" disabled={!!busyId} onClick={() => { setError(null); setSaid(null); setActing(a.id); }}>{decisionVerb(a)}</Button>
                </div>
              </div>

            </div>
          );
        })}
      </div>
      {!!sleeping.length && (
        <details className="mt-2 text-xs">
          <summary className="w-fit py-1">Snoozed until {decisionDate(sleeping[0].snoozed_until)} · UK time</summary>
          {sleeping.map(a => (
            <div key={a.id} className="panel-inset mt-1 flex flex-wrap items-center gap-2 p-2">
              <div className="min-w-0 flex-1 basis-40 break-words">
                <strong>{a.title}</strong>
                <p className="text-muted">{decisionDate(a.snoozed_until)}</p>
              </div>
              <DecisionClock item={a} disabled={!!busyId} onClick={() => { setError(null); setSnooze(a); }} />
              <Button disabled={!!busyId} onClick={() => changeSnooze(a,null)}>Show now</Button>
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
      <Glyph name="mail" className="h-3.5 w-3.5" />
    </span>
  );
}

export function SparkleGlyph() {
  return <Glyph name="ai" className="h-3.5 w-3.5 shrink-0" />;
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

/** `about`: the one follow-up of the call this task is for, when it was opened from it. */
export function CreateTaskModal({ call = null, email = null, about = null, onClose, onCreated }) {
  const isEmail = Boolean(email && !call);
  const item = call || email;
  const projects = useLoad(() => api.get('/api/projects', { limit: 100 }), `task-projects-${isEmail ? 'email' : 'call'}`);
  const [projectId, setProjectId] = useState('');
  const defaultName = useMemo(() => {
    if (isEmail) {
      const subject = email?.subject || '(no subject)';
      return email?.property_name ? `${subject} · ${email.property_name}`.slice(0, 200) : subject.slice(0, 200);
    }
    if (about) return about.slice(0, 200);
    const firstAction = Array.isArray(call?.action_items) && call.action_items[0];
    if (typeof firstAction === 'string' && firstAction.trim()) return firstAction.trim().slice(0, 200);
    if (firstAction && typeof firstAction === 'object') {
      const text = firstAction.title || firstAction.text || firstAction.name;
      if (text) return String(text).slice(0, 200);
    }
    const who = call?.contact_name || call?.from_number || 'caller';
    return call?.summary ? `${who}: ${call.summary}`.slice(0, 200) : `Follow up call with ${who}`;
  }, [call, email, isEmail, about]);
  const [name, setName] = useState(defaultName);
  const [dueOn, setDueOn] = useState('');
  const [markDone, setMarkDone] = useState(isEmail);
  // What you have typed stays; only what is untouched is filled in.
  const read = useCallDetails(isEmail ? null : call?.id, about, ({ task }) => {
    setName((n) => (n === defaultName ? task.name || n : n));
    setDueOn((d) => d || task.due_on || '');
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const candidates = (projects.data || []).filter((p) => !item?.property_id || p.property_id === item.property_id);
  const onlyProject = item?.property_id && candidates.length === 1 ? candidates[0].id : '';
  useEffect(() => { setProjectId(onlyProject); }, [onlyProject]);

  const submit = async () => {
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

  const noProjects = !projects.loading && !item?.property_id && !candidates.length;
  return (
    <FormModal title={isEmail ? 'Create task from email' : 'Create task from call'} onClose={onClose} save={submit} busy={busy} error={error || projects.error}
      needs={[!name.trim() && 'a name', !projectId && 'a project']}>
      {read && <p role="status" className="text-xs text-muted">{CALL_READ_NOTE[read]}</p>}
      <TextInput label="Task name" maxLength={200} value={name} onChange={setName} autoFocus />
      {noProjects ? <Notice tone="warning">There are no projects yet. Make one under Projects & tasks first.</Notice> : (
        <Fields>
          <Select label="Project" value={projectId} onChange={setProjectId}
            options={[
              { value: '', label: projects.loading ? 'Loading…' : 'Choose…' },
              ...candidates.map((p) => ({ value: p.id, label: p.name })),
              ...(item?.property_id ? [{ value: 'new-maintenance', label: 'New maintenance project' }] : []),
            ]} />
          <TextInput label="Due date" type="date" value={dueOn} onChange={setDueOn} />
        </Fields>
      )}
      {isEmail && <Toggle label="Mark the email as done too" checked={markDone} onChange={setMarkDone} />}
    </FormModal>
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
      onCompleted?.(`Automation queued for your approval on Today: “${recipe.name}”.`);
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
        const res = await api.post(`/api/email/drafts/${encodeURIComponent(draft.id)}/send`, {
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
        onCompleted?.(isWaiting(res) ? `The reply to ${emailTo.trim()} goes when you approve it on Today.` : `Reply on its way to ${emailTo.trim()}.`);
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
        onCompleted?.(`Callback queued for approval on Today: ${data?.title || phone}.`);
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

  const go = {
    one_shot_recipe: { label: 'Ask for approval', doing: 'Adding…', run: () => createOneShot({ startAndApprove: true }) },
    email_reply: { label: isEmail ? 'Send' : 'Ask for approval', doing: isEmail ? 'Sending…' : 'Adding…', run: () => handleSaveEmailDraft({ send: true }) },
    create_task: { label: 'Create task', doing: 'Creating…', run: handleCreateTask, needs: [!taskName.trim() && 'a name', !taskProjectId && 'a project'] },
    callback: { label: 'Ask for approval', doing: 'Adding…', run: handleCallback, needs: !cbGoal.trim() && 'a goal' },
  }[mode];
  const ready = !loading && data;

  return (
    <FormModal wide enter={false} title="AI next step" onClose={onClose} cancelLabel="Close" error={error}
      save={go.run} saveLabel={go.label} busyLabel={busy === 'builder' ? 'Opening…' : busy === 'draft' ? 'Saving…' : go.doing} busy={!!busy} canWrite={!!ready} needs={go.needs}
      more={ready && <>
        {mode === 'one_shot_recipe' && <Button disabled={!!busy} onClick={() => createOneShot({ startAndApprove: false })}>Open in recipe builder</Button>}
        {mode === 'email_reply' && isEmail && <Button disabled={!!busy} onClick={() => handleSaveEmailDraft({ send: false })}>Save draft</Button>}
      </>}>
        {/* Source context strip */}
        <div className="rounded-lg border border-line bg-paper/60 px-3 py-2 text-xs">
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
            label="What do you want to happen next?"
            placeholder="Ask for two dates and chase in 2 days"
            value={instruction}
            onChange={setInstruction}
          />
          <Button disabled={loading || !!busy} onClick={() => fetchPlan(instruction)}>
            {loading ? 'Thinking…' : 'Suggest again'}
          </Button>
        </div>

        {loading && !data ? (
          <Loading />
        ) : data ? (
          <>
            {/* Rationale banner */}
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-brand/25 bg-brand-soft/40 px-3 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag tone={data.aiPowered ? 'accent' : 'neutral'}>
                    <SparkleGlyph />
                    {data.aiPowered ? 'AI recommended' : 'Smart suggestion'}
                  </Tag>
                  <span className="text-ink">{data.plan?.rationale}</span>
                </div>
                {!data.aiPowered && (
                  <p className="mt-1 text-xs leading-snug text-muted">
                    Choose an agent in{' '}
                    <a href="#/settings/ai" onClick={onClose} className="font-medium text-ink hover:underline">
                      Settings › AI and Hermes
                    </a>{' '}
                    for richer personalised drafts.
                  </p>
                )}
              </div>
            </div>

            <Segmented label="What to do" value={mode} onChange={setMode} options={modeOptions} />

            {mode === 'one_shot_recipe' && (
              <div className="space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <TextInput label="One-shot recipe name" value={recipeName} onChange={setRecipeName} />
                  <TextInput label="Description" value={recipeDesc} onChange={setRecipeDesc} />
                </div>
                <div className="space-y-2">
                  {recipeActions.map((a, idx) => (
                    <div key={idx} className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Tag tone={a.type === 'email.send' ? 'info' : a.type === 'call.place' ? 'warning' : 'neutral'}>
                          Step {idx + 1} · {a.type === 'email.send' ? 'Email' : a.type === 'call.place' ? 'AI call' : 'Wait'}
                        </Tag>
                        {recipeActions.length > 1 && (
                          <TextButton tone="danger"
                            onClick={() => setRecipeActions((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            Remove
                          </TextButton>
                        )}
                      </div>
                      {a.type === 'email.send' && (
                        <>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <TextInput label="To" type="email" value={a.to || ''} onChange={(v) => updateRecipeAction(idx, { to: v })} />
                            <TextInput label="Subject" value={a.subject || ''} onChange={(v) => updateRecipeAction(idx, { subject: v })} />
                          </div>
                          <TextBox
                            rows={3}
                            className="w-full"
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
                          <TextBox
                            rows={2}
                            className="w-full"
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
                <label className="block text-xs font-medium text-muted">
                  Message
                  <TextBox
                    rows={6}
                    className="mt-1 w-full"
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
                <TextInput label="Due date" type="date" value={taskDueOn} onChange={setTaskDueOn} />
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
                <label className="block text-xs font-medium text-muted">
                  AI call script
                  <TextBox
                    rows={4}
                    className="mt-1 w-full"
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
    </FormModal>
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
      const mod = await import('./StartRunModal.jsx').catch(() => null);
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
      title="Run a recipe"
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
            <Button onClick={() => { onClose(); navigate('/recipes'); }}>
              Open recipes
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-ink">{r.name}</span>
                    {r.enabled === false && <Tag>Paused</Tag>}
                  </div>
                  {r.description && <p className="mt-0.5 truncate text-xs text-muted">{r.description}</p>}
                </div>
                <Button aria-label={`Run ${r.name}`} onClick={() => pickRecipe(r)}>
                  Run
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
  const { can, isAdmin } = useSession();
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
            <>
              <div className="mr-auto">
                <ObjectActions>
                  {can('work') && <Button disabled={!!busyAction} onClick={() => setTaskModalOpen(true)}>Add task</Button>}
                  <EventLink callId={call.id} />
                  {can('recipes') && <Button disabled={!!busyAction} onClick={() => (typeof onOpenRunModal === 'function' ? onOpenRunModal({ call }) : setRunModalOpen(true))}>Run recipe</Button>}
                  {can('recipes') && <Button disabled={!!busyAction} onClick={handleCallback}>AI callback</Button>}
                  {callerNumber&&can('calls')&&<Button onClick={()=>newSms(call.contact_id,callerNumber)}>New SMS</Button>}
            {callerNumber && <Button href={`tel:${String(callerNumber).replace(/[^\d+]/g, '')}`}>Call from device</Button>}
                  {call.inbox_state !== 'archived' && <Button disabled={!!busyAction} onClick={handleArchive}>Archive</Button>}
                </ObjectActions>
              </div>
              <Button onClick={onClose}>Close</Button>
              {can('recipes') && <Button variant="primary" disabled={!!busyAction} onClick={() => setAiModalOpen(true)}><SparkleGlyph />AI next step</Button>}
            </>
          ) : (
            <Button onClick={onClose}>Close</Button>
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
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-ink">
                      {call.contact_id ? (
                        <a href={`#/contact/${encodeURIComponent(call.contact_id)}`} className="text-ink hover:underline" onClick={onClose}>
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
                      <span className="inline-flex items-center rounded-md bg-surface px-1.5 py-0.5 text-2xs font-semibold leading-none tabular-nums text-ink/75 ring-1 ring-inset ring-line">
                        {formatDuration(call.duration_sec)}
                      </span>
                      {call.status && call.status !== 'completed' && <span>· {call.status.replace('_', ' ')}</span>}
                    </div>
                    {(call.resolved_initiated_by || call.assistant_name || call.provider) && (
                      <div className="mt-0.5 text-xs leading-snug text-muted">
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
                  <Tag tone={URGENCY_TONE[urgency] || 'neutral'}>
                    {urgency}
                  </Tag>
                  <Tag tone={CATEGORY_TONE[category] || 'neutral'}>
                    {category}
                  </Tag>
                  {call.resolved_company_id && (
                    <a
                      href={`#/company/${encodeURIComponent(call.resolved_company_id)}`}
                      onClick={onClose}
                      className="chip border border-line bg-surface text-ink hover:underline"
                    >
                      {call.company_name || 'Company'}
                    </a>
                  )}
                  {call.property_id && (
                    <a
                      href={`#/property/${encodeURIComponent(call.property_id)}`}
                      onClick={onClose}
                      className="chip border border-line bg-surface text-ink hover:underline"
                    >
                      {call.property_name || 'Property'}
                    </a>
                  )}
                  {call.resolved_deal_id && (
                    <a
                      href={`#/deal/${encodeURIComponent(call.resolved_deal_id)}`}
                      onClick={onClose}
                      className="chip border border-line bg-surface text-ink hover:underline"
                    >
                      {call.deal_title || 'Deal'}
                    </a>
                  )}
                  {call.run_id && (
                    <a
                      href={`#/recipes/runs/${encodeURIComponent(call.run_id)}`}
                      onClick={onClose}
                      className="chip border border-brand/25 bg-brand-soft/60 text-ink hover:underline"
                    >
                      {call.run_recipe_name || 'Recipe run'}
                    </a>
                  )}
                  <a
                    href={`#/calls/${encodeURIComponent(call.id)}`}
                    onClick={onClose}
                    className="chip border border-line bg-surface text-ink/75 hover:border-brand hover:text-brand"
                  >
                    Open in calls
                  </a>
                </div>
              </div>

              <CallRecording key={call.id} call={call} />

              {call.summary && (
                <div>
                  <Heading size="label">AI summary</Heading>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink"><LinkedText>{call.summary}</LinkedText></p>
                </div>
              )}

              {reasons.length > 0 && (
                <div>
                  <Heading size="label">Triage reasons</Heading>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-ink/80">
                    {reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {actionItems.length > 0 && (
                <div>
                  <Heading size="label">Action items</Heading>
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
                  <Heading size="label" className="mb-1.5">Extracted details</Heading>
                  <div className="overflow-hidden rounded-md border border-line">
                    <DataTable>
                      <tbody>
                        {extractedEntries.map(([k, v]) => (
                          <tr key={k}>
                            <th scope="row" className="w-1/3 bg-paper/50 text-left text-xs font-medium text-muted">
                              {k.replace(/_/g, ' ')}
                            </th>
                            <td className="text-ink">
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </DataTable>
                  </div>
                </div>
              )}

              <div>
                <Heading size="label" className="mb-1.5">Transcript</Heading>
                <TranscriptBubbles
                  transcript={transcript}
                  contactName={callerTitle}
                  assistantName={call.assistant_name || 'AI Assistant'}
                  maxHeightClass="max-h-72"
                />
              </div>

              {isAdmin && <details className="panel-inset p-3">
                <summary className="text-xs">
                  Notes & activity
                </summary>
                <div className="mt-3">
                  <ActivityList type="call" id={call.id} />
                </div>
              </details>}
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
  const blocked = !phone ? 'There is no phone number for them.' : call.contact_do_not_call ? 'They are marked do not call.' : null;
  return (
    <FormModal title={'Plan a call to '+name} onClose={close} save={build} saveLabel="Write the script" busyLabel="Writing…" busy={busy} enter={false} error={error}
      disabled={!!blocked} needs={!goal.trim() && 'what to ask'}>
      {blocked && <Notice tone="danger">{blocked}</Notice>}
      {call.summary && <p className="text-sm"><LinkedText>{call.summary}</LinkedText></p>}
      <TextArea label="What should the assistant ask?" rows={4} value={goal} onChange={setGoal} placeholder="Ask whether Tuesday at 10 is still available and report back" />
      <TextInput label="Not before" info="Leave blank for your next calling hours. You check the script and approve the call before it is made, and it can’t agree to a booking." type="datetime-local" value={when} onChange={setWhen} />
      <ActivityButton type="call" id={call.id} label="Earlier calls and activity"/>
    </FormModal>
  );
}
