import MaestroPortrait from '../components/MaestroPortrait.jsx';
import { watchFallback } from '../refreshFallback.js';
import { Automations, FocusFigures, FocusHeader, Health, Schedule, ScheduleList } from '../components/TodayFocus.jsx';
import HiddenReports from '../components/HiddenReports.jsx';
import { calendarDay, todaySchedule } from '../../lib/calendar.js';
import { FocusReport } from '../components/ResizeCorner.jsx';
import { reportSize } from '../../lib/reportWidths.js';
import { NoReportMenu } from '../components/ReportMenu.jsx';
import LinkedText from '../components/LinkedText.jsx';
import { createContext,lazy,Suspense,useContext,useEffect,useState } from 'react';
import { Button, Card as BaseCard, Tag, cx, TextButton, Heading, Caret, TodayCardFold } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { inWorkspace } from '../../lib/workspaceFocus.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, ErrorNotice, Loading, PageHeader, SkeletonCards, SkeletonStats } from '../components.jsx';
import { dayMonth, dueLabel } from '../format.js';
import { money } from '../fields.js';
import { isInactiveDeal } from '../../lib/defaults.js';
import { useResearchSummary } from '../research.js';

import DailyBrief from '../components/DailyBrief.jsx';
import TodayGrid from '../components/TodayGrid.jsx';
import { PROFIT_THIS_MONTH, boxById, canShowBox } from '../../lib/todayBoxes.js';
import { useVersion } from '../useVersion.js';
import { cardsInOrder } from '../../lib/todayCards.js';
import { useTodayCards } from '../useTodayCards.js';
const BusinessBriefing = lazy(() => import('../components/BusinessBriefing.jsx'));
const MaestroWork = lazy(()=>import('../components/MaestroWork.jsx'));
const TodayReport = lazy(() => import('../components/TodayReport.jsx'));
// The approvals strip loads after the first paint, not before it.
const PendingApprovalsStrip = lazy(() => import('../components/CallsInbox.jsx').then((m) => ({ default: m.PendingApprovalsStrip })));

const DayContext=createContext(null);
function TodayLayout({children}) {
  const cards=useTodayCards();
  const [day,setDay]=useState(()=>calendarDay(Date.now()));
  useEffect(()=>{
    const timer=setInterval(()=>setDay(calendarDay(Date.now())),15000);
    return ()=>clearInterval(timer);
  },[]);
  // Everything stays as you left it, day after day (F-373).
  return <DayContext.Provider value={{...cards,hidden:cards.folded,toggle:cards.toggleFold,day}}><ErrorNotice error={cards.error}/>{children}</DayContext.Provider>;
}
function Card({section,title,subtitle,children,actions,className,...props}){
  const {hidden,toggle}=useContext(DayContext);
  const id=section||title;
  const closed=hidden.includes(id);
  return <BaseCard {...props} className={cx(className,!closed && 'h-full')} collapsed={closed} onHeaderClick={e=>{if(!e.target.closest('a,button,input,select')) toggle(id);}} actions={!closed && actions} subtitle={!closed && subtitle}
    title={<button type="button" aria-expanded={!closed} className="flex min-h-6 w-full items-center gap-2 text-left" onClick={()=>toggle(id)}>
      <span className="flex w-4 shrink-0 items-center justify-center"><Caret open={!closed} /></span>{title}</button>}>
    {!closed && children}
  </BaseCard>;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function TodayPage() {
  const session = useSession();
  const name = session.me?.user?.name?.split(' ')[0];
  const version = useVersion();
  const allPriorities=window.location.hash.split('?')[0]==='#/today/priorities';
  const ready = session.status === 'ready';
  if(ready&&session.isAdmin&&window.location.hash.split('?')[0]==='#/today/maestro')return <MaestroWork/>;
  const date = new Date().toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <div className="mx-auto max-w-[1180px]">
      {ready ? <FocusHeader date={date} welcome={name ? greeting()+", "+name : greeting()} /> : <PageHeader
        eyebrow={`${date}${session.entity ? ` · ${session.entity.name}` : ''}`}
        title={`${greeting()}${name ? `, ${name}` : ''}.`}
        actions={<>{version && <span className="mt-4 block text-xs tabular-nums text-muted lg:hidden">v{version}</span>}
</>}
      />}
      </div>
      {session.status === 'ready' ? <TodayLayout><Dashboard allPriorities={allPriorities} /></TodayLayout> : (
        <div className="space-y-2.5">
          <OfflineDealSummary />
          {session.status === 'loading' ? <Loading /> : <ConnectPanel />}
        </div>
      )}
    </>
  );
}

/** The figures share one box, split by thin lines, like `FigureRow` on every other page. */
const KpiRow = ({ children }) => <div className="panel overflow-hidden"><div className="-ml-px -mt-px flex flex-wrap">{children}</div></div>;

function KpiLink({ href, label, value, hint }) {
  return <a href={href} className="min-w-0 grow basis-[40%] border-l border-t border-line bg-surface px-3 py-2 hover:bg-paper sm:basis-1/4">
    <span className="block text-xs text-muted">{label}</span>
    <span className="block font-display text-xl font-semibold tabular-nums">{value}</span>
    <span className="block text-xs text-muted">{hint}</span>
  </a>;
}

const RUN_STATUS = {
  running: ['Running', 'accent'], waiting: ['Waiting', 'warning'], awaiting_approval: ['Needs your approval', 'warning'], paused: ['Paused', 'neutral'],
  completed: ['Finished', 'success'], failed: ['Failed', 'danger'], cancelled: ['Cancelled', 'neutral'], expired: ['Ran out of time', 'danger'],
};

function RunSteps({ title, steps }) {
  if (!steps.length) return null;
  return (
    <div>
      <Heading size="label" className="mb-0.5">{title}</Heading>
      <ul className="space-y-1">
        {steps.map((s) => (
          <li key={s.key} className="break-words text-xs text-muted">
            {s.name && <span className={cx('font-medium', s.failed ? 'text-rose-700' : 'text-ink')}>{s.name}{s.text ? ': ' : ''}</span>}
            {s.text && <LinkedText>{s.text}</LinkedText>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One recipe that ran: its status, and on opening it what happened, what comes next and any note it left. */
function RunRow({ run, notices, busy, onClear }) {
  const [open, setOpen] = useState(false);
  const [label, tone] = RUN_STATUS[run.status] || [run.status, 'neutral'];
  return (
    <li className="py-1.5 first:pt-0 last:pb-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[44px] w-full items-center gap-2 text-left">
        <Caret open={open} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{run.recipe_name}</span>
          <span className="block truncate text-2xs text-muted">{[dayMonth(run.started_at), run.property_name].filter(Boolean).join(' · ')}</span>
        </span>
        <Tag tone={tone} className="shrink-0">{label}</Tag>
      </button>
      {open && (
        <div className="space-y-2 pb-1 pl-5">
          <NoticeList notices={notices} busy={busy} onClear={onClear} />
          <RunSteps title="What happened" steps={run.done} />
          <RunSteps title="Coming up" steps={run.next} />
          {!run.done.length && !run.next.length && <p className="text-xs text-muted">No steps have run yet.</p>}
          <TextButton href={`#/recipes/runs/${encodeURIComponent(run.id)}`}>Open this run</TextButton>
        </div>
      )}
    </li>
  );
}

// Notes a recipe step put on Today. Each stays until it is cleared.
function NoticeList({ notices, busy, onClear }) {
  if (!notices.length) return null;
  return (
    <ul className="divide-y divide-line">
      {notices.map((n) => (
        <li key={n.id} className="flex items-start justify-between gap-2.5 py-1.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium text-ink">{n.title}</span>
            {n.message && <p className="whitespace-pre-line break-words text-xs text-muted"><LinkedText>{n.message}</LinkedText></p>}
            {n.next?.length > 0 && <RunSteps title="Next step" steps={n.next.slice(0, 1)} />}
            {n.run_id && <TextButton href={'#/recipes/runs/' + encodeURIComponent(n.run_id)}>Review run and next steps</TextButton>}
            {n.call_id && <TextButton href={`#/calls/${encodeURIComponent(n.call_id)}`}>Open the call</TextButton>}
          </div>
          <Button disabled={busy === n.id} aria-label={`Clear ${n.title}`} onClick={() => onClear(n.id)}>Clear</Button>
        </li>
      ))}
    </ul>
  );
}

/** The last five recipes to run (F-379), what came of single AI calls (F-566), and notes left by older runs. */
function RecipeRuns({ runs, notices, onCleared, prominent = false }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  if (!runs.length && !notices.length) return null;
  const clear = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/api/today-notices/${encodeURIComponent(id)}/dismiss`);
      onCleared(id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  if (prominent) return <>
    <Heading as="h2">Automation notices</Heading>
    <ErrorNotice error={error} />
    <NoticeList notices={notices} busy={busy} onClear={clear} />
  </>;
  const shown = new Set(runs.map((r) => r.id));
  const loose = notices.filter((n) => !shown.has(n.run_id));
  return (
    <Card section="From your recipes" title="From your recipes and calls" actions={<TextButton href="#/recipes/runs">All runs</TextButton>}>
      <ErrorNotice error={error} />
      {runs.length > 0 && (
        <ul className="divide-y divide-line">
          {runs.map((r) => <RunRow key={r.id} run={r} notices={notices.filter((n) => n.run_id === r.id)} busy={busy} onClear={clear} />)}
        </ul>
      )}
      {loose.length > 0 && <div className={cx(runs.length > 0 && 'mt-2 border-t border-line pt-2')}><NoticeList notices={loose} busy={busy} onClear={clear} /></div>}
    </Card>
  );
}

function DueRow({ i }) {
  return (
    <li>
      <a href={i.href} className="group -mx-1 flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-1 py-2.5 transition hover:bg-paper/60">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cx(
              'h-2 w-2 shrink-0 rounded-full',
              i.tone === 'danger' ? 'bg-rose-500' : i.tone === 'warning' ? 'bg-amber-500' : i.tone === 'accent' ? 'bg-brand' : 'bg-line',
            )}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium leading-snug text-ink group-hover:text-brand">{i.title}</span>
            {i.detail && <span className="block truncate text-xs leading-snug text-muted">{i.detail}</span>}
          </span>
        </span>
        <Tag tone={i.tone} className="shrink-0 tabular-nums">{i.badge || (i.due_on ? dueLabel(i.due_on) : i.type === 'agent_watch' ? 'to ask' : 'missing')}</Tag>
      </a>
    </li>
  );
}

/** One card for the week ahead: tasks and due dates on the left, calendar entries on the right (F-267). */
const SHOWN = 5;

/** A short list with the rest behind "Show all". */
function ShortList({ items, empty, children }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-line">{(all ? items : items.slice(0, SHOWN)).map(children)}</ul>
      {items.length > SHOWN && <TextButton onClick={() => setAll((v) => !v)} className="mt-2">{all ? 'Show less' : `Show all (${items.length})`}</TextButton>}
    </>
  );
}

function TasksCard({ items, all }) {
  return (
    <Card section="Coming up" title={all ? 'Tasks' : 'Coming up'} actions={all && <TextButton href="#/tasks">All tasks</TextButton>}>
      <ShortList items={items} empty="Nothing due soon.">{(i) => <DueRow key={i.key} i={i} />}</ShortList>
    </Card>
  );
}

const CAL_DOT = { Tasks: 'bg-emerald-600', Viewings: 'bg-brand', Synced: 'bg-indigo-500', Manual: 'bg-sky-600' };

function CalendarCard({ entries, day }) {
  return (
    <Card section="Calendar" title="Calendar" actions={<TextButton href="#/viewings">Open calendar</TextButton>}>
      <ScheduleList entries={entries} day={day} dots={CAL_DOT} />
    </Card>
  );
}

function OfflineDealSummary() {
  const { deals, settings } = useStore();
  const active = deals.filter((d) => !isInactiveDeal(d, settings)).length;
  return (
    <KpiRow>
      <KpiLink href="#/deals" label="Active deals" value={String(active)} hint="Open pipeline" />
      <KpiLink href="#/deal-inbox" label="Opportunities" value="—" hint="Connect server" />
      <KpiLink href="#/tasks" label="Projects & tasks" value="—" hint="Connect server" />
      <KpiLink href="#/portfolio" label="Portfolio" value="—" hint="Connect server" />
    </KpiRow>
  );
}

function Dashboard({ allPriorities }) {
  const [expanded, setExpanded] = useState(false);
  const cards=useContext(DayContext);
  const {day}=cards;
  const session = useSession();
  const { deals, settings } = useStore();
  const inFocus = id => inWorkspace(session.preferences?.workspaceFocus, id);
  const [maestroExpanded, setMaestroExpanded] = useState(false);
  const daily=useLoad(()=>session.isOwner?api.get('/api/maestro/brief'):null,session.isOwner&&'today-maestro-'+day);
  const snapshot=daily.data?.snapshot;
  const headline=snapshot?.created_at&&calendarDay(Date.parse(snapshot.created_at))===day&&!session.entity&&!session.property
    ? (snapshot.headline?.trim() || snapshot.summary?.trim().split(/(?<=[.!?])\s+/)[0] || '') : '';
  const reviewAllowed = session.isOwner && session.can('finance');
  const health = reviewAllowed && inFocus('finance');
  const showBriefing = health;
  const showFigures = !cards.removed.includes('figures');
  const researchSummary = useResearchSummary(showFigures && inFocus('deal-inbox') && session.canOpen('deal-inbox'));
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const review = useLoad(()=>reviewAllowed ? api.get('/api/invoicing/review',filter) : null, reviewAllowed && 'review-'+JSON.stringify([filter,day]));
  useEffect(()=>{
    if (!reviewAllowed) return;
    const refresh=()=>review.reload();
    window.addEventListener('focus',refresh);
    window.addEventListener('nectar:today',refresh);
    window.addEventListener('nectar:approvals',refresh);
    const timer=setInterval(refresh,60000);
    return ()=>{clearInterval(timer);window.removeEventListener('nectar:approvals',refresh);window.removeEventListener('focus',refresh);window.removeEventListener('nectar:today',refresh);};
  },[reviewAllowed,review.reload]);
  const briefing = useLoad(() => showBriefing ? api.get('/api/today/briefing', filter) : null,
    showBriefing && `today-briefing-${JSON.stringify([filter, day])}`, { remember: true });
  useEffect(() => {
    if (!showBriefing) return;
    window.addEventListener('nectar:today', briefing.reload);
    return () => window.removeEventListener('nectar:today', briefing.reload);
  }, [showBriefing, briefing.reload]);
  // One request answers the whole screen; the server decides what needs attention (attention.js).
  const data = useLoad(() => api.get('/api/today', { ...filter, view: 'focus' }), `today-${JSON.stringify([filter, day, 'focus'])}`, { remember: true });
  const boxIds = cards.boxes.filter((id) => boxById(id) && canShowBox(session, boxById(id)));
  // Reuse Performance's scoped snapshot. Only request a separate profit tile without a briefing.
  const useBriefProfit = showBriefing && !briefing.error && (!briefing.data || 'profit' in briefing.data);
  const figureIds = !inFocus('finance') ? boxIds : useBriefProfit ? boxIds.filter(id => id !== 'tenancies:rent') : [PROFIT_THIS_MONTH, ...boxIds];
  const figures = useLoad(() => showFigures && figureIds.length ? api.get('/api/today/boxes', { ...filter, ids: figureIds.join(',') }) : null, showFigures && `today-boxes-${JSON.stringify([filter, day, figureIds])}`);
  useEffect(()=>{
    const refresh = () => { if(!document.hidden) { data.reload(); figures.reload(); window.dispatchEvent(new Event('nectar:today')); } };
    window.addEventListener('focus',refresh);
    const stop = watchFallback(refresh);
    return ()=>{window.removeEventListener('focus',refresh);stop();};
  },[data.reload,figures.reload]);

  if (data.loading && !data.data) return <div className="space-y-4"><SkeletonStats count={4} /><SkeletonCards count={3} /></div>;
  if (!data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { items, work, emails, runs, notices, waiting, recent = [] } = data.data;

  const urgent = items.filter(i => i.alert && (i.type !== 'task_due' || ['urgent','high'].includes(i.priority)));
  const attention = [
    ...emails.map((e) => ({ key: `mail${e.id}`, title: e.subject || e.from_address, detail: e.attention_reason || e.from_name || e.from_address, badge: 'Email', href: `#/email/${encodeURIComponent(e.id)}`, tone: 'warning' })),
    ...runs.map((r) => ({ key: `run${r.id}`, title: r.recipe_name || 'Recipe', detail: r.summary || 'Awaiting review', badge: 'Recipe', href: `#/recipes/runs/${encodeURIComponent(r.id)}`, tone: 'warning' })),
    ...urgent,
  ];
  const noticePanel = entries => entries.length > 0 && <section aria-label="Automation notices" className="rounded-xl border-2 border-brand bg-brand-soft p-3">
    <RecipeRuns prominent runs={[]} notices={entries.map(n => ({ ...n, next: recent.find(r => r.id === n.run_id)?.next }))} onCleared={id => data.setData(d => ({ ...d, notices: d.notices.filter(n => n.id !== id) }))} />
  </section>;
  const alerts=noticePanel(notices.filter(n=>!n.as_priority));
  const flagged = noticePanel(notices.filter(n=>n.as_priority));
  const priorities = (flagged || review.error || review.data?.drafts?.length) ? <>
    {flagged}<ErrorNotice error={review.error} onRetry={review.reload}/>
    {review.data?.drafts?.map(d=><a key={d.id} className="block rounded-xl border border-line bg-surface p-3 text-sm" href={'#/invoice/'+d.id}>{d.repeat_error || 'Review repeating invoice draft'} · {d.to_name} · {d.dated_on}</a>)}
  </> : null;
  const activeDeals = deals.filter((d) => !isInactiveDeal(d, settings)).length;
  const newListingsCount = researchSummary.data?.newCount || 0;
  const profit = useBriefProfit ? briefing.data?.profit : figures.data?.[PROFIT_THIS_MONTH];
  const coming = todaySchedule(work, day);

  const tiles = [
    { page: 'deal-inbox', label: 'Opportunities to review', name: 'New opportunities', href: '#/deal-inbox?status=new', value: researchSummary.data ? newListingsCount.toLocaleString('en-GB') : '—', tone: newListingsCount > 0 ? 'accent' : 'neutral',
      hint: researchSummary.error ? 'Couldn’t load' : 'Not looked at yet' },
    { page: 'finance', label: 'Profit this month', href: `#/finance/transactions?from=${day.slice(0,7)}-01&to=${day}`, value: profit == null ? '—' : money(profit), tone: profit < 0 ? 'danger' : 'neutral',
      hint: !useBriefProfit && figures.error ? 'Couldn’t load' : profit === null ? 'Nothing booked yet' : 'Income less running costs' },
    { page: 'deals', label: 'Deal pipeline', href: '#/deals', value: String(activeDeals), tone: 'accent', hint: 'Open board' },
    { page: 'projects', label: 'Live projects', href: '#/tasks', value: String(work.live), hint: work.behind ? 'Some behind plan' : 'On plan' },
    { page: 'email', label: 'Emails waiting', href: '#/email?unread=1', value: waiting?.emails ?? '—', hint: 'Unread emails' },
    { page: 'calls', label: 'Calls', href: '#/calls?unread=1', value: waiting?.calls ?? '—', hint: 'Unread calls' },
  ].filter((t) => inFocus(t.page) && session.canOpen(t.page));
  const addedTile = (id) => {
    const box = boxById(id);
    const n = figures.data?.[id];
    if (id === 'tenancies:rent' && briefing.data?.rent) {
      const rent = briefing.data.rent;
      return {id, label:box.label, href:box.href, value:money(rent.finance?.received ?? 0) + ' / ' + money(rent.planned ?? 0), hint:'Received / expected this month'};
    }
    return {
      id, label: box.label, href: box.href, tone: box.bad && n > 0 ? 'danger' : 'neutral',
      value: n == null ? '—' : box.money ? money(n) : n.toLocaleString('en-GB'),
      hint: figures.error ? 'Couldn’t load' : n === null ? 'Not counted for one owner' : box.hint,
    };
  };
  const parts = {
    'From your recipes': () => <RecipeRuns runs={recent} notices={notices} onCleared={(id) => data.setData((d) => ({ ...d, notices: d.notices.filter((n) => n.id !== id) }))} />,
    'Coming up': () => (session.canOpen('projects') || items.some((i) => !i.alert)) && <TasksCard items={items.filter((i) => !i.alert)} all={session.canOpen('projects')} />,
    Calendar: () => <CalendarCard entries={coming} day={day} />,
  };
  // Old layout choices now opt into extra lists on the same dashboard.
  const extras=session.preferences?.todayLayout==='original';
  const all=cardsInOrder(cards,session);
  const extraList=c=>extras && (c.id==='Calendar' || (c.id==='Coming up' && session.canOpen('projects')));
  const shownCards=all.filter(c=>c.added || (extraList(c) && !cards.removed.includes(c.id)))
    .map(c=>({...c,closed:cards.hidden.includes(c.id),size:reportSize(cards.widths[c.id],c.wide)}));
  const hiddenCards=[...all.filter(c=>extraList(c)||c.id==='figures'),...tiles.map(t=>({id:t.label,title:t.label}))]
    .filter(c=>cards.removed.includes(c.id));
  const grid = (
      <TodayGrid cards={shownCards} order={all.map((c) => c.id)} onHide={cards.remove} onRemove={cards.dropReport} onWide={cards.setWidth}>
        {(card) => (card.added ? (
          <TodayCardFold.Provider value={{ id: card.id, closed: cards.hidden.includes(card.id), toggle: () => cards.toggle(card.id) }}>
            <NoReportMenu.Provider value><Suspense fallback={<SkeletonCards count={1} />}><TodayReport card={card} /></Suspense></NoReportMenu.Provider>
          </TodayCardFold.Provider>
        ) : parts[card.id]())}
      </TodayGrid>
  );
  if (allPriorities) return <div className="mx-auto max-w-3xl space-y-4">
    <a className="text-brand" href="#/">Back to Today</a>
    <DailyBrief expanded notices={priorities} focus Card={BaseCard} title="All priorities" filter={filter} count={attention.length}/>
  </div>;
    const automation = data.data.automation;
    const needsAutomation = automation && (automation.next || notices.length || recent.length);
    const check=briefing.data?.rent?.checks?.[0];
    const summary=headline||(briefing.data?.rent?.incomplete?'Check the FreeAgent sync before acting on rent figures.':
      check ? [check.property,check.why||check.status].filter(Boolean).join(' · '):
      attention.length ? attention.length+' priorit'+(attention.length===1?'y needs':'ies need')+' review.':
      coming.length ? 'Next on your schedule: '+(coming[0].title||coming[0].name||'Open calendar') : 'You have no urgent items to review today.');
    const scheduled = session.canOpen('projects') || (session.isOwner && session.can('calendar'));
    return <div className="mx-auto max-w-[1180px] space-y-3 sm:space-y-4">
      <ErrorNotice error={data.error} />
      {alerts}
      {showFigures && <FocusFigures added={boxIds} cards={cards} previous={briefing.data?.cashflow?.months?.at(-2)} tiles={[...tiles, ...boxIds.map(addedTile)]} work={work} scoped={!!session.entity} />}
      {(summary || session.isAdmin) && <div className="panel flex items-center gap-2.5 px-3 py-2 text-sm">
        <MaestroPortrait />
        <button
          type="button"
          onClick={() => setMaestroExpanded((v) => !v)}
          className={cx('min-w-0 flex-1 text-left text-ink', maestroExpanded ? 'whitespace-normal break-words' : 'line-clamp-2 sm:truncate')}
          title={summary}
        >
          {summary}
        </button>
        {session.isAdmin && <TextButton href="#/today/maestro">Review Maestro</TextButton>}
        <Button onClick={() => window.dispatchEvent(new CustomEvent('nectar:ask', { detail: '' }))}>Ask</Button>
      </div>}
      <div className="report-grid report-focus">
        <FocusReport id="focus:priorities" title="Priorities" columns={scheduled ? 8 : 12} cards={cards}>
          <section className="panel min-w-0 p-3 sm:p-4">
            {session.isOwner && <Suspense fallback={<Loading />}><PendingApprovalsStrip bank={review.data?.bank} refreshBank={review.reload} focus onChanged={data.reload} /></Suspense>}
            <DailyBrief notices={priorities} focus Card={BaseCard} title="Priorities" filter={filter} count={attention.length}/>
          </section>
        </FocusReport>
        {scheduled && <FocusReport id="focus:schedule" title="Schedule" columns={4} cards={cards}>
          <Schedule entries={coming} day={day} dots={CAL_DOT} />
        </FocusReport>}
        {health && <FocusReport id="focus:health" title="Portfolio health" columns={needsAutomation ? 8 : 12} cards={cards}>
          <Health result={briefing} expanded={expanded} toggle={() => setExpanded(v => !v)} />
        </FocusReport>}
        {needsAutomation && <FocusReport id="focus:automations" title="Automations" columns={health?4:12} cards={cards}>
          <Automations summary={automation} day={day} notices={notices} runs={recent.length || notices.length ? parts['From your recipes']() : <p className="text-xs text-muted">No recent runs.</p>} />
        </FocusReport>}
      </div>
      {health && expanded && <Suspense fallback={<SkeletonCards count={1} />}>
        <BusinessBriefing focus key={JSON.stringify(filter)} Card={BaseCard} day={day} briefing={briefing} />
      </Suspense>}

      {!!shownCards.length && grid}
      <HiddenReports reports={hiddenCards} onShow={cards.show} />
    </div>;
}
