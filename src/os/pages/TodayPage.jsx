import {calendarRows,calendarDay,weekOf} from '../../lib/calendar.js';
import { createContext,lazy,Suspense,useContext,useEffect,useState } from 'react';
import { Button, Card as BaseCard, Notice, Tag, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, loadAll, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Loading, PageHeader } from '../components.jsx';
import { addDays, dayMonth, daysUntil, dueLabel, dueTone } from '../format.js';
import { money } from '../fields.js';
import { projectProgress, tenancyFlags, useDealReport } from '../summaries.js';
import { isInactiveDeal, milestoneStage } from '../../lib/defaults.js';
import { useResearchSummary } from '../research.js';
// The chart library and the approvals strip load after the first paint, not before it.
const MonthsChart = lazy(() => import('./Books.jsx').then((m) => ({ default: m.MonthsChart })));
const PendingApprovalsStrip = lazy(() => import('../components/CallsInbox.jsx').then((m) => ({ default: m.PendingApprovalsStrip })));

const DayContext=createContext(null);
function TodayLayout({children}) {
  const session=useSession();
  const [day,setDay]=useState(()=>calendarDay(Date.now()));
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState(null);
  useEffect(()=>{
    const timer=setInterval(()=>setDay(calendarDay(Date.now())),15000);
    return ()=>clearInterval(timer);
  },[]);
  const saved=session.preferences?.todayCards;
  const hidden=saved?.day===day ? saved.hidden : [];
  async function toggle(id) {
    if(saving) return;
    setSaving(true);
    try {
      await session.updatePreferences({todayCards:{day,hidden:hidden.includes(id)?hidden.filter(x=>x!==id):[...hidden,id]}});
      setError(null);
    }catch(e){setError(e);} finally {setSaving(false);}
  }
  return <DayContext.Provider value={{hidden,toggle,day}}><ErrorNotice error={error}/>{children}</DayContext.Provider>;
}
function Card({section,title,subtitle,children,actions,...props}){
  const {hidden,toggle}=useContext(DayContext);
  const id=section||title;
  const closed=hidden.includes(id);
  return <BaseCard {...props} collapsed={closed} onHeaderClick={e=>{if(!e.target.closest('a,button,input,select')) toggle(id);}} actions={!closed && actions} subtitle={!closed && subtitle}
    title={<button type="button" aria-expanded={!closed} className="flex w-full items-center gap-2 text-left" onClick={()=>toggle(id)}>
      <span aria-hidden>{closed?'▸':'▾'}</span>{title}</button>}>
    {!closed && children}
  </BaseCard>;
}
function MoneyLines({day,detail,entity,property}){
  const lines=useLoad(()=>api.get('/api/reports/books',{from:day.slice(0,7)+'-01',to:day,detail,entity_id:entity,property_id:property}),
    JSON.stringify([day,detail,entity,property]));
  if(lines.loading) return <Loading/>;
  if(lines.error) return <ErrorNotice error={lines.error}/>;
  return <div className="mt-3 max-h-64 overflow-auto"><table className="w-full text-left text-xs">
    <caption className="py-2 text-left font-semibold capitalize">{detail} this month</caption>
    <thead><tr><th>Date</th><th>Item</th><th>Property</th><th className="text-right">Amount</th></tr></thead>
    <tbody>{lines.data?.lines?.map(l=><tr key={l.id} className="border-t border-line">
      <td className="whitespace-nowrap py-2">{dayMonth(l.date)}</td><td>{l.description||l.category}</td>
      <td>{l.property_name||'—'}</td><td className="text-right">{money(Math.abs(l.amount))}</td></tr>)}</tbody>
    </table>{!lines.data?.lines?.length && <p>No entries this month.</p>}</div>;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

export default function TodayPage() {
  const session = useSession();
  const name = session.me?.user?.name?.split(' ')[0];
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <PageHeader
        eyebrow={`${date}${session.entity ? ` · ${session.entity.name}` : ''}`}
        title={`${greeting()}${name ? `, ${name}` : ''}.`}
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
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-teal-soft text-teal" aria-hidden="true">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M10 2.25 11.75 7.5 17 9.25l-5.25 1.75L10 16.25 8.25 11 3 9.25 8.25 7.5 10 2.25ZM15.5 13.25l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75.75-2Z" />
      </svg>
    </span>
  );
}

function KpiLink({ onReview, expanded, href, label, value, hint, tone = 'neutral' }) {
  const cards=useContext(DayContext);
  const closed=cards?.hidden.includes(label);
  const valueTone = tone === 'danger' ? 'text-rose-700' : tone === 'accent' ? 'text-teal' : 'text-ink';
  return (
    <section
      onClick={e=>{if(!e.target.closest('button,a')) { if(closed) cards.toggle(label); else onReview?.(); }}}
      className={cx("group min-w-0 rounded-2xl border border-line bg-white px-3.5 py-2.5 shadow-card transition hover:border-teal/50 hover:shadow-card-hover",closed && 'cursor-pointer self-start')}
    >
      <button type="button" aria-expanded={onReview && !closed ? expanded : !closed} onClick={()=>onReview && !closed ? onReview() : cards ? cards.toggle(label) : location.hash=href} className="flex w-full items-center justify-between gap-1">
        <span className="truncate text-[10.5px] font-semibold uppercase tracking-wide text-muted">{label}</span>
        <span className="text-[11px] text-muted/60 transition group-hover:translate-x-0.5 group-hover:text-teal" aria-hidden="true">{closed?'▸':'▾'}</span>
      </button>
      {!closed && <a className="block" href={href} onClick={onReview ? e=>{e.preventDefault();onReview();} : undefined}>
      <div className={cx('mt-0.5 truncate font-display text-xl font-bold leading-tight tabular-nums', valueTone)}>
        {value}
      </div>
      {hint && <div className="truncate text-[11px] text-muted">{hint}</div>}
      </a>}
    </section>
  );
}

function TodayBriefing() {
  const session = useSession();
  const filter = entityFilter(session);
  const result = useDealReport('/api/investor', filter);
  const nw = useLoad(() => api.get('/api/reports/net-worth', filter), `today-nw-${JSON.stringify(filter)}`);
  const books = useLoad(() => api.get('/api/reports/books', filter).catch(() => null), `today-books-${JSON.stringify(filter)}`);
  const { deals, settings } = useStore();
  if (result.loading) return <Card title="Business briefing"><Loading /></Card>;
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
      actions={<a href="#/finance/bank" className="text-xs font-medium text-teal hover:underline">Finance &amp; bank →</a>}
    >
      {!forecasts.length ? (
        <p className="text-[13px] text-muted">
          Add an owning entity in <a href="#/portfolio" className="text-teal hover:underline">Portfolio</a> to track cash available.
        </p>
      ) : (
        <div className="rounded-xl border border-line bg-paper/60 px-3.5 py-2.5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="grid w-full gap-2 sm:grid-cols-2">
              {enrichedForecasts.map(f => <a key={f.entity_id} href={`#/entity/${f.entity_id}`} className="rounded-xl border border-line bg-white p-3 hover:border-teal">
                <div className="text-xs text-muted">Cash in bank · {f.name}</div>
                <strong className="text-xl tabular-nums">{cash(f.bankCash)}</strong>
              </a>)}
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              <span
                className="rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-muted"
                title={`Entity reserves (${money(totalReserve)}) + active project commitments (${money(totalCommitted)})`}
              >
                Reserved: <strong className="text-ink">{money(totalReservedAndCommitted)}</strong>
              </span>
              <span
                className={cx(
                  'rounded-full border px-2.5 py-0.5 font-semibold',
                  knownForecasts.length > 0 && totalAvailable < 0
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-teal/20 bg-teal-soft text-teal',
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
              <summary className="cursor-pointer font-medium text-muted hover:text-ink">
                Breakdown by entity ({enrichedForecasts.length})
              </summary>
              <div className="mt-1 divide-y divide-line/70">
                {enrichedForecasts.map((f) => (
                  <div key={f.entity_id} className="flex flex-wrap items-center justify-between gap-x-2 py-1 tabular-nums">
                    <a href={`#/entity/${f.entity_id}`} className="font-medium text-teal hover:underline">{f.name}</a>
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
            Some project costs are incomplete — <a href="#/projects" className="font-semibold underline">review projects</a> for exact available cash.
          </Notice>
        </div>
      )}

      <div className="mt-3 border-t border-line pt-2.5">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Net worth by property</span>
          <a href="#/portfolio" className="text-xs font-semibold tabular-nums text-teal hover:underline">
            {knownProps.length > 0 ? `${money(totalPropEquity)} equity · All →` : 'Portfolio →'}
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
                    <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                      <span className="min-w-0 truncate font-medium text-ink group-hover:text-teal">{p.name}</span>
                      <span className={cx('shrink-0 font-semibold tabular-nums', p.equity != null && p.equity < 0 ? 'text-rose-700' : 'text-ink')}>
                        {p.equity != null ? money(p.equity) : 'Unknown'}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                      <div
                        className={cx('h-full rounded-full', p.equity != null && p.equity < 0 ? 'bg-rose-500' : 'bg-gradient-to-r from-teal to-emerald-500')}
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
            <a href="#/dashboards" className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 hover:border-amber-300">
              {alertCount} portfolio alert{alertCount === 1 ? '' : 's'} →
            </a>
          )}
          {waiting.length > 0 && (
            <a href="#/email" className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-2.5 py-0.5 font-medium text-ink hover:border-teal">
              {waiting.length} waiting on reply →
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
          <a href="#/dashboards" className="text-xs font-medium text-teal hover:underline">Full analytics →</a>
          <Button size="sm" disabled={refreshing || summary.loading} onClick={() => refresh(Boolean(hasCurrentWeek))}>
            {refreshing ? 'Generating…' : hasCurrentWeek ? '↻ Refresh' : 'Generate'}
          </Button>
        </div>
      }
    >
      <ErrorNotice error={refreshError || summary.error} />
      {summary.loading && !s ? (
        <Loading />
      ) : !item ? (
        <div className="space-y-1.5 text-[13px] text-muted">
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
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink/90">{item.summary}</p>
        </div>
      )}
      {(m.income != null || m.net != null || m.equity != null) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2.5 text-xs">
          <button type="button" aria-pressed={detail==='income'} onClick={()=>setDetail(detail==='income'?null:'income')} className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums hover:border-teal aria-pressed:ring-1 aria-pressed:ring-teal">
            <span className="text-muted">Income: </span>
            <strong className="text-ink">{money(m.income)}</strong>
          </button>
          <button type="button" aria-pressed={detail==='costs'} onClick={()=>setDetail(detail==='costs'?null:'costs')} className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums hover:border-teal aria-pressed:ring-1 aria-pressed:ring-teal">
            <span className="text-muted">Costs: </span>
            <strong className="text-ink">{money(m.costs)}</strong>
          </button>
          <span className="rounded-lg border border-line bg-paper/70 px-2.5 py-1 tabular-nums">
            <span className="text-muted">Net: </span>
            <strong className={(m.net || 0) < 0 ? 'text-rose-700' : 'text-teal'}>{money(m.net)}</strong>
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

// Notes a recipe step put on Today. Each stays until it is cleared.
function RecipeNotices({ notices, onCleared }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  if (!notices?.length) return null;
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
  return (
    <Card title={<span className="inline-flex items-center gap-1.5">From your recipes <Tag tone="accent" className="tabular-nums">{notices.length}</Tag></span>}>
      <ErrorNotice error={error} />
      <ul className="divide-y divide-line/80">
        {notices.map((n) => (
          <li key={n.id} className="flex items-start justify-between gap-2.5 py-1.5 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              {n.run_id
                ? <a href={`#/recipes/runs/${encodeURIComponent(n.run_id)}`} className="text-[13px] font-medium text-ink hover:text-teal hover:underline">{n.title}</a>
                : <span className="text-[13px] font-medium text-ink">{n.title}</span>}
              {n.message && <p className="whitespace-pre-line break-words text-xs text-muted">{n.message}</p>}
            </div>
            <Button size="sm" disabled={busy === n.id} aria-label={`Clear ${n.title}`} onClick={() => clear(n.id)}>Clear</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function UrgentAttentionBar({ runs }) {
  const importantRuns = (runs || []).filter((r) => r.ai_review?.important || r.status === 'awaiting_approval');
  const rows = importantRuns.map((r) => ({
    id: `run-${r.id}`,
    badge: r.status === 'awaiting_approval' ? 'Decision' : 'Recipe',
    tone: 'warning',
    title: `${r.recipe_name || 'Recipe run'}${r.property_name ? ` · ${r.property_name}` : ''}`,
    sub: r.ai_review?.summary || r.ai_review?.recommendation || 'Needs review',
    href: `#/recipes/runs/${encodeURIComponent(r.id)}`,
  }));
  if (!rows.length) return null;

  return (
    <Card section="attention"
      title={
        <span className="inline-flex items-center gap-1.5">
          <span>Recipe attention</span>
          <Tag tone="warning" className="tabular-nums">
            {rows.length}
          </Tag>
        </span>
      }
      actions={
        <a href="#/recipes/runs" className="text-xs font-medium text-teal hover:underline">Runs →</a>
      }
    >
      <div className="divide-y divide-line/80">
        {rows.slice(0, 3).map((r) => (
          <a
            key={r.id}
            href={r.href}
            className="group -mx-1 flex items-center justify-between gap-2.5 rounded-lg px-1 py-1.5 transition hover:bg-paper/70"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Tag tone={r.tone} className="shrink-0">{r.badge}</Tag>
                <span className="truncate text-[13px] font-medium text-ink group-hover:text-teal">{r.title}</span>
              </div>
              {r.sub && <div className="mt-0.5 truncate text-[11px] text-muted">{r.sub}</div>}
            </div>
            <span className="shrink-0 text-xs font-medium text-teal">Open →</span>
          </a>
        ))}
      </div>
      {rows.length > 3 && (
        <div className="mt-1.5 border-t border-line pt-1.5 text-xs text-muted">
          +{rows.length - 3} more — open <a href="#/recipes/runs" className="font-medium text-teal hover:underline">Recipe Runs</a> to clear them.
        </div>
      )}
    </Card>
  );
}

function DueRow({ i }) {
  return (
    <li>
      <a href={i.href} className="group -mx-1 flex items-center justify-between gap-2 rounded-lg px-1 py-1.5 transition hover:bg-paper/70">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cx(
              'h-2 w-2 shrink-0 rounded-full',
              i.tone === 'danger' ? 'bg-rose-500' : i.tone === 'warning' ? 'bg-amber-500' : i.tone === 'accent' ? 'bg-teal' : 'bg-line',
            )}
          />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-ink group-hover:text-teal">{i.title}</span>
            {i.detail && <span className="block truncate text-[11px] text-muted">{i.detail}</span>}
          </span>
        </span>
        <Tag tone={i.tone} className="shrink-0 tabular-nums">{i.badge || (i.when ? dueLabel(i.when) : 'missing')}</Tag>
      </a>
    </li>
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
      title="This week and coming up"
      actions={
        <div className="flex items-center gap-2 text-xs font-medium">
          <a href="#/tasks" className="text-teal hover:underline">Tasks →</a>
          {showCalendar && <a href="#/viewings" className="text-teal hover:underline">Calendar →</a>}
        </div>
      }
    >
      <div className={cx('grid gap-x-5 gap-y-3', showCalendar && 'lg:grid-cols-2')}>
        <div className="min-w-0">
          <h3 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Tasks and due dates</h3>
          {items.length === 0 ? (
            <p className="text-[13px] text-muted">Nothing due right now. Compliance dates and tasks appear here automatically.</p>
          ) : (
            <ul className="divide-y divide-line/80">{visible.map((i) => <DueRow key={i.id} i={i} />)}</ul>
          )}
          {items.length > 6 && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs font-semibold text-teal hover:underline">
              {showAll ? 'Show less' : `Show all (${items.length})`}
            </button>
          )}
        </div>
        {showCalendar && (
          <div className="min-w-0 lg:border-l lg:border-line lg:pl-5">
            <h3 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Calendar this week</h3>
            {week.length === 0 ? (
              <p className="text-[13px] text-muted">No calendar entries this week.</p>
            ) : (
              <ul className="divide-y divide-line/80">
                {cal.map((v) => (
                  <li key={v.id}>
                    <a href={v.href} className="group -mx-1 flex items-center gap-3 rounded-lg px-1 py-1.5 text-[13px] transition hover:bg-paper/70">
                      <span className="w-12 shrink-0 text-xs tabular-nums text-muted">{dayMonth(calendarDay(v.scheduled_for))}</span>
                      <span className="min-w-0 flex-1 truncate font-medium text-ink group-hover:text-teal">{v.title}</span>
                      {v.category && <span className="shrink-0 text-[11px] text-teal">{v.category}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {week.length > 6 && (
              <button type="button" onClick={() => setShowAllCal((v) => !v)} className="mt-2 text-xs font-semibold text-teal hover:underline">
                {showAllCal ? 'Show less' : `Show all (${week.length})`}
              </button>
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
    <Card title="Reports and workspaces">
      <div className="flex flex-wrap gap-2">
        {links.filter(l=>isOwner||!['#/calls','#/recipes/runs'].includes(l.href)).map((l) => (
          <a
            key={l.href}
            href={l.href}
            className="group rounded-xl border border-line bg-white px-3 py-2 shadow-card transition hover:border-teal/50 hover:shadow-card-hover"
          >
            <div className="flex items-center justify-between gap-1 text-[13px] font-semibold text-ink group-hover:text-teal">
              <span className="truncate">{l.title}</span>
              <span className="shrink-0 text-xs text-muted/60 group-hover:text-teal" aria-hidden="true">→</span>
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
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      <KpiLink href="#/deals" label="Active deals" value={String(active)} hint="Open pipeline" />
      <KpiLink href="#/deal-inbox" label="Deal Inbox" value="—" hint="Connect server" />
      <KpiLink href="#/tasks" label="Projects & Tasks" value="—" hint="Connect server" />
      <KpiLink href="#/portfolio" label="Portfolio" value="—" hint="Connect server" />
    </div>
  );
}

function Dashboard() {
  const cards=useContext(DayContext);
  const {day}=cards;
  const session = useSession();
  const { deals } = useStore();
  const [review, setReview] = useState(false);
  const researchSummary = useResearchSummary(session.isOwner);
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const waiting = useLoad(()=>session.isOwner ? api.get('/api/email/counts',{waiting:true,...filter}) : null, JSON.stringify([filter,session.isOwner]));
  useEffect(()=>{
    if (!session.isOwner) return;
    const refresh = () => { if(!document.hidden) waiting.reload(); };
    window.addEventListener('focus',refresh);
    const interval = setInterval(refresh,60000);
    return ()=>{window.removeEventListener('focus',refresh);clearInterval(interval);};
  },[session.isOwner,waiting.reload]);
  const data = useLoad(async () => {
    const [properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings, notices] = await Promise.all([
      api.get('/api/properties', { ...entityFilter(session), limit: 5000 }).then((rows) => session.property ? rows.filter((p) => p.id === session.property.id) : rows),
      api.get('/api/compliance', { limit: 5000 }),
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/projects', filter),
      loadAll('tasks'),
      api.get('/api/config/settings'),
      api.get('/api/tenancies', { limit: 5000 }),
      session.isOwner ? api.get('/api/freeagent/reconciliation').catch(() => []) : [],
      filter.entity_id ? [] : api.get('/api/follow-ups', { within: 3 }).catch(() => []),
      session.isOwner ? api.get('/api/runs', { limit: 40 }).catch(() => []) : [],
      session.isOwner ? api.get('/api/email', { ...filter, needs_attention: 'true', limit: 500 }).catch(() => []) : [],
      session.isOwner ? loadAll('viewings',{sort:'scheduled_for',dir:'asc'}) : [],
      session.isOwner ? api.get('/api/today-notices').catch(() => []) : [],
    ]);
    return { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings, notices };
  }, JSON.stringify([filter,day]));

  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings, notices } = data.data;

  const propIds = new Map(properties.map((p) => [p.id, p.name]));
  const projIds = new Map(projects.map((p) => [p.id, p.name]));
  const tasksByProject = new Map(projects.map((p) => [p.id, []]));
  for (const task of tasks) tasksByProject.get(task.project_id)?.push(task);
  const propName = (id) => propIds.get(id) ?? '';
  const settingsRules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));

  const items = [
    ...compliance.filter((c) => propIds.has(c.property_id) && c.status !== 'not_needed' && (c.status === 'missing' || (c.next_due && daysUntil(c.next_due) <= 60)))
      .map((c) => ({ id: `c${c.id}`, when: c.next_due, title: `${settingsRules[c.rule_key] || c.rule_key.replace(/_/g, ' ')} · ${propName(c.property_id)}`, detail: c.status === 'missing' ? 'Not on file' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due', href: `#/property/${c.property_id}/compliance`, tone: c.status === 'missing' ? 'danger' : dueTone(c.next_due) })),
    ...tasks.filter((t) => projIds.has(t.project_id) && !t.done_at && t.due_on && daysUntil(t.due_on) <= 14)
      .map((t) => ({ id: `t${t.id}`, when: t.due_on, title: t.name, detail: projIds.get(t.project_id), href: `#/project/${t.project_id}?task=${encodeURIComponent(t.id)}`, tone: dueTone(t.due_on, 3) })),
    ...loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 180)
      .map((l) => ({ id: `l${l.id}`, when: l.fixed_until, title: `Fixed rate ends · ${l.lender}`, detail: propName(l.property_id) || 'Review with broker', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.fixed_until, 60) })),
    ...loans.filter((l) => l.term_end && daysUntil(l.term_end) <= 180)
      .map((l) => ({ id: `lt${l.id}`, when: l.term_end, title: `Loan term ends · ${l.lender}`, detail: propName(l.property_id) || 'Arrange refinance', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.term_end, 60) })),
    ...insurance.filter((i) => i.renews_on && daysUntil(i.renews_on) <= 45)
      .map((i) => ({ id: `i${i.id}`, when: i.renews_on, title: `Insurance renewal · ${i.insurer}`, detail: propName(i.property_id), href: i.property_id ? `#/property/${i.property_id}/insurance` : '#/finance/insurance', tone: dueTone(i.renews_on, 14) })),
    ...tenancies.filter((t) => propIds.has(t.property_id)).flatMap((t) => tenancyFlags(t, settings.tenancy_alerts)
      .filter((f) => f.tone !== 'warning' || f.text.startsWith('Fixed term'))
      .map((f, n) => {
        const term = f.text.startsWith('Fixed term');
        const rest = f.text.split(': ')[1] || '';
        return {
          id: `tn${t.id}${n}`,
          when: term ? t.fixed_term_end : t.start_on && addDays(t.start_on, settings.tenancy_alerts?.depositProtectDays ?? 30),
          title: `${f.text.split(':')[0]} · ${propName(t.property_id)}`,
          detail: term ? rest.charAt(0).toUpperCase() + rest.slice(1) : 'Ask agent for deposit cert',
          href: `#/property/${t.property_id}/tenancy`,
          tone: f.tone,
        };
      })),
    ...payments.filter((r) => r.status === 'missing' && (!filter.entity_id || r.entity_id === filter.entity_id))
      .map((r) => ({ id: `pay${r.statement_id}${r.entity_id}`, when: r.period_end || r.received_on, title: `Agent payment missing · ${r.entity_name}`, detail: `£${Number(r.amount).toFixed(2)} (${dayMonth(r.period_end || r.received_on)})`, href: '#/finance/bank', tone: 'danger' })),
    ...session.entities.filter((e) => !filter.entity_id || e.id === filter.entity_id).flatMap((e) => [
      e.accounts_due && daysUntil(e.accounts_due) <= (settings.company_alerts?.accountsDays ?? 60)
        && { id: `ea${e.id}`, when: e.accounts_due, title: `Accounts due · ${e.name}`, detail: 'Companies House / HMRC', href: `#/entity/${e.id}`, tone: dueTone(e.accounts_due, 21) },
      e.confirmation_due && daysUntil(e.confirmation_due) <= (settings.company_alerts?.confirmationDays ?? 30)
        && { id: `ec${e.id}`, when: e.confirmation_due, title: `Confirmation statement · ${e.name}`, detail: 'Companies House', href: `#/entity/${e.id}`, tone: dueTone(e.confirmation_due, 14) },
    ].filter(Boolean)),
    ...(filter.entity_id ? [] : followUps).map((f) => ({ id: `fu${f.contact_id}`, when: f.due, title: `Follow up · ${f.name}`, detail: [f.kind, f.company].filter(Boolean).join(' · '), href: `#/contact/${f.contact_id}`, tone: f.overdue ? 'warning' : 'neutral' })),
  ].sort((a, b) => (a.when || '0000').localeCompare(b.when || '0000'));

  const live = projects.map((p) => ({ p, prog: projectProgress(tasksByProject.get(p.id)) })).filter((x) => x.prog.done < x.prog.total);
  const overdue = items.filter((i) => i.when && daysUntil(i.when) < 0).length;
  const urgentEmailCount = (attentionEmails || []).filter((e) => e.needs_attention && e.status !== 'done' && e.status !== 'ignored').length;
  const importantRunCount = (runs || []).filter((r) => r.ai_review?.important || r.status === 'awaiting_approval').length;
  const attentionTotal = items.length + urgentEmailCount + importantRunCount + notices.length;
  const activeDeals = deals.filter((d) => !isInactiveDeal(d, settings)).length;
  const newListingsCount = researchSummary.data?.newCount || 0;
  const flagged = (attentionEmails || []).filter((e) => e.needs_attention && e.status !== 'done' && e.status !== 'ignored');
  const attention = [
    ...flagged.map(e=>({id:'mail'+e.id,title:e.subject||e.from_address,detail:e.attention_reason||e.from_address,badge:'Email',href:'#/email/'+e.id,tone:'warning'})),
    ...(runs||[]).filter(r=>r.ai_review?.important||r.status==='awaiting_approval').map(r=>({
      id:'run'+r.id,title:r.recipe_name||'Recipe',detail:r.ai_review?.summary||'Awaiting review',badge:'Recipe',href:'#/recipes/runs/'+r.id,tone:'warning'})),
    ...(data.data.notices || []).map(n=>({
      id:'notice'+n.id,title:n.title,detail:n.message,badge:'Recipe',
      href:n.run_id ? '#/recipes/runs/'+n.run_id : '#/recipes/runs',tone:'accent'})),
    ...items
  ];
  const [start,end]=weekOf(day);
  const week=calendarRows(viewings,tasks).filter(v=>v.status!=='cancelled' && calendarDay(v.scheduled_for)>=start && calendarDay(v.scheduled_for)<end);

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {session.isOwner && <Suspense fallback={null}><PendingApprovalsStrip cards={cards} onChanged={data.reload} /></Suspense>}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <KpiLink
          href="#attention" expanded={review} onReview={()=>setReview(!review)}
          label="Needs attention"
          value={String(attentionTotal)}
          tone={overdue > 0 || urgentEmailCount > 0 ? 'danger' : 'neutral'}
          hint={overdue ? `${overdue} overdue` : urgentEmailCount ? `${urgentEmailCount} flagged email${urgentEmailCount === 1 ? '' : 's'}` : attentionTotal ? 'Review items' : 'All clear'}
        />
        <KpiLink
          href="#/deals"
          label="Deal pipeline"
          value={String(activeDeals)}
          tone="accent"
          hint={newListingsCount > 0 ? `${newListingsCount} new Opportunities` : 'Open board'}
        />
        <KpiLink
          href="#/tasks"
          label="Live projects"
          value={String(live.length)}
          hint={live.some((x) => x.prog.behind) ? 'Some behind plan' : 'On plan'}
        />
        <KpiLink
          href={session.isOwner ? "#/viewings":"#/tasks"}
          label="Calendar this week"
          value={String(week.length)}
          hint={week.find(v=>calendarDay(v.scheduled_for)>=day)?.title || 'Open calendar →'}
        />
        {session.isOwner && <>
          <KpiLink href="#/email?unread=1" label="Emails waiting" value={waiting.data?.emails ?? '—'} hint="Unread emails" />
          <KpiLink href="#/calls?unread=1" label="Calls" value={waiting.data?.calls ?? '—'} hint="Unread calls" />
        </>}
      </div>
      <ErrorNotice error={waiting.error} onRetry={waiting.reload} />
      {review && <BaseCard title="Needs attention" actions={<Button onClick={()=>setReview(false)}>Close</Button>}>
        {attention.length ? <ul className="divide-y divide-line">{attention.map(i=><DueRow key={i.id} i={i}/>)}</ul> : 'All clear'}
      </BaseCard>}

      {session.isOwner && (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          <TodayBriefing key={session.entityId} />
          <WeeklySummaryCard />
        </div>
      )}

      <RecipeNotices notices={notices} onCleared={(id) => data.setData((d) => ({ ...d, notices: d.notices.filter((n) => n.id !== id) }))} />
      {session.isOwner && <UrgentAttentionBar runs={runs} />}
      <WeekAheadCard items={items} week={week} showCalendar />

      <QuickLinksStrip newListingsCount={newListingsCount} />

      {session.entity && (
        <p className="text-xs text-muted">
          Showing <EntityChip id={session.entity.id} /> only. Pick Household to see everything.
        </p>
      )}
    </div>
  );
}
