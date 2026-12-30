import { syncCalendar } from '../calendarSync.js';
// Lazy-loaded global search / command palette modal (extracted from App.jsx).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Glyph, Heading, IconButton, Input, TextButton, Tooltip, cx } from '../../components/ui.jsx';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { gbp } from '../../lib/format.js';
import { useLastSearch } from '../../lib/lastSearch.js';
import { menuIcon } from '../../lib/menuIcons.js';
import { SECTION_LINKS } from '../../lib/pageSections.js';
import { SECTION_BARS } from '../../lib/sectionNav.js';
import { settingsGroups } from '../../lib/settingsMenu.js';
import { navigate } from '../../router.js';
import { useStore } from '../../state/store.jsx';
import { api, openFile, useLoad } from '../api.js';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';

const QUICK_VIEW_LABELS = {
  address: 'Address', postcode: 'Postcode', stage: 'Stage', company: 'Company', phone: 'Phone',
  email: 'Email', status: 'Status', strategy: 'Strategy', from_address: 'From', body_text: 'Message',
  notes: 'Notes', acquired_on: 'Acquired', purchase_price: 'Purchase price', askingPrice: 'Asking price', rent: 'Rent',
};
const QUICK_VIEW_MONEY = new Set(['purchase_price', 'askingPrice', 'rent']);
const formatQuickValue = (k, v) => {
  if (QUICK_VIEW_MONEY.has(k) && Number.isFinite(Number(v))) return gbp(Number(v));
  if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return dayMonth(String(v));
  return String(v);
};

function QuickView({item,close,go}) {
  const [kind,id]=item.path.slice(1).split('/');
  const {deals}=useStore();
  const source={property:'properties',contact:'contacts',company:'companies',project:'projects',email:'email'};
  const result=useLoad(()=>kind==='deal'?Promise.resolve(deals.find(d=>d.id===id)):api.get('/api/'+source[kind]+'/'+id),item.path);
  const r=result.data?.email&&kind==='email'?result.data.email:result.data;
  useEffect(()=>{
    const dismiss=e=>{if(e.key==='Escape')close();};
    window.addEventListener('keydown',dismiss);
    return ()=>window.removeEventListener('keydown',dismiss);
  },[close]);
  return <div className="anim-fade fixed inset-0 z-[100] flex justify-end bg-scrim/35 backdrop-blur-[1px] no-print" onClick={close}>
    <aside role="dialog" aria-label="Quick view" className="anim-drawer-right flex h-[100dvh] w-full max-w-md flex-col border-l border-line bg-elevated shadow-float outline-none" onClick={e=>e.stopPropagation()}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 pt-safe">
        <div className="min-w-0">
          <p className="text-xs font-medium capitalize leading-snug text-muted">{kind}</p>
          <Heading as="h2" size="title" className="truncate">{item.title}</Heading>
        </div>
        <IconButton label="Close" autoFocus onClick={close} />
      </header>
      <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
        {result.loading ? <p className="text-sm text-muted">Loading…</p> : result.error ? <p className="text-sm text-rose-700">Could not load this record.</p> : r && Object.entries(r).filter(([k,v])=>v&&typeof v!=='object'&&k in QUICK_VIEW_LABELS).map(([k,v])=>
          <div className="border-t border-line pt-2 first:border-t-0 first:pt-0" key={k}>
            <div className="text-xs font-medium leading-snug text-muted">{QUICK_VIEW_LABELS[k]}</div>
            <div className="mt-0.5 break-words text-sm leading-snug text-ink">{formatQuickValue(k, v)}</div>
          </div>)}
      </div>
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-paper/50 px-4 py-2.5 pb-safe sm:py-2.5">
        <Button onClick={close}>Close</Button>
        <Button variant="primary" onClick={()=>go(item.path)}>Open record</Button>
      </footer>
    </aside>
  </div>;
}

const GROUP_TONE = {
  Contacts: 'bg-emerald-50 text-emerald-700', Companies: 'bg-emerald-50 text-emerald-700', Properties: 'bg-sky-50 text-sky-800', Deals: 'bg-sky-50 text-sky-800',
  Create: 'bg-amber-50 text-amber-800', Actions: 'bg-amber-50 text-amber-800', Do: 'bg-amber-50 text-amber-800', Ask: 'bg-violet-50 text-violet-800',
};
const GROUP_ICON = {
  Create: 'add',
  Actions: 'add',
  Do: 'add',
  Ask: 'ai',
  Pages: 'right',
  Contacts: 'people',
  Companies: 'people',
  Properties: 'home',
  Deals: 'home',
  Projects: 'file',
  Tasks: 'check',
  Opportunities: 'star',
  'Emails and documents': 'file',
};

export default function RecordSearchModal({ open, onClose, nav, quickCreateItems, createHints, offers, onOpenAdvanced }) {
  const [preview, setPreview] = useState(null);
  const kept = useLastSearch();
  const session = useSession();
  const { deals } = useStore();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState({ contacts: [], properties: [] });
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const [cursor, setCursor] = useState(-1);
  const queryText = q.trim();
  const term = queryText.toLowerCase();
  const listId = 'command-palette-results';
  useDialogFocus(panelRef, Boolean(open && !preview));

  useEffect(() => {
    if (open) {
      const t = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(t);
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    setCursor(-1);
    if (!open || term.length < 2 || session.status !== 'ready') {
      setHits({ contacts: [], properties: [] });
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setHits({ contacts: [], properties: [], loading: true });
    const timer = setTimeout(async () => {
      const query = { q: queryText, limit: 5 };
      const scoped = session.entity ? { ...query, entity_id: session.entity.id } : query;
      const results = await Promise.allSettled([
        session.canOpen('contacts') ? api.get('/api/contacts', query, signal) : [],
        session.canOpen('companies') ? api.get('/api/companies', query, signal) : [],
        session.canOpen('portfolio') ? api.get('/api/properties', scoped, signal) : [],
        session.canOpen('projects') ? api.get('/api/projects', scoped, signal) : [],
        session.canOpen('projects') ? api.get('/api/tasks', query, signal) : [],
        session.isOwner ? api.get('/api/investor/search', { q: queryText }, signal) : [],
      ]);
      if (signal.aborted) return;
      const [contacts, companies, properties, projects, tasks, more] = results.map((r) => r.value || []);
      setHits({ contacts, companies, properties, projects, tasks, more, partial: results.some((r) => r.status === 'rejected') });
    }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [queryText, open, session.status, session.entityId, session.isOwner, session.canOpen]);

  useEffect(() => {
    if (cursor >= 0) document.getElementById(`${listId}-${cursor}`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const dealHits = term.length >= 2 && session.canOpen('deals') ? deals.filter((d) => [d.address, d.postcode].some((x) => x?.toLowerCase().includes(term))).slice(0, 5) : [];
  const closePalette = () => {
    setQ('');
    setCursor(-1);
    onClose?.();
  };
  const go = (path, item) => {
    setPreview(null);
    closePalette();
    if (item?.googleId) window.open(`https://drive.google.com/file/d/${item.googleId}/view`, '_blank', 'noopener');
    else if (path.startsWith('file/')) openFile(`/api/attachments/${path}`);
    else navigate(path);
  };
  const [actionMsg, setActionMsg] = useState(null);
  const runCalendarSync = async () => {
    setActionMsg('Refreshing calendars…');
    try {
      const r = await syncCalendar('inbound');
      setActionMsg(r?.asked ? 'n8n is reading your calendars.' : r?.google ? 'Google is read every 15 minutes. Add the Sync now address in Calendar sync to do it on demand.' : r?.skipped ? 'Set up Google in Calendar, Calendar sync first.' : 'Calendars synced.');
    } catch (err) {
      setActionMsg(err?.message || 'Could not refresh calendars.');
    }
    setTimeout(() => setActionMsg(null), 3500);
  };
  const createActions = quickCreateItems
    .map(({ label, href, ...item }) => ({ ...item, id: `new-${item.id}`, title: label, sub: createHints[item.id], path: href.slice(1), action: true }))
    .filter((a) => offers(session, a));
  const otherActions = [
    { id: 'act-sync-cal', title: 'Refresh calendars', sub: 'Read your Google calendars again', onSelect: runCalendarSync, nav: 'viewings', ownerOnly: true, action: true },
    { id: 'act-ai-agents', title: 'Configure AI agents', sub: 'Settings › Agents', path: '/settings/agents', admin: true, action: true },
    { id: 'act-telegram', title: 'Open Telegram approvals', sub: 'Settings › Recipes & calls', path: '/settings/recipes?card=Providers%20%26%20Vapi%20%2B%20Twilio%20setup', admin: true, action: true },
    { id: 'act-documents', title: 'Search inside documents', sub: 'Ask a question about your files', path: '/ask', nav: 'ask', action: true },
    { id: 'act-feedback', title: 'Give feedback on this page', sub: 'Saved for the next round of changes', onSelect: () => window.dispatchEvent(new Event('nectar:feedback')), admin: true, action: true },
    { id: 'act-toggle-sidebar', title: 'Toggle sidebar', sub: 'Press [ anytime', onSelect: () => window.dispatchEvent(new Event('nectar:toggle-sidebar')), action: true },
    { id: 'act-shortcuts', title: 'Show keyboard shortcuts', sub: 'Press ? anytime', onSelect: () => window.dispatchEvent(new Event('nectar:shortcuts')), action: true },
  ].filter((a) => offers(session, a));
  const quickActions = [...createActions, ...otherActions];
  const matchedActions = term.length < 2
    ? quickActions
    : quickActions.filter((a) => `${a.title} ${a.sub || ''}`.toLowerCase().includes(term));
  // What you might want to do with the person or property found, without opening it first.
  const [person, home] = [hits.contacts?.[0], hits.properties?.[0]];
  const forRecord = [
    person?.email && session.canOpen('email') && { id: 'do-email', title: `Email ${person.name}`, path: `/contact/${person.id}?new=email`, action: true },
    home && session.canOpen('projects') && session.canWrite(home.entity_id) && { id: 'do-project', title: `Start a project at ${home.name}`, path: `/tasks?new=project&property=${encodeURIComponent(home.id)}&entity=${encodeURIComponent(home.entity_id || '')}`, action: true },
  ].filter(Boolean);
  // Anything typed can also be asked, or looked for inside documents. A question goes first, so Enter asks it.
  const canAsk = session.status === 'ready' && session.isOwner && session.canOpen('chat') && !window.location.hash.startsWith('#/chat');
  const ask = term.length < 2 ? [] : [
    canAsk && { id: 'ask-ai', title: `Ask “${queryText}”`, sub: 'The assistant answers in a new chat', onSelect: () => window.dispatchEvent(new CustomEvent('nectar:ask', { detail: queryText })), action: true },
    session.canOpen('ask') && { id: 'ask-documents', title: `Look inside your documents for “${queryText}”`, path: `/ask?q=${encodeURIComponent(queryText)}`, action: true },
  ].filter(Boolean);
  const isQuestion = queryText.endsWith('?') || (/^(what|who|when|where|why|how|which|should|can|could|is|are|do|does|did|will)\b/i.test(queryText) && queryText.split(/\s+/).length > 2);

  const sectionBarPages = SECTION_BARS.flatMap((bar) => bar.tabs.flatMap((tab) => (
    session.canOpen(tab.id)
      ? tab.pages.map((p) => ({ id: `bar:${bar.key}:${p.href}`, title: p.label, sub: bar.title, path: p.href.slice(1), page: true }))
      : []
  )));
  const rawPages = term.length < 2 ? [] : [
    ...nav.filter((n) => session.canOpen(n.id) && n.label.toLowerCase().includes(term)).map((n) => ({ ...n, title: n.label, path: n.href.slice(1), page: true })),
    ...sectionBarPages.filter((p) => p.title.toLowerCase().includes(term)),
    ...SECTION_LINKS.filter((s) => session.canOpen(s.nav) && s.title.toLowerCase().includes(term)).map((s) => ({ ...s, page: true })),
    ...settingsGroups(session.isAdmin).flatMap((g) => g.items).filter((s) => s.label.toLowerCase().includes(term)).map((s) => ({ id: `settings:${s.id}`, title: s.label, sub: 'Settings', path: `/settings/${s.id}`, page: true })),
  ];
  const seenPaths = new Set();
  const pages = rawPages.filter((p) => {
    const key = p.path;
    if (seenPaths.has(key)) return false;
    seenPaths.add(key);
    return true;
  });
  const groups = [
    { label: 'Ask', rows: isQuestion ? ask : [] },
    { label: 'Create', rows: term.length < 2 ? createActions : [] },
    { label: 'Actions', rows: term.length < 2 ? otherActions : [] },
    { label: 'Pages', rows: pages },
    // People and records come before anything found inside emails and documents (F-449).
    { label: 'Contacts', rows: (hits.contacts || []).map((c) => ({ id: c.id, title: c.name, sub: [c.kind, c.company].filter(Boolean).join(' · '), path: `/contact/${c.id}` })) },
    { label: 'Companies', rows: (hits.companies || []).map((c) => ({ id: c.id, title: c.name, sub: c.kind, path: `/company/${c.id}` })) },
    { label: 'Properties', rows: (hits.properties || []).map((p) => ({ id: p.id, title: p.name, sub: p.postcode, path: `/property/${p.id}` })) },
    { label: 'Deals', rows: dealHits.map((d) => ({ id: d.id, title: d.address, sub: [d.postcode, d.stage].filter(Boolean).join(' · '), path: `/deal/${d.id}` })) },
    { label: 'Projects', rows: (hits.projects || []).map((p) => ({ id: p.id, title: p.name, path: `/project/${p.id}` })) },
    { label: 'Tasks', rows: (hits.tasks || []).map((t) => ({ id: t.id, title: t.name, sub: t.due_on ? dayMonth(t.due_on) : undefined, path: `/project/${t.project_id}?task=${encodeURIComponent(t.id)}` })) },
    { label: 'Do', rows: term.length < 2 ? [] : [...forRecord, ...matchedActions] },
    { label: 'Opportunities', rows: (hits.more || []).filter((r) => r.kind === 'inbox') },
    { label: 'Emails and documents', rows: (hits.more || []).filter((r) => r.kind !== 'inbox').map((r) => ({ ...r, path: r.path || `file/${r.id}` })) },
    { label: 'Ask', rows: isQuestion ? [] : ask },
  ].filter((g) => g.rows.length);
  const results = groups.flatMap((g) => g.rows);
  const positions = new Map(results.map((r, i) => [r, i]));
  const pick = (r) => {
    if (!r) return;
    if (r.onSelect) {
      closePalette();
      r.onSelect();
      return;
    }
    go(r.path, r);
  };
  function handleKey(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    if (e.key === 'Enter' && open) {
      const choice = results[Math.max(0, cursor)];
      if (choice) pick(choice);
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && results.length) {
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setCursor((Math.max(cursor, delta === 1 ? -1 : 0) + delta + results.length) % results.length);
    }
  }
  return (
    <>
      {preview && <QuickView item={preview} close={() => setPreview(null)} go={go} />}
      {actionMsg && !open && (
        <div role="status" className="panel-pop anim-toast fixed bottom-5 right-5 z-[120] border border-brand/20 bg-elevated px-3 py-2 text-xs font-medium text-brand">
          {actionMsg}
        </div>
      )}
      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="anim-fade fixed inset-0 z-[110] flex items-start justify-center bg-scrim/45 px-3 pt-[10vh] backdrop-blur-sm no-print"
          onClick={closePalette}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Search and commands"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="panel-pop anim-pop flex w-full max-w-xl flex-col overflow-hidden border border-line outline-none"
          >
            <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
              <Glyph name="search" className="h-4 w-4 shrink-0 text-muted" />
              <Input
                ref={inputRef}
                look="bare"
                type="search"
                value={q}
                placeholder="Find, do or ask anything"
                aria-label="Search everything"
                autoFocus
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={handleKey}
                className="min-w-0 flex-1 bg-transparent text-sm text-ink !shadow-none !outline-none !ring-0 placeholder:text-muted"
              />
              <Tooltip content={kept ? 'Back to your search' : 'Advanced search'} side="bottom">
                <button
                  type="button"
                  aria-label={kept ? 'Back to your search' : 'Advanced search'}
                  onClick={() => { closePalette(); onOpenAdvanced(q); }}
                  className={cx(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition',
                    kept ? 'bg-brand-bright text-onbright hover:brightness-95' : 'text-muted hover:bg-paper hover:text-ink',
                  )}
                >
                  <Glyph name="filter" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <IconButton icon="close" label="Close search" onClick={closePalette} />
            </div>
            {actionMsg && (
              <div role="status" className="border-b border-line bg-brand-soft px-4 py-1.5 text-xs font-medium leading-snug text-brand">
                {actionMsg}
              </div>
            )}
            <span className="sr-only" role="status">{results[cursor]?.title}</span>
            <div className="max-h-[min(440px,56dvh)] overflow-y-auto overscroll-contain py-1.5">
              {hits.loading && <p className="px-4 py-2 text-xs text-muted">Searching…</p>}
              {hits.partial && <p role="status" className="px-4 py-2 text-xs text-amber-800">Some results could not be loaded.</p>}
              {groups.map((g) => (
                <div key={g.label} className="pb-1">
                  <div className="flex items-center gap-1.5 px-4 pb-1 pt-2 text-xs font-medium leading-snug text-muted">
                    <span>{g.label}</span>
                  </div>
                  {g.rows.map((r) => {
                    const activeRow = results[cursor] === r;
                    return (
                      <div key={(r.path || '') + r.id} className="flex items-center px-2">
                        <button
                          type="button"
                          id={`${listId}-${positions.get(r)}`}
                          onClick={() => pick(r)}
                          onMouseEnter={() => setCursor(positions.get(r))}
                          className={cx(
                            'flex min-h-[38px] min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-lg px-2 py-1.5 text-left transition',
                            activeRow ? 'bg-paper' : 'hover:bg-paper',
                          )}
                        >
                          <span aria-hidden="true" className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4', GROUP_TONE[g.label] || 'bg-paper text-ink/70')}>
                            {r.icon && r.action ? r.icon : <Glyph name={r.action && g.label === 'Do' ? menuIcon(r.title) : GROUP_ICON[g.label] || 'right'} />}
                          </span>
                          <span className="max-w-full shrink-0 truncate text-sm font-medium leading-snug text-ink max-sm:max-w-[60%]">{r.title}</span>
                          {r.sub && <span className="min-w-0 flex-1 truncate text-xs leading-snug text-muted">{r.sub}</span>}
                          {activeRow && <span className="ml-auto hidden shrink-0 pl-2 text-2xs text-muted sm:inline">Enter</span>}
                        </button>
                        {!r.page && !r.action && r.path && !r.path.startsWith('file/') && g.label !== 'Tasks' && r.kind !== 'inbox' && (
                          <TextButton className="px-2.5" onClick={() => { closePalette(); setPreview(r); }}>Preview</TextButton>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
              {term.length >= 2 && !hits.loading && !hits.partial && !isQuestion && groups.every((g) => g.label === 'Ask') && (
                <div className="px-4 py-6 text-center text-sm text-muted">
                  No matches.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/50 px-4 py-2 text-xs leading-snug text-muted">
              <div className="flex items-center gap-3">
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">↑↓</kbd>Navigate</span>
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">↵</kbd>Open</span>
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">Esc</kbd>Close</span>
              </div>
              <TextButton onClick={() => { closePalette(); onOpenAdvanced(q); }}>
                {kept ? 'Back to your search' : 'Advanced search'}
              </TextButton>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
