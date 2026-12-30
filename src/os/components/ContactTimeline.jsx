// The contact's full history, newest first (F-417 to F-420): one card for each thing that happened,
// with its date to the left, the owner's replies beneath an email, and what to do with it on the right.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Glyph, Input, Picker, TextButton, cx } from '../../components/ui.jsx';
import { emailText } from '../../lib/emailView.js';
import { gbp } from '../../lib/format.js';
import { navigate } from '../../router.js';
import { api, openAttachment, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import LinkedText from './LinkedText.jsx';
import TaskEditorModal from './TaskEditorModal.jsx';

const ICONS = { call: 'phone', email: 'mail', meeting: 'people', viewing: 'home', offer: 'money', message: 'edit', letter: 'mail', note: 'note', task: 'check', file: 'clip', event: 'calendar', recipe: 'play', invoice: 'money', statement: 'money' };
const NAMES = { file: 'Document', event: 'Event', recipe: 'Recipe' };
const PAGE = 10;
const LONG = 280;

const uk = (options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...options });
const dayFmt = uk({ day: 'numeric', month: 'short' });
const yearFmt = uk({ year: 'numeric' });
const timeFmt = uk({ hour: '2-digit', minute: '2-digit' });
const fullFmt = uk({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nameOf = (kind) => NAMES[kind] || `${kind[0].toUpperCase()}${kind.slice(1)}`;
const kindName = (i) => nameOf(i.kind);

function Body({ text, email }) {
  const [all, setAll] = useState(false);
  const clean = email ? emailText(text) : text;
  if (!clean) return null;
  const long = clean.length > LONG;
  return (
    <div className="mt-1 text-sm">
      <p className="whitespace-pre-wrap break-words text-ink"><LinkedText>{long && !all ? `${clean.slice(0, LONG).trimEnd()}…` : clean}</LinkedText></p>
      {long && <TextButton className="mt-1" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</TextButton>}
    </div>
  );
}

function Files({ files, onError }) {
  if (!files?.length) return null;
  return (
    <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
      {files.map((f) => (
        <li key={f.id} className="flex min-w-0 max-w-full items-center gap-1 text-xs">
          <Glyph name="clip" className="shrink-0 text-muted" />
          <TextButton className="truncate" onClick={() => openAttachment(f).catch(onError)}>{f.filename}</TextButton>
        </li>
      ))}
    </ul>
  );
}

function Item({ item: i, last, canWrite, onHide, onRemove, onTask, onError }) {
  const at = new Date(i.at);
  const thisYear = yearFmt.format(at) === yearFmt.format(new Date());
  const [shut, setShut] = useState(false); // folded to its title and the line under it (F-599)
  const fold = (e) => {
    if (i.hidden || e.target.closest('a,button,input,select,textarea') || String(window.getSelection())) return;
    setShut(!shut);
  };
  const more = !i.hidden && Boolean(i.text || i.files?.length || i.replies?.length);
  const view = i.file ? () => openAttachment(i.file).catch(onError) : i.href ? () => navigate(i.href) : null;
  const callRecord = i.kind === 'call' && i.record !== 'activity';
  const said = [kindName(i), i.kind === 'email' && (i.direction === 'out' ? 'from you' : `from ${i.by}`), i.kind !== 'email' && i.by, i.state, callRecord && (i.recorded ? 'Recorded' : 'Not recorded'), i.amount && gbp(i.amount)].filter(Boolean).join(' · ');
  return (
    <li className="relative grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-5 sm:grid-cols-[3.75rem_minmax(0,1fr)]">
      <time dateTime={i.at} title={fullFmt.format(at)} className="pt-2.5 text-right text-xs font-medium leading-tight text-ink">
        {dayFmt.format(at)}
        <span className="block text-2xs font-normal text-muted">{thisYear ? timeFmt.format(at) : yearFmt.format(at)}</span>
      </time>
      {!last && <span aria-hidden="true" className="absolute -bottom-3 left-[3.875rem] top-6 border-l-2 border-dotted border-slate-300 sm:left-[4.375rem]" />}
      <span aria-hidden="true" className={cx('absolute left-[3.5625rem] top-3 h-3 w-3 rounded-full border-2 border-surface ring-1 sm:left-[4.0625rem]', i.hidden ? 'bg-surface ring-line' : 'bg-brand ring-brand')} />
      <article onClick={more ? fold : undefined} className={cx('panel min-w-0 p-3 sm:p-4', i.hidden && 'py-1.5', more && 'cursor-pointer')} aria-label={i.title}>
        <div className="flex items-start gap-2">
          <Glyph name={ICONS[i.kind] || 'note'} className={cx('mt-0.5 shrink-0', i.hidden ? 'text-muted' : 'text-brand')} />
          <div className="min-w-0 flex-1">
            <p className={cx('break-words text-sm', i.hidden ? 'truncate text-muted' : 'font-medium text-ink')}>{more ? <button type="button" aria-expanded={!shut} onClick={() => setShut(!shut)} className="text-left">{i.title}</button> : i.title}</p>
            {!i.hidden && said.toLowerCase() !== i.title.toLowerCase() && (
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <span>{said}</span>
                {callRecord && i.recorded && i.href && <TextButton href={i.href}>Listen in calls</TextButton>}
              </p>
            )}
          </div>
          {i.hidden && <TextButton onClick={() => onHide(i, false)}>Show</TextButton>}
          <ActionsMenu icon="more" label={`Actions for ${i.title}`} items={[
            view && { label: 'View', onClick: view },
            canWrite && { label: 'Add task', onClick: () => onTask(i) },
            canWrite && { label: i.hidden ? 'Show' : 'Hide', onClick: () => onHide(i, !i.hidden) },
            canWrite && (i.remove || i.keep) && 'divider',
            canWrite && (i.remove || i.keep) && { label: 'Remove', danger: true, disabled: !i.remove, hint: i.remove ? undefined : i.keep, onClick: () => onRemove(i) },
          ]} />
        </div>
        {!i.hidden && !shut && (
          <>
            <Body text={i.text} email={i.kind === 'email'} />
            <Files files={i.files} onError={onError} />
            {i.replies?.length > 0 && (
              <ol aria-label="Your replies" className="mt-3 space-y-2">
                {i.replies.map((r) => (
                  <li key={r.id} className="panel-inset p-3">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs leading-snug">
                      <span className="font-semibold text-ink">You replied</span>
                      {r.queued && <span className="text-muted">Waiting to be sent</span>}
                      <time dateTime={r.at} className="text-muted">{fullFmt.format(new Date(r.at))}</time>
                      {r.href && <TextButton className="ml-auto" href={r.href}>View</TextButton>}
                    </div>
                    <Body text={r.text} email />
                    <Files files={r.files} onError={onError} />
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </article>
    </li>
  );
}

/** A new task about something on the timeline, linked back to the contact so it shows here too. */
function NewTask({ contact, item, onClose, onSaved }) {
  const session = useSession();
  const projects = useLoad(() => api.get('/api/projects', { sort: 'name', limit: 500, fields: 'summary' }), 'timeline-task-projects');
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 5000, fields: 'summary' }), 'timeline-task-people');
  const people = useMemo(() => new Map((contacts.data || []).map((c) => [c.id, c.name])), [contacts.data]);
  const writable = (projects.data || []).filter((p) => session.canWrite(p.entity_id));
  const [made, setMade] = useState(null); // kept if linking fails, so a second press doesn't add it twice
  if (projects.loading && !projects.data) return null;
  if (projects.error || !writable.length) return <ErrorNotice error={projects.error || new Error('Add a project first. Every task belongs to one.')} />;
  const save = async (patch) => {
    const from = item.kind === 'email' ? `?from_email=${encodeURIComponent(item.id)}` : '';
    const task = made || await api.post(`/api/tasks${from}`, patch);
    setMade(task);
    await api.post('/api/record-links', { contact_id: contact.id, record_type: 'task', record_id: task.id });
    onSaved();
  };
  return (
    <TaskEditorModal canWrite isOwner={session.isOwner} projects={writable} people={people} onClose={onClose} onSave={save}
      task={{ name: `${contact.name}: ${item.title}`.slice(0, 200), description: (item.kind === 'email' ? emailText(item.text) : item.text || '').slice(0, 1000) }} />
  );
}

function LogForm({ contact, kinds, onLogged }) {
  const [form, setForm] = useState({ kind: 'call', summary: '', direction: 'out', next: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const log = async () => {
    if (busy || !form.summary.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/contact-activities', { contact_id: contact.id, kind: form.kind, summary: form.summary.trim(), direction: form.kind === 'note' ? null : form.direction });
      // Logging a contact clears a one-off follow-up date unless a new one is given.
      await api.patch(`/api/contacts/${contact.id}`, { next_follow_up_on: form.next || null });
      set({ summary: '', next: '' });
      onLogged();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-2">
        <Picker aria-label="Kind" value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
          {(kinds || ['call', 'email', 'meeting', 'viewing', 'offer', 'message', 'note']).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
        </Picker>
        {form.kind !== 'note' && (
          <Picker aria-label="Direction" value={form.direction} onChange={(e) => set({ direction: e.target.value })}>
            <option value="out">I contacted them</option>
            <option value="in">They contacted me</option>
          </Picker>
        )}
        <label className="flex items-center gap-1 text-xs text-muted">Next follow-up
          <Input type="date" value={form.next} onChange={(e) => set({ next: e.target.value })} />
        </label>
      </div>
      <div className="flex gap-2">
        <Input aria-label="What happened" placeholder="What happened?" className="min-w-0 flex-1" value={form.summary}
          onChange={(e) => set({ summary: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && log()} />
        <Button variant="primary" onClick={log} disabled={busy || !form.summary.trim()}>Log</Button>
      </div>
    </div>
  );
}

function removeWords(i) {
  const n = i.replies?.length || 0;
  if (i.kind === 'email') return `Delete “${i.title}”${n ? ` and ${n === 1 ? 'your reply' : `your ${n} replies`} beneath it` : ''} from NectarOS? It stays in your own mailbox.${i.files?.length ? ' Its files stay on this contact.' : ''} This can’t be undone.`;
  if (i.kind === 'call' && i.record !== 'activity') return 'Delete this call, its summary and its transcript? This can’t be undone.';
  return `Delete “${i.title}” from NectarOS? It goes everywhere, not only here. This can’t be undone.`;
}

export default function ContactTimeline({ contact, canWrite, kinds, onLogged }) {
  const session = useSession();
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState(null);
  const [task, setTask] = useState(null);
  const [filter, setFilter] = useState({ kind: '', from: '', to: '' });
  const list = useLoad(() => api.get(`/api/contacts/${encodeURIComponent(contact.id)}/timeline`, { limit, ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)) }), `timeline:${contact.id}`);
  const { items = [], total = 0 } = list.data || {};
  // A new filter or more items reload in place, so what is on screen stays until they arrive.
  const { reload } = list;
  const asked = useRef(true);
  useEffect(() => { if (asked.current) asked.current = false; else reload(); }, [reload, limit, filter]);
  const narrow = (patch) => { setFilter((f) => ({ ...f, ...patch })); setLimit(PAGE); };
  const narrowed = !!(filter.kind || filter.from || filter.to);
  const types = [...new Set([...(list.data?.kinds || []), ...(filter.kind ? [filter.kind] : [])])];
  const act = async (fn) => { setError(null); try { await fn(); } catch (e) { setError(e); } };
  const hide = (i, hidden) => act(async () => {
    await api.put(`/api/contacts/${encodeURIComponent(contact.id)}/timeline`, { key: i.key, hidden });
    list.setData((d) => ({ ...d, items: d.items.map((x) => (x.key === i.key ? { ...x, hidden } : x)) }));
  });
  const remove = async (i) => {
    if (!(await confirmDialog({ title: `Remove this ${kindName(i).toLowerCase()}?`, message: removeWords(i), confirmLabel: 'Remove', danger: true }))) return;
    act(async () => { await api.del(i.remove); await list.reload(); });
  };
  return (
    <>
      <Card title="Timeline" actions={session.isAdmin && <TextButton href={`#/history?contact=${encodeURIComponent(contact.id)}`}>Change history</TextButton>}>
        {canWrite ? <LogForm contact={contact} kinds={kinds} onLogged={() => { list.reload(); onLogged?.(); }} /> : <p className="text-sm text-muted">Everything with {contact.name}, newest first.</p>}
      </Card>
      {(types.length > 0 || narrowed) && (
        <div role="group" aria-label="Filter timeline" className="flex flex-wrap items-center gap-2">
          <Picker aria-label="Type" value={filter.kind} onChange={(e) => narrow({ kind: e.target.value })}>
            <option value="">All types</option>
            {types.map((k) => <option key={k} value={k}>{nameOf(k)}</option>)}
          </Picker>
          <label className="flex items-center gap-1 text-xs text-muted">From
            <Input type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => narrow({ from: e.target.value })} />
          </label>
          <label className="flex items-center gap-1 text-xs text-muted">To
            <Input type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => narrow({ to: e.target.value })} />
          </label>
          {narrowed && <TextButton onClick={() => narrow({ kind: '', from: '', to: '' })}>Clear</TextButton>}
        </div>
      )}
      <ErrorNotice error={error} />
      <ErrorNotice error={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? <Loading /> : !items.length ? !list.error && <p className="text-sm text-muted">{narrowed ? 'Nothing matches these filters.' : 'Nothing here yet. Emails, calls, tasks and files show here as they happen.'}</p> : (
        <ol aria-label="Timeline, newest first" className="space-y-3 sm:space-y-4">
          {items.map((i, n) => <Item key={i.key} item={i} last={n === items.length - 1 && items.length === total} canWrite={canWrite} onHide={hide} onRemove={remove} onTask={setTask} onError={setError} />)}
        </ol>
      )}
      {items.length < total && <Button disabled={list.loading || list.refreshing} onClick={() => setLimit(limit + PAGE)}>Show more</Button>}
      {task && <NewTask key={task.key} contact={contact} item={task} onClose={() => setTask(null)} onSaved={() => { setTask(null); list.reload(); }} />}
    </>
  );
}
