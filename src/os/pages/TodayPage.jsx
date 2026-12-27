import HiddenReports from '../components/HiddenReports.jsx';
import {calendarRows,calendarDay,weekOf} from '../../lib/calendar.js';
import LinkedText from '../components/LinkedText.jsx';
import { createContext,lazy,Suspense,useContext,useEffect,useState } from 'react';
import { Button, Card as BaseCard, CardCorner, Notice, Tag, cx, TextButton, Heading, Caret, DataTable, IconButton } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Loading, PageHeader, SkeletonCards } from '../components.jsx';
import { dayMonth, dueLabel } from '../format.js';
import { money } from '../fields.js';
import { useDealReport } from '../summaries.js';
import { isInactiveDeal, milestoneStage } from '../../lib/defaults.js';
import { useResearchSummary } from '../research.js';
import DailyBrief from '../components/DailyBrief.jsx';
import TodayGrid from '../components/TodayGrid.jsx';
import TodayReport from '../components/TodayReport.jsx';
import AddBox from '../components/AddBox.jsx';
import { PROFIT_THIS_MONTH, boxById } from '../../lib/todayBoxes.js';
import { useVersion } from '../useVersion.js';
import { DEFAULT_CARDS, cardsInOrder, inOrder, moveCard } from '../../lib/todayCards.js';
import { useTodayCards } from '../useTodayCards.js';
// The chart library and the approvals strip load after the first paint, not before it.
const MonthsChart = lazy(() => import('./Books.jsx').then((m) => ({ default: m.MonthsChart })));
const PendingApprovalsStrip = lazy(() => import('../components/CallsInbox.jsx').then((m) => ({ default: m.PendingApprovalsStrip })));

const BRIEF = 'Do these first'; // its saved name; the heading is Requires your attention (F-405)
const LINKS = 'Reports and workspaces';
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
      <Caret open={!closed} />{title}</button>}>
    {!closed && children}
  </BaseCard>;
}
function MoneyLines({day,detail,entity,property}){
  const lines=useLoad(()=>api.get('/api/reports/books',{from:day.slice(0,7)+'-01',to:day,detail,entity_id:entity,property_id:property}),
    JSON.stringify([day,detail,entity,property]));
  if(lines.loading) return <Loading/>;
  if(lines.error) return <ErrorNotice error={lines.error}/>;
  return <div className="mt-3 max-h-64 overflow-auto"><DataTable flush size="sm">
    <caption className="py-2 text-left font-semibold capitalize">{detail} this month</caption>
    <thead><tr><th>Date</th><th>Item</th><th>Property</th><th className="text-right">Amount</th></tr></thead>
    <tbody>{lines.data?.lines?.map(l=><tr key={l.id}>
      <td className="whitespace-nowrap">{dayMonth(l.date)}</td><td>{l.description||l.category}</td>
      <td>{l.property_name||'—'}</td><td className="text-right">{money(Math.abs(l.amount))}</td></tr>)}</tbody>
    </DataTable>{!lines.data?.lines?.length && <p>No entries this month.</p>}</div>;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

export default function TodayPage() {
  const session = useSession();
  const name = session.me?.user?.name?.split(' ')[0];
  const version = useVersion();
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <PageHeader
        eyebrow={`${date}${session.entity ? ` · ${session.entity.name}` : ''}`}
        title={`${greeting()}${name ? `, ${name}` : ''}.`}
        actions={version && <span className="mt-4 block text-xs tabular-nums text-muted lg:hidden">v{version}</span>}
      />
      {session.status === 'ready' ? <TodayLayout><Dashboard /></TodayLayout> : (
        <div className="space-y-2.5">
          <OfflineDealSummary />
          {session.status === 'loading' ? <Loading /> : <ConnectPanel />}
        </div>
      )}
    </>
  );
}

const cash = (n) => (n == null ? 'Unknown' : money(n));

function SparkleIcon() {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand" aria-hidden="true">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M10 2.25 11.75 7.5 17 9.25l-5.25 1.75L10 16.25 8.25 11 3 9.25 8.25 7.5 10 2.25ZM15.5 13.25l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75.75-2Z" />
      </svg>
    </span>
  );
}

// The heading folds the box away; the figure opens what it counts.
function KpiLink({ id, onOpen, href, label, value, hint, tone = 'neutral', drag }) {
  const cards=useContext(DayContext);
  const key=id || label; // id: a figure you added, which the cross takes off again
  const closed=!!cards?.hidden.includes(key);
  if (cards?.removed.includes(label)) return null;
  const valueTone = tone === 'danger' ? 'text-rose-700' : tone === 'accent' ? 'text-brand' : 'text-ink';
  const heading = <span className="min-w-0 text-2xs font-semibold uppercase tracking-wide text-muted sm:truncate">{label}</span>;
  return (
    <section {...drag?.target(key)} className={cx('panel group min-w-0 px-3.5 py-2.5 transition hover:border-brand/50 hover:shadow-card-hover', closed && 'self-start', drag?.held === key && 'border-dashed !border-brand opacity-60')}>
      {cards ? (
        <div className="flex items-center gap-0.5">
          <button type="button" aria-expanded={!closed} onClick={() => cards.toggle(key)} className="flex min-h-6 min-w-0 flex-1 items-center justify-between gap-1 text-left">
            {heading}<Caret open={!closed} />
          </button>
          <IconButton icon="close" label={`${id ? 'Remove' : 'Hide'} ${label}`} onClick={() => (id ? cards.dropBox(id) : cards.remove(label))}
            className={cx('-my-1.5 opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60', drag ? '-mr-1 [@media(hover:none)]:-mr-2' : '-mr-2')} />
          {drag && <IconButton icon="grip" label={`Move ${label}. Drag it, or use the arrow keys`} {...drag.handle(key, label)}
            className="-my-1.5 -mr-2 cursor-grab opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden" />}
        </div>
      ) : heading}
      {!closed && <a className="block" href={href} onClick={onOpen ? (e) => { e.preventDefault(); onOpen(); } : undefined}>
      <div className={cx('mt-0.5 truncate font-display text-xl font-bold leading-tight tabular-nums', valueTone)}>
        {value}
      </div>
      {hint && <div className="truncate text-2xs text-muted">{hint}</div>}
      </a>}
    </section>
  );
}

/** The headline figures, put in any order by dragging their dotted handle. Computers only (F-570). */
function Figures({ tiles }) {
  const cards = useContext(DayContext);
  const [move, setMove] = useState(null); // { id, order } while one is being dragged
  const [said, setSaid] = useState('');
  const idOf = (t) => t.id || t.label;
  const shown = inOrder(tiles, move?.order || cards.figures, idOf);
  const ids = shown.map(idOf);
  const drag = {
    held: move?.id,
    handle: (id, label) => ({
      draggable: true,
      onDragStart: (e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/figure', id);
        e.dataTransfer.setDragImage(e.currentTarget.closest('section'), 20, 20);
        setMove({ id, order: ids });
      },
      onDragEnd: () => setMove(null),
      onKeyDown: (e) => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const seen = ids.filter((x) => !cards.removed.includes(x));
        const over = seen[seen.indexOf(id) + step];
        if (!over) return;
        cards.setFigures(moveCard(ids, id, over));
        setSaid(`${label} moved to place ${seen.indexOf(over) + 1} of ${seen.length}`);
      },
    }),
    target: (id) => ({
      onDragOver: (e) => { if (move) { e.preventDefault(); if (id !== move.id) setMove((m) => m && { ...m, order: moveCard(m.order, m.id, id) }); } },
      onDrop: (e) => { if (move) { e.preventDefault(); cards.setFigures(move.order); setMove(null); } },
    }),
  };
  return (
    <div className="mt-1.5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {shown.map((t) => <KpiLink key={idOf(t)} {...t} drag={drag} />)}
      <p role="status" className="sr-only">{said}</p>
    </div>
  );
}

function TodayBriefing() {
  const session = useSession();
  const filter = entityFilter(session);
  const result = useDealReport('/api/investor', filter);
  const nw = useLoad(() => api.get('/api/reports/net-worth', filter), `today-nw-${JSON.stringify(filter)}`);
  const books = useLoad(() => api.get('/api/reports/books', filter).catch(() => null), `today-books-${JSON.stringify(filter)}`);
  const { deals, settings } = useStore();
  if (result.loading) return <SkeletonCards count={4} />;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;

  const { health, forecasts, projects, waiting } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const bankAccounts = books.data?.bank || [];
  const bankByEntity = new Map();
  for (const acc of bankAccounts) {
    if (acc.current_balance == null) continue;
    bankByEntity.set(acc.entity_id, (bankByEntity.get(acc.entity_id) || 0) + Number(acc.current_balance));
  }

  const enrichedForecasts = forecasts.map((f) => {
    const entity = session.entityById?.[f.entity_id];
    const bankCash = f.cashKnown
      ? Number(f.startCash)
      : bankByEntity.has(f.entity_id)
        ? bankByEntity.get(f.entity_id)
        : entity?.cash_balance != null
          ? Number(entity.cash_balance)
          : null;
    const reserve = Number(f.reserveTarget) || 0;
    const committed = Number(f.committed) || 0;
    const reservedTotal = reserve + committed;
    const avail = f.available ?? f.knownHeadroom;
    return { ...f, bankCash, reserve, committed, reservedTotal, avail };
  });

  const totalReserve = enrichedForecasts.reduce((sum, f) => sum + f.reserve, 0);
  const totalCommitted = enrichedForecasts.reduce((sum, f) => sum + f.committed, 0);
  const totalReservedAndCommitted = totalReserve + totalCommitted;
  const knownForecasts = enrichedForecasts.filter((f) => f.avail != null);
  const totalAvailable = knownForecasts.reduce((sum, f) => sum + f.avail, 0);
  const hasUnpriced = forecasts.some((f) => f.available == null && f.knownHeadroom != null);

  const propRows = (nw.data?.entities || []).flatMap((e) =>
    (e.properties || []).map((p) => ({ ...p, entityName: e.name, entityColor: e.color })),
  );
  const knownProps = propRows.filter((p) => p.equity != null);
  const maxAbsEquity = Math.max(1, ...knownProps.map((p) => Math.abs(p.equity)));
  const totalPropEquity = knownProps.reduce((sum, p) => sum + p.equity, 0);

  const rentAlerts = health.filter((h) => h.rent != null && h.rent < h.target);
  const acceptedDeals = result.data.deals.filter(
    (d) => !d.projectId && !d.propertyId && d.stage !== 'Dropped' && d.stage === milestoneStage(settings, 'accepted'),
  );
  const droppedRevisit = deals.filter(
    (d) => d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
  );
  const alertCount = rentAlerts.length + over.length + acceptedDeals.length + droppedRevisit.length;

  return (
    <Card
      title="Business briefing"
      info="Cash reconciled with Finance & property net worth"
      actions={<a href="#/finance/bank" className="text-xs font-medium text-brand hover:underline">Finance &amp; bank</a>}
    >
      {!forecasts.length ? (
        <p className="text-sm text-muted">
          Add an owning entity in <a href="#/portfolio" className="text-brand hover:underline">Portfolio</a> to track cash available.
        </p>
      ) : (
        <div className="rounded-lg border border-line bg-paper/60 px-3.5 py-2.5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="grid w-full gap-2 sm:grid-cols-2">
              {enrichedForecasts.map(f => <a key={f.entity_id} href={`#/entity/${f.entity_id}`} className="panel-inset p-3 hover:border-brand">
                <div className="text-xs text-muted">Cash in bank · {f.name}</div>
                <strong className="text-xl tabular-nums">{cash(f.bankCash)}</strong>
              </a>)}
            </div>
            <div className="flex flex-wrap gap-1.5 text-2xs tabular-nums">
              <span
                className="chip border border-line bg-surface text-muted"
                title={`Entity reserves (${money(totalReserve)}) + active project commitments (${money(totalCommitted)})`}
              >
                Reserved: <strong className="text-ink">{money(totalReservedAndCommitted)}</strong>
              </span>
              <span
                className={cx(
                  'chip border',
                  knownForecasts.length > 0 && totalAvailable < 0
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700',
                )}
                title="Bank cash minus reserves and active project commitments"
              >
                Available: {knownForecasts.length > 0 ? money(totalAvailable) : 'Unknown'}
                {hasUnpriced ? '*' : ''}
              </span>
            </div>
          </div>

          {enrichedForecasts.length > 1 && (
            <details className="mt-2 border-t border-line/80 pt-1.5 text-xs">
              <summary>
                Breakdown by entity ({enrichedForecasts.length})
              </summary>
              <div className="mt-1 divide-y divide-line/70">
                {enrichedForecasts.map((f) => (
                  <div key={f.entity_id} className="flex flex-wrap items-center justify-between gap-x-2 py-1 tabular-nums">
                    <a href={`#/entity/${f.entity_id}`} className="font-medium text-brand hover:underline">{f.name}</a>
                    <span className="text-muted">
                      Bank {cash(f.bankCash)} · Res/Proj {money(f.reservedTotal)} ·{' '}
                      <strong className={f.avail != null && f.avail < 0 ? 'text-rose-700' : 'text-ink'}>
                        {cash(f.avail)} avail
                      </strong>
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      {forecasts.some((f) => f.incomplete.length > 0) && (
        <div className="mt-2">
          <Notice tone="warning">
            Some project costs are incomplete — <a href="#/tasks" className="font-semibold underline">review projects</a> for exact available cash.
          </Notice>
        </div>
      )}

      <div className="mt-3 border-t border-line pt-2.5">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-2xs font-semibold uppercase tracking-wide text-muted">Net worth by property</span>
          <a href="#/portfolio" className="text-xs font-medium tabular-nums text-brand hover:underline">
            {knownProps.length > 0 ? `${money(totalPropEquity)} equity · All` : 'Portfolio'}
          </a>
        </div>
        {nw.loading && !nw.data ? (
          <p className="text-xs text-muted">Loading property net worth…</p>
        ) : propRows.length === 0 ? (
          <p className="text-xs text-muted">No properties on file yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {propRows.slice(0, 5).map((p) => {
              const pct = p.equity != null ? Math.min(100, Math.round((Math.abs(p.equity) / maxAbsEquity) * 100)) : 0;
              return (
                <li key={p.property_id}>
                  <a href={`#/property/${p.property_id}/value`} className="group block rounded-lg px-1 py-0.5 transition hover:bg-paper/80">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-medium text-ink group-hover:text-brand">{p.name}</span>
                      <span className={cx('shrink-0 font-semibold tabular-nums', p.equity != null && p.equity < 0 ? 'text-rose-700' : 'text-ink')}>
                        {p.equity != null ? money(p.equity) : 'Unknown'}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                      <div
                        className={cx('h-full rounded-full', p.equity != null && p.equity < 0 ? 'bg-rose-500' : 'bg-brand')}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(alertCount > 0 || waiting.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-2 text-xs">
          {alertCount > 0 && (
            <a href="#/dashboards" className="chip border border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300">
              {alertCount} portfolio alert{alertCount === 1 ? '' : 's'}
            </a>
          )}
          {waiting.length > 0 && (
            <a href="#/email" className="chip border border-line bg-paper text-ink hover:border-brand">
              {waiting.length} waiting on reply
            </a>
          )}
        </div>
      )}
    </Card>
  );
}

function WeeklySummaryCard() {
  const {day}=useContext(DayContext);
  const [detail,setDetail]=useState(null);
  const session = useSession();
  const scopeType = session.property ? 'property' : session.entity ? 'entity' : 'all';
  const scopeId = session.property ? session.property.id : session.entity ? session.entity.id : '';
  const scopeLabel = session.property ? session.property.name : session.entity ? session.entity.name : 'All entities';

  const summary = useLoad(
    () => api.get('/api/review/weekly-summary', { scope_type: scopeType, scope_id: scopeId }),
    `weekly-summary-${scopeType}-${scopeId}`,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(null);

  const refresh = async (force = false) => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await api.post('/api/review/weekly-summary', {
        force,
        scope_type: scopeType,
        scope_id: scopeId,
      });
      summary.setData((prev) => ({ ...(prev || {}), ...res }));
    } catch (e) {
      setRefreshError(e);
    } finally {
      setRefreshing(false);
    }
  };

  const s = summary.data;
  const item = s?.summary;
  const m = s?.metrics || item?.metrics || {};
  const hasCurrentWeek = s?.hasCurrentWeek;

  return (
    <Card section="weekly"
      title={
        <span className="inline-flex items-center gap-1.5">
          <SparkleIcon />
          <span>AI Weekly Performance Summary</span>
          <Tag tone="neutral">{scopeLabel}</Tag>
        </span>
      }
      subtitle={item ? `Week ${item.week_key} · ${new Date(item.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Generated weekly on Friday at 6pm'}
      actions={
        <div className="flex items-center gap-2">
          <a href="#/dashboards" className="text-xs font-medium text-brand hover:underline">Full analytics</a>
          <Button size="sm" disabled={refreshing || summary.loading} onClick={() => refresh(Boolean(hasCurrentWeek))}>
            {refreshing ? 'Generating…' : hasCurrentWeek ? 'Refresh' : 'Generate'}
          </Button>
        </div>
      }
    >
      <ErrorNotice error={refreshError || summary.error} />
      {summary.loading && !s ? (
        <Loading />
      ) : !item ? (
        <div className="space-y-1.5 text-sm text-muted">
          <p>No summary generated yet for <strong>{scopeLabel}</strong>. Automatic summaries run Fridays at 6pm.</p>
          <p className="text-xs">Click <strong>Generate</strong> to create one from your current figures.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {!hasCurrentWeek && (
            <Notice>
              Showing the previous week&apos;s summary ({item.week_key}). This week&apos;s summary runs Friday at 6pm, or click Refresh to generate it now.
            </Notice>
          )}
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink/90"><LinkedText>{item.summary}</LinkedText></p>
        </div>
      )}
      {(m.income != null || m.net != null || m.equity != null) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2.5 text-xs">
          <button type="button" aria-pressed={detail==='income'} onClick={()=>setDetail(detail==='income'?null:'income')} className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums hover:border-brand aria-pressed:ring-1 aria-pressed:ring-brand">
            <span className="text-muted">Income: </span>
            <strong className="text-ink">{money(m.income)}</strong>
          </button>
          <button type="button" aria-pressed={detail==='costs'} onClick={()=>setDetail(detail==='costs'?null:'costs')} className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums hover:border-brand aria-pressed:ring-1 aria-pressed:ring-brand">
            <span className="text-muted">Costs: </span>
            <strong className="text-ink">{money(m.costs)}</strong>
          </button>
          <span className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums">
            <span className="text-muted">Net: </span>
            <strong className={(m.net || 0) < 0 ? 'text-rose-700' : 'text-emerald-700'}>{money(m.net)}</strong>
          </span>
          <span className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums">
            <span className="text-muted">Equity: </span>
            <strong className="text-ink">{money(m.equity)}</strong>
          </span>
        </div>
      )}
      {!!s?.months?.length && <div className="mt-2"><Suspense fallback={<div style={{ height: 175 }} />}><MonthsChart months={s.months} height={175} /></Suspense></div>}
      {detail && <MoneyLines detail={detail} day={day} entity={session.property?.entity_id||session.entity?.id} property={session.property?.id}/>}
    </Card>
  );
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
    <ul className="divide-y divide-line/80">
      {notices.map((n) => (
        <li key={n.id} className="flex items-start justify-between gap-2.5 py-1.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium text-ink">{n.title}</span>
            {n.message && <p className="whitespace-pre-line break-words text-xs text-muted"><LinkedText>{n.message}</LinkedText></p>}
            {n.call_id && <TextButton href={`#/calls/${encodeURIComponent(n.call_id)}`}>Open the call</TextButton>}
          </div>
          <Button size="sm" disabled={busy === n.id} aria-label={`Clear ${n.title}`} onClick={() => onClear(n.id)}>Clear</Button>
        </li>
      ))}
    </ul>
  );
}

/** The last five recipes to run (F-379), what came of single AI calls (F-566), and notes left by older runs. */
function RecipeRuns({ runs, notices, onCleared }) {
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
  const shown = new Set(runs.map((r) => r.id));
  const loose = notices.filter((n) => !shown.has(n.run_id));
  return (
    <Card section="From your recipes" title="From your recipes and calls" actions={<TextButton href="#/recipes/runs">All runs</TextButton>}>
      <ErrorNotice error={error} />
      {runs.length > 0 && (
        <ul className="divide-y divide-line/80">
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
      <a href={i.href} className="group -mx-1 flex min-h-[44px] items-center justify-between gap-2 rounded-lg px-1 py-1.5 transition hover:bg-paper/70">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cx(
              'h-2 w-2 shrink-0 rounded-full',
              i.tone === 'danger' ? 'bg-rose-500' : i.tone === 'warning' ? 'bg-amber-500' : i.tone === 'accent' ? 'bg-brand' : 'bg-line',
            )}
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-ink group-hover:text-brand">{i.title}</span>
            {i.detail && <span className="block truncate text-2xs text-muted">{i.detail}</span>}
          </span>
        </span>
        <Tag tone={i.tone} className="shrink-0 tabular-nums">{i.badge || (i.due_on ? dueLabel(i.due_on) : i.type === 'agent_watch' ? 'to ask' : 'missing')}</Tag>
      </a>
    </li>
  );
}

/** A day as a small tear-off calendar page (F-341). */
function DayIcon({ day }) {
  const date = new Date(`${day}T12:00:00Z`);
  const say = (options) => date.toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
  return (
    <span className="flex h-8 w-8 shrink-0 flex-col overflow-hidden rounded-md border border-line bg-surface text-center leading-none" title={say({ weekday: 'long', day: 'numeric', month: 'long' })}>
      <span className="bg-brand py-0.5 text-2xs font-semibold uppercase leading-none text-surface" aria-hidden="true">{say({ month: 'short' }).slice(0, 3)}</span>
      <span className="flex flex-1 items-center justify-center text-xs font-bold tabular-nums text-ink" aria-hidden="true">{date.getUTCDate()}</span>
      <span className="sr-only">{say({ day: 'numeric', month: 'long' })}</span>
    </span>
  );
}

/** One card for the week ahead: tasks and due dates on the left, calendar entries on the right (F-267). */
function WeekAheadCard({ items, week, showCalendar }) {
  const [showAll, setShowAll] = useState(false);
  const [showAllCal, setShowAllCal] = useState(false);
  const visible = showAll ? items : items.slice(0, 6);
  const cal = showAllCal ? week : week.slice(0, 6);
  return (
    <Card
      section="Coming up"
      title="Tasks and coming up"
      actions={
        <div className="flex items-center gap-2 text-xs font-medium">
          <a href="#/tasks" className="text-brand hover:underline">Tasks</a>
          {showCalendar && <a href="#/viewings" className="text-brand hover:underline">Calendar</a>}
        </div>
      }
    >
      <div className={cx('grid gap-x-5 gap-y-3', showCalendar && 'lg:grid-cols-2')}>
        <div className="min-w-0">
          <Heading size="label" className="mb-1">Tasks and due dates</Heading>
          {items.length === 0 ? (
            <p className="text-sm text-muted">Nothing else coming up. Compliance dates and tasks appear here automatically.</p>
          ) : (
            <ul className="divide-y divide-line/80">{visible.map((i) => <DueRow key={i.key} i={i} />)}</ul>
          )}
          {items.length > 6 && (
            <TextButton onClick={() => setShowAll((v) => !v)} className="mt-2">
              {showAll ? 'Show less' : `Show all (${items.length})`}
            </TextButton>
          )}
        </div>
        {showCalendar && (
          <div className="min-w-0 lg:border-l lg:border-line lg:pl-5">
            <Heading size="label" className="mb-1">Calendar this week</Heading>
            {week.length === 0 ? (
              <p className="text-sm text-muted">No calendar entries this week.</p>
            ) : (
              <ul className="divide-y divide-line/80">
                {cal.map((v) => (
                  <li key={v.id}>
                    <a href={v.href} className="group -mx-1 flex min-h-[44px] items-center gap-2 rounded-lg px-1 py-1.5 text-sm transition hover:bg-paper/70">
                      <DayIcon day={calendarDay(v.scheduled_for)} />
                      <span className="min-w-0 flex-1">
                        {v.project && <span className="block truncate text-2xs text-muted">{v.project}</span>}
                        <span className="block truncate font-medium text-ink group-hover:text-brand">{v.title}</span>
                      </span>
                      {v.category && <span className="shrink-0 text-2xs text-brand">{v.category}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {week.length > 6 && (
              <TextButton onClick={() => setShowAllCal((v) => !v)} className="mt-2">
                {showAllCal ? 'Show less' : `Show all (${week.length})`}
              </TextButton>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

function QuickLinksStrip({ newListingsCount }) {
  const {isOwner}=useSession();
  const links = [
    {href:'#/calls',title:'Calls',sub:'Review phone calls'},
    {href:'#/email',title:'Email',sub:'Inbox and replies'},
    { href: '#/dashboards', title: 'Sales & Analytics', sub: 'Pipeline completion & custom widgets' },
    { href: '#/deal-inbox', title: 'Deal Inbox', sub: newListingsCount ? `${newListingsCount} new matches` : 'Portal searches & map view' },
    { href: '#/growth', title: 'Capital Planner', sub: 'Growth forecasts & goals' },
    { href: '#/recipes/runs', title: 'Recipe Runs', sub: 'Automations & AI stage reviews' },
    { href: '#/finance', title: 'Finance', sub: 'Bank transactions & statements' },
  ];
  return (
    <Card title={LINKS}>
      <div className="flex flex-wrap gap-2">
        {links.filter(l=>isOwner||!['#/calls','#/recipes/runs'].includes(l.href)).map((l) => (
          <a
            key={l.href}
            href={l.href}
            className="panel group px-3 py-2 transition hover:border-brand/50 hover:shadow-card-hover"
          >
            <div className="flex items-center justify-between gap-1 text-sm font-semibold text-ink group-hover:text-brand">
              <span className="truncate">{l.title}</span>
            </div>

          </a>
        ))}
      </div>
    </Card>
  );
}

function OfflineDealSummary() {
  const { deals, settings } = useStore();
  const active = deals.filter((d) => !isInactiveDeal(d, settings)).length;
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4">
      <KpiLink href="#/deals" label="Active deals" value={String(active)} hint="Open pipeline" />
      <KpiLink href="#/deal-inbox" label="Deal inbox" value="—" hint="Connect server" />
      <KpiLink href="#/tasks" label="Projects and tasks" value="—" hint="Connect server" />
      <KpiLink href="#/portfolio" label="Portfolio" value="—" hint="Connect server" />
    </div>
  );
}

function Dashboard() {
  const cards=useContext(DayContext);
  const {day}=cards;
  const session = useSession();
  const { deals, settings } = useStore();
  // Counts presses of "Needs attention", so each one brings the full list into view.
  const [asked, setAsked] = useState(0);
  const researchSummary = useResearchSummary(session.isOwner);
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  // One request answers the whole screen; the server decides what needs attention (attention.js).
  const data = useLoad(() => api.get('/api/today', filter), `today-${JSON.stringify([filter, day])}`, { remember: true });
  const boxIds = cards.boxes.filter((id) => boxById(id) && (session.isOwner || !boxById(id).ownerOnly));
  const figures = useLoad(() => api.get('/api/today/boxes', { ...filter, ids: [PROFIT_THIS_MONTH, ...boxIds].join(',') }), `today-boxes-${JSON.stringify([filter, day, boxIds])}`);
  useEffect(()=>{
    const refresh = () => { if(!document.hidden) { data.reload(); figures.reload(); } };
    window.addEventListener('focus',refresh);
    const interval = setInterval(refresh,60000);
    return ()=>{window.removeEventListener('focus',refresh);clearInterval(interval);};
  },[data.reload]);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { items, work, emails, runs, notices, waiting, recent = [] } = data.data;
  const { tasks, viewings } = work;

  const urgent = items.filter((i) => i.alert);
  const overdue = items.filter((i) => i.due_on && i.due_on < day).length;
  const attention = [
    ...emails.map((e) => ({ key: `mail${e.id}`, title: e.subject || e.from_address, detail: e.attention_reason || e.from_name || e.from_address, badge: 'Email', href: `#/email/${encodeURIComponent(e.id)}`, tone: 'warning' })),
    ...runs.map((r) => ({ key: `run${r.id}`, title: r.recipe_name || 'Recipe', detail: r.summary || 'Awaiting review', badge: 'Recipe', href: `#/recipes/runs/${encodeURIComponent(r.id)}`, tone: 'warning' })),
    ...urgent,
  ];
  const waitingCount = attention.length + notices.length;
  const activeDeals = deals.filter((d) => !isInactiveDeal(d, settings)).length;
  const newListingsCount = researchSummary.data?.newCount || 0;
  const profit = figures.data?.[PROFIT_THIS_MONTH];
  const [start,end]=weekOf(day);
  const week=calendarRows(viewings,tasks).filter(v=>v.status!=='cancelled' && calendarDay(v.scheduled_for)>=start && calendarDay(v.scheduled_for)<end);

  const tiles = [
    { label: 'Needs attention', href: '#/', value: String(waitingCount), tone: overdue > 0 || emails.length > 0 ? 'danger' : 'neutral',
      onOpen: () => {
        if (cards.removed.includes(BRIEF)) cards.show(BRIEF);
        if (cards.hidden.includes(BRIEF)) cards.toggle(BRIEF);
        setAsked((n) => n + 1);
      },
      hint: overdue ? `${overdue} overdue` : emails.length ? `${emails.length} flagged email${emails.length === 1 ? '' : 's'}` : waitingCount ? 'Review items' : 'All clear' },
    ...(session.isOwner ? [{ label: 'Opportunities to review', href: '#/deal-inbox?status=new', value: researchSummary.data ? newListingsCount.toLocaleString('en-GB') : '—', tone: newListingsCount > 0 ? 'accent' : 'neutral',
      hint: researchSummary.error ? 'Couldn’t load' : 'Found and not looked at yet' }] : []),
    { label: 'Profit this month', href: '#/finance', value: profit == null ? '—' : money(profit), tone: profit < 0 ? 'danger' : 'neutral',
      hint: figures.error ? 'Couldn’t load' : profit === null ? 'Nothing in the books this month' : 'Income less running costs' },
    { label: 'Deal pipeline', href: '#/deals', value: String(activeDeals), tone: 'accent', hint: newListingsCount > 0 ? `${newListingsCount} new Opportunities` : 'Open board' },
    { label: 'Live projects', href: '#/tasks', value: String(work.live), hint: work.behind ? 'Some behind plan' : 'On plan' },
    { label: 'Calendar this week', href: session.isOwner ? '#/viewings' : '#/tasks', value: String(week.length), hint: week.find((v) => calendarDay(v.scheduled_for) >= day)?.title || 'Open calendar' },
    ...(session.isOwner ? [
      { label: 'Emails waiting', href: '#/email?unread=1', value: waiting?.emails ?? '—', hint: 'Unread emails' },
      { label: 'Calls', href: '#/calls?unread=1', value: waiting?.calls ?? '—', hint: 'Unread calls' },
    ] : []),
  ];
  const addedTile = (id) => {
    const box = boxById(id);
    const n = figures.data?.[id];
    return {
      id, label: box.label, href: box.href, tone: box.bad && n > 0 ? 'danger' : 'neutral',
      value: n == null ? '—' : box.money ? money(n) : n.toLocaleString('en-GB'),
      hint: figures.error ? 'Couldn’t load' : n === null ? 'Not counted for one owner' : box.hint,
    };
  };
  const parts = {
    figures: () => (boxIds.length > 0 || tiles.some((t) => !cards.removed.includes(t.label))) && (
      <section>
        <div className="flex items-center gap-1">
        <button type="button" aria-expanded={!cards.hidden.includes('figures')} onClick={() => cards.toggle('figures')} className="flex min-h-[32px] items-center gap-2 text-left">
          <Caret open={!cards.hidden.includes('figures')} /><Heading as="h2">Headline figures</Heading>
        </button>
        <AddBox added={boxIds} onAdd={cards.addBox} className="hidden sm:[@media(hover:none)]:inline-flex" />
        </div>
        {!cards.hidden.includes('figures') && <Figures tiles={[...tiles, ...boxIds.map(addedTile)]} />}
      </section>
    ),
    [BRIEF]: () => (
      <DailyBrief Card={Card} section={BRIEF} title="Requires your attention" filter={filter} count={attention.length} asked={asked}>
        <ul className="divide-y divide-line/80">{attention.map((i) => <DueRow key={i.key} i={i} />)}</ul>
      </DailyBrief>
    ),
    'From your recipes': () => <RecipeRuns runs={recent} notices={notices} onCleared={(id) => data.setData((d) => ({ ...d, notices: d.notices.filter((n) => n.id !== id) }))} />,
    'Coming up': () => <WeekAheadCard items={items.filter((i) => !i.alert)} week={week} showCalendar />,
    'Business briefing': () => <TodayBriefing key={session.entityId} />,
    weekly: () => <WeeklySummaryCard />,
  };
  const all = cardsInOrder(cards, session.isOwner);
  const shown = all.filter((c) => c.added || !cards.removed.includes(c.id)).map((c) => ({ ...c, closed: cards.hidden.includes(c.id) }));
  const hiddenCards = [...DEFAULT_CARDS.filter((c) => session.isOwner || !c.ownerOnly).map((c) => ({ id: c.id, title: c.title })), ...tiles.map((t) => ({ id: t.label, title: t.label })), { id: LINKS, title: LINKS }]
    .filter((c) => cards.removed.includes(c.id));

  return (
    <div className="space-y-3 sm:space-y-4">
      {session.isOwner && <Suspense fallback={null}><PendingApprovalsStrip cards={cards} onChanged={data.reload} /></Suspense>}
      <ErrorNotice error={data.error} onRetry={data.reload} />
      <TodayGrid cards={shown} order={all.map((c) => c.id)} onOrder={cards.setOrder} onHide={cards.remove} onRemove={cards.dropReport}
        tools={{ figures: <AddBox added={boxIds} onAdd={cards.addBox} /> }}>
        {(card) => (card.added ? <TodayReport card={card} /> : parts[card.id]())}
      </TodayGrid>
      {!cards.removed.includes(LINKS) && (
        <CardCorner.Provider value={<IconButton icon="close" label={`Hide ${LINKS}`} onClick={() => cards.remove(LINKS)} />}>
          <QuickLinksStrip newListingsCount={newListingsCount} />
        </CardCorner.Provider>
      )}
      <HiddenReports reports={hiddenCards} onShow={cards.show} />

      {session.entity && (
        <p className="text-xs text-muted">
          Showing <EntityChip id={session.entity.id} /> only. Pick Household to see everything.
        </p>
      )}
    </div>
  );
}
