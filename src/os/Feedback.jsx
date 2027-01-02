// Feedback: a panel for every screen, opened from Help. Notes are saved on the server against the
// screen they were written on, and Settings > Enhancements downloads them all as one file.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { todayIso } from './format.js';
import { Button, Segmented, cx, IconButton, Heading, TextBox } from '../components/ui.jsx';
import { api } from './api.js';
import { confirmDialog } from './ConfirmDialog.jsx';
import changes from '../lib/changelog.json';
import { useSession } from './session.jsx';

// Sections whose second part is a record id, not a tab.
const RECORD_SECTIONS = new Set(['deal', 'property', 'entity', 'contact', 'project', 'statement', 'chat', 'email', 'outreach', 'outreach-letters']);

const SECTION_LABELS = {
  '': 'Today', today: 'Today', dashboards: 'Dashboards', reports: 'Reports', calls: 'Calls', history: 'History',
  deals: 'Deals › Pipeline', 'buy-box': 'Deals › Buy box', 'deal-inbox': 'Opportunities', workflows: 'n8n', lists: 'Smart lists', 'tenant-projects': 'Tenant projects', workshop:'Agent Workshop', deal: 'Deal', areas: 'Deals › Area finder', rents: 'Deals › Rents', outreach: 'Deals › Outreach', assumptions: 'Deals › Assumptions',
  projects: 'Projects', project: 'Project', portfolio: 'Portfolio', property: 'Property', entity: 'Entity',
  contacts: 'Contacts', contact: 'Contact', engagement:'Engagement', email: 'Email', chat: 'Chat', ask: 'Ask Docs',
  finance: 'Finance', growth: 'Growth', statement: 'Statement', invoice: 'Invoice', settings: 'Settings',
};

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, ' ');

export const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'uat', label:'UAT' },
  { value: 'done', label: 'Done' },
  { value: 'dropped', label: 'Dropped' },
];

/** Where feedback is written: route parts -> { page, title, route }. */
export function pageOf([section = '', id, tab] = []) {
  const isRecord = RECORD_SECTIONS.has(section) && id;
  const parts = [section, isRecord ? ':id' : id, tab].filter(Boolean);
  const subTab = isRecord ? tab : id;
  const base = SECTION_LABELS[section] ?? titleCase(section);
  return {
    page: `#/${parts.join('/')}`,
    title: subTab ? `${base} › ${titleCase(subTab)}` : base,
    route: `#/${[section, id, tab].filter(Boolean).join('/')}`,
    isRecord: Boolean(isRecord),
  };
}

/**
 * What was on screen: the heading on a record (a property or deal name) and the tab open on it,
 * so a note still makes sense later, e.g. '12 Sample Street · Tenancy tab'.
 */
function screenContext(where) {
  const heading = where.isRecord ? document.querySelector('main h1')?.textContent?.trim() : null;
  const tabs = document.querySelectorAll('main [aria-current="page"]');
  const tab = tabs.length ? tabs[tabs.length - 1].textContent?.trim() : null;
  const tabLabel = tab && !where.title.toLowerCase().endsWith(tab.toLowerCase()) ? `${tab} tab` : null;
  return [heading, tabLabel].filter(Boolean).join(' · ').slice(0, 200) || null;
}

/** One line; click to edit, change status or delete. */
export function FeedbackItem({ item, onSaved, onDeleted, showPage = false }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState(item.body);
  const [status, setStatus] = useState(item.status);
  const [result,setResult]=useState(item.uat_result || '');
  const [comment,setComment]=useState(item.uat_comment || '');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setBody(item.body); setStatus(item.status); }, [item.body, item.status]);

  const save = async () => {
    if (!body.trim()) return;
    setBusy(true); setError(null);
    try {
      onSaved(await api.patch(`/api/feedback/${item.id}`, { body: body.trim(), status, uat_result:result || null, uat_comment:comment }));
      setOpen(false);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try {
      await api.del(`/api/feedback/${item.id}`);
      onDeleted(item.id);
    } catch (e) { setError(e.message); setBusy(false); }
  };

  if (!open) {
    return (
      <li>
        <button type="button" onClick={() => setOpen(true)} title={item.body}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-paper">
          <span className="shrink-0 font-mono text-2xs text-muted">F-{item.number}</span>
          <span className={cx('min-w-0 flex-1 truncate', ['done','dropped'].includes(item.status) && 'text-muted line-through decoration-muted/40')}>{item.body}</span>
          {showPage && item.context && <span className="hidden shrink-0 truncate text-xs text-muted sm:block sm:max-w-[240px]">{item.context}</span>}
          {item.status !== 'open' && <span className={cx('chip shrink-0', item.status === 'done' ? 'bg-emerald-50 text-emerald-700' : 'bg-paper text-muted')}>{item.status==='uat' ? item.uat_result || 'Pending' : item.status}</span>}
        </button>
      </li>
    );
  }
  return (
    <li className="rounded-lg border border-line bg-paper/50 p-2">
      <div className="mb-1.5 flex items-center justify-between text-2xs text-muted">
        <span className="font-mono">F-{item.number}</span>
        {changes.filter(pr=>pr.feedback?.includes(item.number)&&Date.parse(item.created_at)<=Date.parse(pr.mergedAt)).map(pr=><a key={pr.number} href={'https://github.com/jmaquarrie/landlord-evaluator/pull/'+pr.number} target="_blank" rel="noreferrer">PR #{pr.number}</a>)}
        <span>{new Date(item.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{showPage && item.context ? ` · ${item.context}` : ''}</span>
      </div>
      <TextBox value={body} onChange={(e) => setBody(e.target.value)} rows={4} aria-label="Feedback" autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}
        className="w-full resize-y" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {status==='uat' ? <div className="grid w-full gap-2">
          <Segmented label="Test result" value={result} onChange={setResult} options={[{value:'',label:'Pending'},{value:'pass',label:'Pass'},{value:'fail',label:'Fail'}]}/>
          <TextBox aria-label="UAT comments" className="w-full" rows={3} placeholder="Test comments or steps to reproduce" value={comment} onChange={e=>setComment(e.target.value)}/>
        </div> : <Segmented label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS.filter(o=>o.value!=='done' || status==='done')} />}
        <div className="ml-auto flex items-center gap-1">
          {confirm
            ? <Button variant="danger" onClick={remove} disabled={busy}>Confirm delete</Button>
            : <Button onClick={() => setConfirm(true)} disabled={busy}>Delete</Button>}
          <Button onClick={() => { setOpen(false); setConfirm(false); setBody(item.body); setStatus(item.status); }}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy || !body.trim()}>Save</Button>
        </div>
      </div>
      {error && <p className="mt-1 text-xs text-rose-700">{error}</p>}
    </li>
  );
}

/** The feedback panel, opened from Help or the search box. `route` is useRoute()'s parts. */
export default function FeedbackTab({ route }) {
  const session = useSession();
  const where = pageOf(route);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);
  const ready = session.status === 'ready' && session.isAdmin;

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setItems([]);
    api.get('/api/feedback', {page:where.page, sort:'created_at', dir:'asc'}, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setItems(rows); })
      .catch(() => {});
    return () => controller.abort();
  }, [ready, where.page]);
  useEffect(() => {
    if (!ready) return undefined;
    const onOpen = () => setOpen(true);
    window.addEventListener('nectar:feedback', onOpen);
    return () => window.removeEventListener('nectar:feedback', onOpen);
  }, [ready]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  if (!ready) return null;

  const add = async () => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true); setError(null);
    try {
      const row = await api.post('/api/feedback', {
        page: where.page, page_title: where.title, route: where.route,
        context: screenContext(where), body: text,
      });
      setItems((xs) => [...xs, row]);
      setDraft('');
    } catch (e) { setError(e.message); } finally { setBusy(false); input.current?.focus(); }
  };
  const openCount = items.filter((i) => i.status === 'open').length;

  return (
    <Fragment>
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-end bg-scrim/45 backdrop-blur-[1px] sm:pointer-events-none sm:block sm:bg-transparent sm:backdrop-blur-none no-print"
          onClick={() => setOpen(false)}
        >
          <section role="dialog" aria-label="Feedback on this page"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-elevated shadow-float sm:pointer-events-auto sm:fixed sm:right-3 sm:top-1/2 sm:max-h-[min(640px,calc(100dvh-24px))] sm:w-[360px] sm:-translate-y-1/2 sm:rounded-xl">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-display text-base font-semibold leading-snug text-ink">Feedback</p>
                <p className="truncate text-xs leading-snug text-muted">{where.title}</p>
              </div>
              <IconButton icon="close" label="Close feedback" onClick={() => setOpen(false)} />
            </header>
            <div className="flex min-h-0 flex-1 flex-col p-4 pb-safe sm:pb-4">
            <TextBox ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} aria-label="New feedback"
              placeholder="What should change here?"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add(); }}
              className="w-full resize-y" />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="hidden text-xs leading-snug text-muted sm:inline">Ctrl + Enter to save</span>
              <Button variant="primary" className="ml-auto" onClick={add} disabled={busy || !draft.trim()}>Add</Button>
            </div>
            {error && <p className="mt-1 text-xs text-rose-700">{error}</p>}
            <ul className="-mx-2 mt-3 min-h-0 flex-1 space-y-0.5 overflow-y-auto border-t border-line px-2 pt-2">
              {openCount === 0 && <li className="px-2 py-2 text-sm text-muted">Nothing on this page yet.</li>}
              {items.filter(it=>it.status==="open").map((it) => (
                <FeedbackItem key={it.id+it.updated_at} item={it}
                  onSaved={(row) => setItems((xs) => xs.map((x) => (x.id === row.id ? row : x)))}
                  onDeleted={(id) => setItems((xs) => xs.filter((x) => x.id !== id))} />
              ))}
            </ul>
            <a href="#/settings/enhancements" onClick={() => setOpen(false)} className="mt-3 text-xs font-medium leading-snug text-ink hover:underline">All feedback and download</a>
            </div>
          </section>
        </div>
      )}
    </Fragment>
  );
}

/** Settings > Enhancements: every item grouped by page, and the download for an AI agent. */
export function EnhancementsSettings() {
  const [progress,setProgress]=useState(null);
  useEffect(()=>{
    let active=true;
    const refresh=async()=>{
      if(document.hidden)return;
      const result=await api.get('/api/feedback/releases/open').catch(()=>({unavailable:true}));
      if(active)setProgress(result);
    };
    refresh();
    const timer=setInterval(refresh,60000);
    return ()=>{active=false;clearInterval(timer)};
  },[]);
  const [items, setItems] = useState(null);
  const [filter, setFilter] = useState('open');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    setItems(await api.get('/api/feedback', { sort: 'created_at', dir: 'asc', limit: 5000 }));
  }, []);
  useEffect(() => { load().catch(setError); }, [load]);
  const complete = async () => {
    const finish=filter==='uat';
    const ids = items.filter((i) => i.status === (finish?'uat':'open')).map((i) => i.id);
    if (!ids.length) return;
    if (!(await confirmDialog({
      title: finish ? 'Finish testing?' : 'Start testing?',
      message: finish ? 'Everything that passed moves to Done.' : 'All open items move to testing.',
      confirmLabel: finish ? 'Move to Done' : 'Ready for UAT',
      cancelLabel: 'Cancel',
      danger: false,
    }))) return;
    setBusy(true);
    setError(null);
    try {
      const { completed } = await api.post('/api/feedback/complete', { ids, stage:finish?'finish':'uat' });
      setMessage(completed + (finish?' completed.':' ready for testing.'));
      setFilter(finish?'done':'uat');
      await load();
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };

  const download = async (format) => {
    setError(null);
    try {
      const data = await api.get('/api/feedback/export', { format, status: filter === 'all' ? undefined : filter });
      const text = format === 'json' ? JSON.stringify(data, null, 2) : data;
      const url = URL.createObjectURL(new Blob([text], { type: format === 'json' ? 'application/json' : 'text/markdown' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `nectaros-enhancements-${todayIso()}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e); }
  };

  const shown = (items || []).filter((i) => filter === 'all' || i.status === filter);
  const groups = new Map();
  for (const i of shown) {
    if (!groups.has(i.page)) groups.set(i.page, { title: i.page_title, rows: [] });
    groups.get(i.page).rows.push(i);
  }
  const pages = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const count = (s) => (items || []).filter((i) => i.status === s).length;
  const update = (row) => setItems((xs) => xs.map((x) => (x.id === row.id ? row : x)));
  const drop = (id) => setItems((xs) => xs.filter((x) => x.id !== id));

  return (
    <div className="panel-inset">
      {progress?.unavailable&&<p className="p-3 text-xs">Could not check open GitHub changes. Feedback is still available.</p>}
      {progress?.pulls?.map(pr=><div key={pr.number} className="px-5 py-2 text-sm">
        <a className="text-brand" href={'https://github.com/jmaquarrie/landlord-evaluator/pull/'+pr.number} target="_blank" rel="noreferrer">In review · PR #{pr.number} · {pr.revision}</a>
        {' · '+pr.feedback.map(id=>'F-'+id).join(', ')}
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <Heading as="h2" size="title">Enhancements</Heading>
          <p className="text-sm text-muted">Feedback from every page. Export the selected status for review.</p>
        </div>
        <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto">
          <Button onClick={complete} disabled={busy || (filter==='uat' ? !count('uat') || shown.some(i=>i.uat_result!=='pass') : !count('open'))}>{filter==='uat'?'Move passed batch to Done':'Mark all ready for UAT'}</Button>
          <Button onClick={() => download('json')}>.json</Button>
          <Button variant="primary" onClick={() => download('md')}>Download .md</Button>
        </div>
      </div>
      <div className="px-5 py-4">
        <Segmented label="Show" value={filter} onChange={setFilter}
          options={[...STATUS_OPTIONS.map((o) => ({ ...o, label: `${o.label} ${count(o.value)}` })), { value: 'all', label: `All ${(items || []).length}` }]} />
        {error && <p className="mt-2 text-sm text-rose-700">{error.message}</p>}
        {message && <p role="status" className="mt-2 text-sm text-brand">{message}</p>}
        {!items && !error && <p className="mt-4 text-sm text-muted">Loading…</p>}
        {items && shown.length === 0 && <p className="mt-4 text-sm text-muted">Nothing here. Open Help on any page, then Feedback on this page.</p>}
        {pages.map((p) => (
          <div key={p} className="mt-5">
            <div className="mb-1 flex items-center gap-2 px-2">
              <a href={p.includes(':id') ? undefined : p} className={cx('text-sm font-semibold text-ink', !p.includes(':id') && 'hover:text-brand')}>{groups.get(p).title || p}</a>
              <span className="font-mono text-2xs text-muted">{p}</span>
            </div>
            <ul className="space-y-0.5">
              {groups.get(p).rows.map((it) => <FeedbackItem key={it.id+it.updated_at} item={it} showPage onSaved={update} onDeleted={drop} />)}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
