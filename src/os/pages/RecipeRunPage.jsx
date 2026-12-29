// One run of a recipe: what it is doing now, anything that went wrong and how to fix it, then each step in order.
// Settings, codes and the full log wait behind "Technical details".
import { useEffect, useState } from 'react';
import { ActivityButton } from '../components/Activity.jsx';
import DecisionModal from '../components/DecisionModal.jsx';
import DuplicateRecipe from '../components/DuplicateRecipe.jsx';
import LinkedText from '../components/LinkedText.jsx';
import TranscriptBubbles from '../components/TranscriptBubbles.jsx';
import { renameRecipe } from '../components/recipe/naming.js';
import { stepMeta, stepTheme } from '../components/recipe/stepCatalogue.jsx';
import { BackLink, Button, Card, Heading, IconButton, Notice, Tag, TextArea, TextButton, TextInput, cx } from '../../components/ui.jsx';
import { stored } from '../../lib/format.js';
import { plainName } from '../../lib/recipeDetails.js';
import { explainProblem, isFinished, isHeld, isRetrying, londonTime, runHeadline, runState, stepState, stepWords, stepsToCome } from '../../lib/runWords.js';
import { canonicalType } from '../../lib/recipeTypes.js';
import { callLength } from '../../lib/stepSummary.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, Table } from '../components.jsx';
import { OverrideWarning, askAgain, sendsMessages } from '../components/recipe/SendOverride.jsx';

const Json = ({ value }) => <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto rounded-lg bg-paper p-2 font-mono text-2xs">{JSON.stringify(value, null, 2)}</pre>;
const State = ({ is }) => <Tag tone={is.tone}>{is.label}</Tag>;

/** What a call or a step found out, as a short list rather than code. */
function Facts({ value }) {
  const rows = Object.entries(value || {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) && v !== '');
  if (!rows.length) return null;
  return (
    <dl className="space-y-0.5">
      {rows.map(([key, v]) => (
        <div key={key} className="flex flex-wrap gap-x-1.5">
          <dt className="text-muted">{stored(key.replace(/GBP$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())}:</dt>
          <dd className="min-w-0 break-words text-ink">{v === true ? 'Yes' : v === false ? 'No' : /GBP$/.test(key) ? `£${v}` : /^\d{4}-\d\d-\d\dT/.test(v) ? londonTime(v) : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function BookingReview({ ev, runId, act, busy }) {
  const local = (value) => {
    if (!value) return '';
    const d = new Date(value);
    return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const [start, setStart] = useState(local(ev.start_at));
  const [end, setEnd] = useState(local(ev.end_at));
  return (
    <details className="w-full">
      <summary>{ev.sync_approved_at ? 'In your calendar · Change the time' : 'Check the time and add it to your calendar'}</summary>
      <p className="my-2 text-xs">Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Bookings reach your own calendar once it is connected in <a className="underline" href="#/settings/calendar">Calendar settings</a>.</p>
      <div className="flex flex-wrap items-end gap-2">
        <TextInput type="datetime-local" label="Start" value={start} onChange={setStart} />
        <TextInput type="datetime-local" label="End" value={end} onChange={setEnd} />
        <Button disabled={busy || !(Date.parse(end) > Date.parse(start))}
          onClick={() => act(() => api.post(`/api/runs/${runId}/bookings/${ev.id}`, { start: new Date(start).toISOString(), end: new Date(end).toISOString() }))}>Add to calendar</Button>
      </div>
    </details>
  );
}

function EmailCard({ email, dryRun, canReply, busy, onReply }) {
  const [reply, setReply] = useState(null);
  const incoming = email.direction === 'in';
  const other = incoming ? email.from_address : (email.to_addresses || []).join(', ');
  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-paper/55 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-muted">{incoming ? 'Reply from' : dryRun ? 'The email that would go to' : 'Email to'} {other}</div>
          <div className="font-semibold text-ink">{email.subject}</div>
        </div>
        {canReply && !incoming && !reply && (
          <Button onClick={() => setReply({ from: email.to_addresses?.[0] || 'contractor@example.com', subject: `Re: ${email.subject || ''}`, body: 'Thanks, I can do £450 on Tuesday morning.' })}>Pretend they reply</Button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-ink">{email.body}</p>
      {reply && (
        <form
          onSubmit={async (e) => { e.preventDefault(); if (await onReply(email, reply)) setReply(null); }}
          className="mt-2 space-y-2 rounded-lg border border-brand/30 bg-surface p-2.5"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <TextInput label="From" value={reply.from} onChange={(v) => setReply({ ...reply, from: v })} />
            <TextInput label="Subject" value={reply.subject} onChange={(v) => setReply({ ...reply, subject: v })} />
          </div>
          <TextArea label="What they say" rows={2} value={reply.body} onChange={(v) => setReply({ ...reply, body: v })} />
          <div className="flex flex-wrap gap-1.5">
            <Button onClick={() => setReply(null)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>Send the pretend reply</Button>
          </div>
        </form>
      )}
    </div>
  );
}

const CALL_WORDS = { completed: 'Answered', no_answer: 'Nobody answered', voicemail: 'Went to voicemail', busy: 'Line was busy', failed: 'Didn’t go through' };

function CallCard({ call, dryRun, summary }) {
  const spoken = Array.isArray(call.transcript) && call.transcript.length > 0;
  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-paper/55 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-1.5">
          <Tag tone={call.status === 'completed' ? 'success' : 'warning'}>{CALL_WORDS[call.status] || 'Call'}</Tag>
          <span className="font-medium text-ink">{call.direction === 'inbound' ? `Call from ${call.from_number}` : `Call to ${call.to_number}`}</span>
          {call.status === 'completed' && <span className="tabular-nums text-muted">{callLength(call.duration_sec)}</span>}
        </span>
        {!dryRun && <TextButton href={`#/calls/${call.id}`}>Open the call</TextButton>}
      </div>
      {summary && call.summary && <p className="text-ink"><LinkedText>{call.summary}</LinkedText></p>}
      <Facts value={call.extracted} />
      {spoken && (
        <details>
          <summary>What was said</summary>
          <div className="mt-2"><TranscriptBubbles transcript={call.transcript} /></div>
        </details>
      )}
    </div>
  );
}

/** What went wrong, what to do about it, and the buttons that do it. */
function Problem({ error, recipeId, busy, onRetry, onSkip }) {
  const p = explainProblem(error);
  return (
    <Notice tone="danger">
      <strong className="block">{p.what}</strong>
      <span className="block">{p.fix}</span>
      {(onRetry || onSkip || p.link || p.edit) && (
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          {onRetry && <Button disabled={busy} onClick={onRetry}>Try again</Button>}
          {onSkip && <Button disabled={busy} onClick={onSkip}>Skip this step</Button>}
          {p.link && <Button href={p.link.href}>{p.link.label}</Button>}
          {p.edit && recipeId && <Button href={`#/recipes/${recipeId}`}>Open the recipe</Button>}
        </span>
      )}
      {p.more && <details className="mt-1.5 text-xs"><summary>Exact message</summary><span className="break-words">{p.more}</span></details>}
    </Notice>
  );
}

const DOTS = { success: 'bg-emerald-600 ring-emerald-100', danger: 'bg-rose-600 ring-rose-100', warning: 'bg-amber-500 ring-amber-100', info: 'bg-brand ring-brand-soft', neutral: 'bg-muted/50 ring-paper' };

function StepIcon({ type, className }) {
  if (!type) return null;
  return <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', stepTheme(type).iconBox, className)} aria-hidden="true">{stepMeta(type).icon}</span>;
}

function RunStep({ sr, data, busy, act, onReply }) {
  const { run, recipe, calls = [], mockEmails = [] } = data;
  const steps = recipe?.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);
  const type = canonicalType(step?.type);
  const emails = mockEmails.filter((m) => m.step_run_id === sr.id);
  const stepCalls = calls.filter((c) => c.step_run_id === sr.id);
  const words = stepWords(sr, { recipe, run, emails, calls: stepCalls });
  const state = stepState(sr);
  const held = isHeld(sr);
  const retrying = isRetrying(sr);
  const open = !isFinished(run);
  const at = sr.finished_at || sr.started_at;
  const sends = ['call.place', 'email.send', 'sms.send'].includes(type);
  const mayRetry = sr.status === 'failed' && !run.dry_run
    && (sr.parent_step_run_id ? !['cancelled', 'expired', 'paused'].includes(run.status) : run.status === 'failed' && run.current_step_id === sr.step_id);
  const maySkip = open && ['pending', 'running', 'waiting'].includes(sr.status) && !['approval.ask', 'ask.choice'].includes(type) && !sr.waiting_for?.approvalId;
  const mayRunNow = held && !run.dry_run && run.status !== 'paused' && sr.defer_reason !== 'delivery';

  const skip = async () => {
    if (await confirmDialog({ title: 'Skip this step?', message: `The recipe carries on from the step after “${plainName(step, steps)}”.`, confirmLabel: 'Skip', danger: false })) {
      await act(() => api.post(`/api/runs/${run.id}/skip-step`, { stepRunId: sr.id }));
    }
  };
  const runNow = async () => {
    if (sr.defer_reason === 'call_hours' && !(await confirmDialog({ title: 'Call now?', message: 'This is outside your call hours. The call goes out straight away.', confirmLabel: 'Call now', danger: false }))) return;
    await act(() => api.post(`/api/runs/${run.id}/run-now`, { stepRunId: sr.id }));
  };
  const retry = async () => {
    if (sends && !(await confirmDialog({ title: 'Try this step again?', message: 'Check the first try didn’t reach them, or they may be contacted twice. The recipe then carries on.', confirmLabel: 'Try again', danger: false }))) return;
    await act(() => api.post(`/api/runs/${run.id}/retry-step`, { stepRunId: sr.id }));
  };

  return (
    <li className="panel relative space-y-2 p-3 sm:p-4">
      <span className={cx('absolute -left-4 top-4 h-2.5 w-2.5 -translate-x-[0.5px] rounded-full ring-2', DOTS[state.tone] || DOTS.neutral)} aria-hidden="true" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <StepIcon type={step?.type} />
          <span className="text-sm font-semibold text-ink">{plainName(step || { id: sr.step_id }, steps)}</span>
          <State is={retrying ? { label: 'Trying again', tone: 'warning' } : state} />
          {sr.pass > 1 && <Tag>Round {sr.pass}</Tag>}
          {sr.item_index != null && <Tag>Person {sr.item_index + 1}</Tag>}
        </div>
        {at && <span className="text-2xs tabular-nums text-muted">{londonTime(at)}</span>}
      </div>

      {sr.status === 'failed' ? <Problem error={sr.error} recipeId={run.recipe_id} busy={busy} onRetry={mayRetry ? retry : null} />
        : retrying ? <Problem error={sr.error} recipeId={run.recipe_id} busy={busy} onRetry={mayRunNow ? runNow : null} onSkip={maySkip ? skip : null} />
          : <p className="text-sm leading-snug text-ink"><LinkedText>{sr.status === 'pending' && sr.error ? sr.error : words}</LinkedText></p>}
      {held && (retrying || sr.error) && <p className="text-xs text-muted">{run.status === 'paused' ? 'Due' : sr.defer_reason === 'delivery' ? 'Checks again' : retrying ? 'Tries again by itself' : 'Starts by itself'} {londonTime(sr.wake_at)}.</p>}
      {!retrying && (maySkip || mayRunNow) && (
        <div className="flex flex-wrap gap-1.5">
          {mayRunNow && <Button disabled={busy} onClick={runNow}>Do it now</Button>}
          {maySkip && <Button disabled={busy} onClick={skip}>Skip this step</Button>}
        </div>
      )}

      {type === 'data.process' && step.config?.operation === 'document' && typeof sr.output?.value === 'string' && (
        <Button onClick={() => {
          const url = URL.createObjectURL(new Blob([sr.output.value], { type: 'text/markdown' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = 'recipe-report.md';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}>Download report</Button>
      )}
      {emails.map((em) => <EmailCard key={em.id} email={em} dryRun={run.dry_run} canReply={run.dry_run && open} busy={busy} onReply={onReply} />)}
      {stepCalls.map((c) => <CallCard key={c.id} call={c} dryRun={run.dry_run} summary={sr.status !== 'succeeded'} />)}
    </li>
  );
}

/** Everything someone fixing the recipe itself, or helping from outside, might ask for. */
function TechnicalDetails({ data }) {
  const { run, recipe, stepRuns = [], calls = [], auditEvents = [] } = data;
  const steps = recipe?.steps || [];
  const review = run.ai_review;
  return (
    <Card fold title="Technical details" subtitle="What each step was given and gave back, and the full log">
      <div className="space-y-4 text-xs">
        <p className="text-muted">
          Version {run.recipe_version} of the recipe{run.dry_run && run.mock_scenario ? ` · Test answer: ${run.mock_scenario.replaceAll('_', ' ')}` : ''}{run.expires_at ? ` · Stops by itself ${londonTime(run.expires_at)} if it is still waiting` : ''}
        </p>
        <div className="space-y-1.5">
          <Heading size="label">Steps</Heading>
          {stepRuns.map((sr) => (
            <details key={sr.id}>
              <summary>{plainName(steps.find((s) => s.id === sr.step_id) || { id: sr.step_id }, steps)} <code className="text-muted">{sr.step_id}</code> · {sr.status} · try {sr.attempt || 1}</summary>
              {sr.error && <p className="mt-1 break-words">{sr.error}</p>}
              {sr.resolved_config && <><p className="mt-1.5 text-muted">What it was given</p><Json value={sr.resolved_config} /></>}
              {sr.output && <><p className="mt-1.5 text-muted">What it gave back</p><Json value={sr.output} /></>}
              {calls.filter((c) => c.step_run_id === sr.id).map((c) => <div key={c.id}><p className="mt-1.5 text-muted">Call record</p><Json value={c} /></div>)}
            </details>
          ))}
        </div>
        {review && <div><Heading size="label">Last check between steps{review.agent ? ` · ${review.agent}` : ''}</Heading><p>{review.summary}{review.recommendedAction ? ` Next: ${review.recommendedAction}` : ''}</p></div>}
        <div>
          <Heading size="label">Full log</Heading>
          <Table
            rows={auditEvents}
            empty={<p className="text-muted">Nothing recorded yet.</p>}
            columns={[
              { key: 'at', label: 'Time (London)', render: (e) => londonTime(e.at) },
              { key: 'actor', label: 'Who', render: (e) => e.actor },
              { key: 'type', label: 'Event', render: (e) => <code>{e.type}</code> },
              { key: 'detail', label: 'Detail', wrap: true, render: (e) => <code className="break-all text-muted">{JSON.stringify(e.detail || {})}</code> },
            ]}
          />
        </div>
      </div>
    </Card>
  );
}

export default function RecipeRunPage({ runId }) {
  // Remembered, so a refresh that fails keeps the last view on screen.
  const load = useLoad(() => api.get(`/api/runs/${runId}`), `run:${runId}`, { remember: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [duplicating, setDuplicating] = useState(false);
  const [deciding, setDeciding] = useState(null);
  const [overriding, setOverriding] = useState(false);
  const [summary, setSummary] = useState(null);
  const runStatus = load.data?.run?.status;
  // Follows the run while the page is open and in view (F-462). Slower once it has finished, for a late call report.
  const live = !isFinished(load.data?.run);
  const { reload } = load;
  useEffect(() => {
    if (busy) return undefined;
    const refresh = () => { if (document.visibilityState === 'visible') reload(); };
    const timer = setInterval(refresh, live ? 4000 : 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('nectar:approvals', refresh); // answered above, in "Needs your decision"
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('nectar:approvals', refresh); };
  }, [reload, live, busy]);

  useEffect(() => {
    if (!runId || !runStatus) return undefined;
    let cancelled = false;
    setSummary(null);
    api.post(`/api/runs/${encodeURIComponent(runId)}/summary`, {})
      .then((res) => { if (!cancelled && res?.source === 'ai') setSummary(res.summary); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [runId, runStatus]);

  /** Does it, then shows the run as it now is. True when it worked. */
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load.reload();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !load.data) return <Loading />;
  if (load.error && !load.data) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!load.data) return null;

  const { run, recipe, stepRuns = [], mockEmails = [], approvals = [], calendarEvents = [], propertyLog = [], branches = [], attached } = load.data;
  const finished = isFinished(run);
  const canOverride = !finished && !run.dry_run && run.recipe_id && sendsMessages(recipe);
  const steps = recipe?.steps || [];
  const nameOf = (id) => plainName(steps.find((s) => s.id === id) || { id }, steps);
  const toCome = stepsToCome(load.data);
  // Questions about this run itself are answered at the top of the page. These belong to one person in its list.
  const theirs = approvals.filter((a) => a.status === 'pending' && a.record_id !== run.id);
  const loose = mockEmails.filter((m) => !stepRuns.some((sr) => sr.id === m.step_run_id));
  const post = (action, body = {}) => act(() => api.post(`/api/runs/${runId}/${action}`, body));
  const reply = (email, form) => act(() => api.post('/api/dev/mock/email-reply', { threadId: email.thread_id, ...form }));
  const review = run.ai_review?.important || run.ai_review?.needsApproval ? run.ai_review : null;
  const again = finished && run.one_shot ? 'Add steps or run again' : 'Edit the recipe';

  const stop = async () => {
    if (await confirmDialog({
      title: 'Stop this run?', message: 'No more steps will happen. Anything already sent, or any call already made, can’t be taken back.',
      confirmLabel: 'Stop', cancelLabel: 'Keep it going', danger: true,
    })) await post('cancel');
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {run.parent_run_id ? <BackLink href={`#/recipes/runs/${run.parent_run_id}`}>Everyone in this run</BackLink> : <BackLink href="#/recipes/runs">All runs</BackLink>}
        <IconButton boxed icon="refresh" busy={busy} disabled={busy} label={finished ? 'Refresh' : 'Check now'} onClick={() => (finished ? load.reload() : post('tick'))} />
      </div>

      <ErrorNotice error={error || load.error} />

      <Card>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Heading as="h2" size="title">{[recipe?.name || 'Deleted recipe', run.item_label].filter(Boolean).join(' · ')}</Heading>
              <State is={runState(run.status)} />
              {run.dry_run && <Tag tone="warning">Test</Tag>}
              {run.one_shot && <Tag>One-shot</Tag>}
              {run.sends_without_asking && !finished && <Tag tone="warning">Sends without asking</Tag>}
            </div>
            <p className="text-sm leading-relaxed text-ink"><LinkedText>{runHeadline(load.data)}</LinkedText></p>
            {summary && <p className="text-xs leading-relaxed text-muted">{summary}</p>}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              {run.record_type && run.record_id && <span>For {attached?.href ? <a className="font-medium text-ink hover:underline" href={attached.href}>{attached.label}</a> : attached?.label || 'a deleted record'}</span>}
              {run.property_id && run.record_type !== 'property' && <a href={`#/property/${run.property_id}`} className="font-medium text-ink hover:underline">Open the property</a>}
              <span>Started {londonTime(run.started_at)}</span>
              {finished && run.finished_at && <span>Ended {londonTime(run.finished_at)}</span>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {!finished && <Button variant="danger" disabled={busy} onClick={stop}>Stop</Button>}
            {!finished && run.status !== 'paused' && ['running', 'waiting'].includes(run.status) && <Button disabled={busy} onClick={() => post('pause')}>Pause</Button>}
            <ActionsMenu items={[
              canOverride && { label: run.sends_without_asking ? 'Ask me before it sends' : 'Send without asking me…', onClick: () => (run.sends_without_asking ? act(() => askAgain(run.recipe_id)) : setOverriding(true)) },
              run.recipe_id && { label: again, icon: 'edit', onClick: () => navigate(`/recipes/${run.recipe_id}`) },
              run.recipe_id && { label: 'Rename', onClick: () => act(() => renameRecipe({ ...recipe, id: run.recipe_id })) },
              run.recipe_id && { label: 'Duplicate', onClick: () => setDuplicating(true) },
              run.one_shot && { label: 'All one-shots', onClick: () => navigate('/recipes/one-shots') },
            ]}/>
            <ActivityButton type="recipe_run" id={run.id} />
            {run.status === 'paused' ? <Button variant="primary" disabled={busy} onClick={() => post('resume')}>Carry on</Button>
              : !finished && run.dry_run && run.status !== 'awaiting_approval' && <Button variant="primary" disabled={busy} onClick={() => post('tick', { advanceMinutes: 2880 })}>Jump ahead 2 days</Button>}
          </div>
        </div>
      </Card>

      {review && (
        <Card title="AI spotted something" info={review.checkedAt ? `Checked ${londonTime(review.checkedAt)}` : undefined}>
          <p className="text-sm text-ink"><LinkedText>{[review.summary, review.recommendedAction && `What to do next: ${review.recommendedAction}`].filter(Boolean).join(' ')}</LinkedText></p>
        </Card>
      )}

      {theirs.length > 0 && (
        <Card title="Needs your answer">
          <ul className="divide-y divide-line">
            {theirs.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0 text-sm"><strong className="block">{a.title}</strong><span className="line-clamp-2 text-xs text-muted">{a.summary}</span></span>
                <Button disabled={busy} onClick={() => setDeciding(a.id)}>Review</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {branches.length > 0 && (
        <Card title="For each person" subtitle={`${branches.filter(isFinished).length} of ${branches.length} finished`}>
          <ul className="divide-y divide-line text-sm">
            {branches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <a className="font-medium text-ink hover:underline" href={`#/recipes/runs/${b.id}`}>{b.item_label}</a>
                  <span className="block text-xs text-muted">{b.status === 'failed' && b.error ? explainProblem(b.error).what : b.current_step_id && !isFinished(b) ? `At “${nameOf(b.current_step_id)}”` : 'Nothing left to do'}</span>
                </span>
                <State is={runState(b.status)} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {calendarEvents.length > 0 && (
        <Card title="In your calendar">
          <div className="space-y-1.5">
            {calendarEvents.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/40 px-2.5 py-2 text-sm">
                <div className="min-w-0">
                  <div className="font-medium text-ink">{ev.title}</div>
                  <div className="text-xs text-muted">
                    {ev.start_at ? londonTime(ev.start_at) : 'No time yet'}{ev.end_at ? ` to ${londonTime(ev.end_at)}` : ''} · {ev.calendar} calendar{ev.confirmation_ref ? ` · Reference ${ev.confirmation_ref}` : ''}
                  </div>
                </div>
                <Tag tone={ev.tentative ? 'warning' : 'success'}>{ev.tentative ? 'Not confirmed yet' : 'Confirmed'}</Tag>
                {!run.dry_run && !['cancelled', 'expired', 'failed'].includes(run.status) && <BookingReview ev={ev} runId={runId} act={act} busy={busy} />}
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title={finished ? 'What happened' : 'What’s happened so far'}>
        {stepRuns.length === 0 ? <p className="text-xs text-muted">Nothing yet.</p> : (
          <ol className="relative space-y-2.5 pl-4 before:absolute before:bottom-4 before:left-[6px] before:top-4 before:w-px before:bg-line">
            {stepRuns.map((sr) => <RunStep key={sr.id} sr={sr} data={load.data} busy={busy} act={act} onReply={reply} />)}
          </ol>
        )}
      </Card>

      {toCome.steps.length > 0 && (
        <Card title="Still to come" info={toCome.sure ? undefined : 'Some of these may be left out, depending on what people answer.'}>
          <ol className="space-y-2">
            {toCome.steps.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm text-muted"><StepIcon type={s.type} />{plainName(s, steps)}</li>
            ))}
          </ol>
        </Card>
      )}

      {loose.length > 0 && (
        <Card title="Other emails">
          <div className="space-y-2">{loose.map((em) => <EmailCard key={em.id} email={em} dryRun={run.dry_run} canReply={run.dry_run && !finished} busy={busy} onReply={reply} />)}</div>
        </Card>
      )}

      {propertyLog.length > 0 && (
        <Card title="Notes added to the property">
          <ul className="divide-y divide-line text-sm ">
            {propertyLog.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 leading-snug first:pt-0 last:pb-0">
                <p className="min-w-0 text-ink">{entry.text}</p>
                <span className="text-2xs tabular-nums text-muted">{londonTime(entry.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <TechnicalDetails data={load.data} />

      {duplicating && <DuplicateRecipe recipeId={run.recipe_id} run={run} onClose={() => setDuplicating(false)} />}
      {overriding && <OverrideWarning recipe={recipe} id={run.recipe_id} oneShot={run.one_shot} onClose={() => setOverriding(false)} onDone={() => act(() => api.post(`/api/runs/${runId}/tick`, {}))} />}
      {deciding && <DecisionModal id={deciding} onClose={() => setDeciding(null)} onDone={() => load.reload()} />}
    </div>
  );
}
