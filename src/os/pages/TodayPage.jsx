import { MonthsChart } from './Books.jsx';
import { useState } from 'react';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Insights, Loading, PageHeader } from '../components.jsx';
import { addDays, dayMonth, daysUntil, dueLabel, dueTone } from '../format.js';
import { money } from '../fields.js';
import { projectProgress } from './ProjectsPage.jsx';
import { Stat, tenancyFlags } from './PropertyPage.jsx';
import { ApprovalsCard } from './AssistantPage.jsx';
import { GoalsCard } from './PlanningPage.jsx';
import { dealStages, isInactiveDeal, milestoneStage } from '../../lib/defaults.js';

import { useResearchSummary } from '../research.js';
import { useDealReport } from './Investor.jsx';
import { SalesPipelineCard } from './DashboardsPage.jsx';
import { CallsInboxPanel, PendingApprovalsStrip } from '../components/CallsInbox.jsx';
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
      <PageHeader eyebrow={`${date}${session.entity ? ` · ${session.entity.name}` : ''}`} title={`${greeting()}${name ? `, ${name}` : ''}.`} />
      {session.status === 'ready' ? <Dashboard /> : (
        <div className="space-y-2.5">
          <DealPipeline />
          {session.status === 'loading' ? <Loading /> : <ConnectPanel />}
        </div>
      )}
    </>
  );
}

const cash = (n) => (n == null ? 'Unknown' : money(n));
const briefLink = 'font-medium text-teal hover:underline';
const briefLine = 'flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-md border-t border-line/80 px-1 py-1.5 text-[13px] first:border-t-0 -mx-1 transition hover:bg-paper/60';

function SparkleIcon() {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-teal-soft text-teal" aria-hidden="true">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M10 2.25 11.75 7.5 17 9.25l-5.25 1.75L10 16.25 8.25 11 3 9.25 8.25 7.5 10 2.25ZM15.5 13.25l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75.75-2Z" />
      </svg>
    </span>
  );
}

function TodayBriefing() {
  const session = useSession();
  const filter = entityFilter(session);
  const result = useDealReport('/api/investor', filter);
  const nw = useLoad(() => api.get('/api/reports/net-worth', filter), `today-nw-${JSON.stringify(filter)}`);
  const books = useLoad(() => api.get('/api/reports/books', filter).catch(() => null), `today-books-${JSON.stringify(filter)}`);
  const { deals, settings } = useStore();
  if (result.loading) return null;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;
  const { week, health, forecasts, projects, waiting, followUpDays } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const leads = result.data.deals.filter((d) => !d.propertyId && !d.projectId && !isInactiveDeal(d, settings));
  const opportunities = leads
    .filter((d) => !d.missing.length && d.checks.every((c) => c.pass))
    .sort((a, b) => b.score - a.score);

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

  const knownBankRows = enrichedForecasts.filter((f) => f.bankCash != null);
  const totalBankCash = knownBankRows.reduce((sum, f) => sum + f.bankCash, 0);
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
    (d) =>
      !d.projectId &&
      !d.propertyId &&
      d.stage !== 'Dropped' &&
      d.stage === milestoneStage(settings, 'accepted'),
  );
  const droppedRevisit = deals.filter(
    (d) => d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
  );
  const hasAlerts = rentAlerts.length > 0 || over.length > 0 || acceptedDeals.length > 0 || opportunities.length > 0 || droppedRevisit.length > 0;

  return (
    <Card title="Business briefing" subtitle="Reconciled bank cash, reserves, commitments and property net worth">
      <div className="space-y-2">
        <div className="rounded-xl border border-line bg-paper/70 px-3 py-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Cash position</div>
            </div>
            {forecasts.length > 0 && (
              <Tag tone={knownForecasts.length > 0 && totalAvailable < 0 ? 'danger' : 'accent'} className="tabular-nums">
                {forecasts.length} {forecasts.length === 1 ? 'entity' : 'entities'}
              </Tag>
            )}
          </div>

          {!forecasts.length ? (
            <p className="mt-1 text-[13px] text-muted">Add an owning entity in Portfolio to track cash available.</p>
          ) : (
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <a
                href="#/finance/bank"
                title="Matches Finance bank balance (FreeAgent accounts or saved entity balance)"
                className="rounded-lg border border-line/80 bg-white px-2.5 py-1.5 transition hover:border-teal"
              >
                <div className="text-[10.5px] font-medium text-muted">Cash in bank</div>
                <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">
                  {knownBankRows.length > 0 ? money(totalBankCash) : 'Unknown'}
                </div>
                <div className="truncate text-[10.5px] text-muted">Matches Finance →</div>
              </a>
              <div
                title={`Entity reserves (${money(totalReserve)}) + active project commitments (${money(totalCommitted)})`}
                className="rounded-lg border border-line/80 bg-white px-2.5 py-1.5"
              >
                <div className="text-[10.5px] font-medium text-muted">Committed &amp; reserved</div>
                <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">
                  {money(totalReservedAndCommitted)}
                </div>
                <div className="truncate text-[10.5px] text-muted">
                  {money(totalReserve)} res · {money(totalCommitted)} proj
                </div>
              </div>
              <div
                title="Cash in bank minus entity reserves and active project commitments"
                className="rounded-lg border border-line/80 bg-white px-2.5 py-1.5"
              >
                <div className="text-[10.5px] font-medium text-muted">Available after reserves</div>
                {knownForecasts.length > 0 ? (
                  <div className={cx('font-display text-lg font-bold leading-tight tabular-nums', totalAvailable < 0 ? 'text-rose-700' : 'text-teal')}>
                    {money(totalAvailable)}
                  </div>
                ) : (
                  <div className="font-display text-lg font-bold leading-tight text-muted">Unknown</div>
                )}
                <div className="truncate text-[10.5px] text-muted">
                  {hasUnpriced ? 'Before unpriced projects' : 'Bank − reserves − projects'}
                </div>
              </div>
            </div>
          )}

          {enrichedForecasts.length > 0 && (
            <div className="mt-2 divide-y divide-line/80 border-t border-line/80 pt-1">
              {enrichedForecasts.map((f) => (
                <div key={f.entity_id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 py-1 text-[12.5px]">
                  <a href={'#/entity/' + f.entity_id} className={briefLink}>
                    {f.name}
                  </a>
                  <span className="flex flex-wrap items-center gap-x-2 tabular-nums text-muted">
                    <span>Bank {cash(f.bankCash)}</span>
                    <span>·</span>
                    <span>Res/Proj {money(f.reservedTotal)}</span>
                    <span>·</span>
                    <strong className={cx(f.avail != null && f.avail < 0 ? 'text-rose-700' : 'text-ink')}>
                      {cash(f.avail)} avail{f.available == null && f.knownHeadroom != null ? ' (excl. unpriced)' : ''}
                    </strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {forecasts
          .filter((f) => f.incomplete.length > 0)
          .map((f) => (
            <Notice key={f.entity_id} tone="warning">
              Available cash is unknown. Check costs for {f.incomplete.join(', ')}.
            </Notice>
          ))}
      </div>

      <div className="mt-2.5 border-t border-line pt-2.5">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Net worth by property</span>
          {knownProps.length > 0 && (
            <span className="text-xs font-semibold tabular-nums text-teal">{money(totalPropEquity)} total equity</span>
          )}
        </div>
        {nw.loading && !nw.data ? (
          <p className="text-xs text-muted">Loading property net worth…</p>
        ) : nw.error ? (
          <p className="text-xs text-rose-700">Couldn't load net worth breakdown.</p>
        ) : propRows.length === 0 ? (
          <p className="text-xs text-muted">No properties on file yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {propRows.map((p) => {
              const pct = p.equity != null ? Math.min(100, Math.round((Math.abs(p.equity) / maxAbsEquity) * 100)) : 0;
              return (
                <li key={p.property_id}>
                  <a href={`#/property/${p.property_id}/value`} className="group block rounded-lg px-1.5 py-1 transition hover:bg-paper/80">
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="min-w-0 truncate font-medium text-ink group-hover:text-teal">{p.name}</span>
                      <span className={cx('shrink-0 font-semibold tabular-nums', p.equity != null && p.equity < 0 ? 'text-rose-700' : 'text-ink')}>
                        {p.equity != null ? money(p.equity) : 'Unknown'}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                        <div
                          className={cx('h-full rounded-full transition-all', p.equity != null && p.equity < 0 ? 'bg-rose-500' : 'bg-gradient-to-r from-teal to-emerald-500')}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">
                        {p.value != null ? `${money(p.value)} val` : 'No val'}{p.debt ? ` · ${money(p.debt)} debt` : ''}
                      </span>
                    </div>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(result.data.missingInputs || []).map((m,i) =>
        <a key={i} className={briefLine} href={'#/property/'+m.id}>
          <span>{m.name} · {m.property_name}</span><strong className="text-amber-800">Could not start · {m.problem}</strong>
        </a>)}
      {result.data.automations?.length > 0 && <div className="mt-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">Automation activity</div>
        {result.data.automations.map(r=><a key={r.id} className={briefLine} href={'#/recipes/runs/'+r.id}>
          <span>{[r.name,r.property_name].filter(Boolean).join(' · ')}</span>
          <span className={r.status==='failed'?'text-rose-700':'text-teal'}>
            {r.status==='failed'?'Review failure':r.status}{r.wake_at ? ' · '+dayMonth(r.wake_at.slice(0,10)) : ''}
          </span>
        </a>)}
      </div>}
      {hasAlerts && (
        <div className="mt-2.5 border-t border-line pt-1">
          {rentAlerts.map((h) => (
            <a key={h.id} className={briefLine} href={'#/property/' + h.id + '/tenancy'}>
              <span className="min-w-0 truncate text-ink">{h.name}</span>
              <span className="text-xs font-medium tabular-nums text-amber-700">Agreed rent {cash(h.target - h.rent)}/mo below appraisal</span>
            </a>
          ))}
          {over.map((p) => (
            <a key={p.id} className={briefLine} href={'#/project/' + p.id}>
              <span className="min-w-0 truncate text-ink">{p.name}</span>
              <strong className="text-xs font-semibold tabular-nums text-rose-700">{cash(p.spent - p.budget)} over budget</strong>
            </a>
          ))}
          {acceptedDeals.map((d) => (
            <a
              className={briefLine}
              key={d.id}
              href={
                '#/deal/' +
                d.id +
                (d.needsAppraisal ? '/brr' : '?purchase=1' +
                  (session.entity ? '&buyer=' + encodeURIComponent(session.entity.id) : ''))
              }
            >
              <span className="min-w-0 truncate text-ink">{d.address} · {d.needsAppraisal ? 'Finish appraisal' : 'Start purchase'}</span>
              <Tag tone="info">Not yet reserved</Tag>
            </a>
          ))}
          {opportunities.slice(0, 3).map((d) => (
            <a className={briefLine} href={'#/deal/' + d.id} key={d.id}>
              <span className="min-w-0 truncate text-ink">{d.address} · Meets buy box</span>
              <span className="text-xs font-semibold tabular-nums text-teal">{cash(d.monthly)}/mo est.</span>
            </a>
          ))}
          {droppedRevisit.map((d) => (
            <a key={d.id} className={briefLine} href={'#/deal/' + d.id}>
              <span className="min-w-0 truncate text-ink">Revisit {d.address}</span>
              <span className="text-xs font-semibold tabular-nums text-teal">down {cash(d.rejectedAtPrice - d.askingPrice)}</span>
            </a>
          ))}
        </div>
      )}

      <details className="mt-2 border-t border-line pt-2 text-[13px]">
        <summary className="cursor-pointer font-semibold text-ink">
          Last seven days · <span className="tabular-nums text-muted">{week.reduce((n, w) => n + w.completed, 0)} tasks completed</span>
        </summary>
        <div className="mt-1">
          {week.map((w) => (
            <a key={w.id} className={briefLine} href={'#/project/' + w.id}>
              <span className="min-w-0 truncate font-medium text-ink">{w.name}</span>
              <span className="text-xs tabular-nums text-muted">
                {w.completed} done · {w.overdue} overdue · {w.next || 'No due date'}
              </span>
            </a>
          ))}
        </div>
      </details>

      <Insights entity_id={session.entity?.id} />

      <details className="mt-2 border-t border-line pt-2 text-[13px]">
        <summary className="cursor-pointer font-semibold text-ink">
          Waiting on others · <span className="tabular-nums text-muted">{waiting.length} possible follow-ups</span>
        </summary>
        <p className="mt-1.5 text-xs text-muted">
          No later message recorded in the same mailbox and thread. Check for replies elsewhere.
          {' '}<a className={briefLink} href="#/settings/email">Follow-up delay · {followUpDays || 0} days</a>
        </p>
        <div className="mt-1">
          {waiting.map((e) => (
            <a className={briefLine} key={e.id} href={'#/email/' + e.id}>
              <span className="min-w-0 break-words">
                <strong className="font-medium text-ink">{e.subject || 'Open email'}</strong>
                <span className="block text-xs text-muted">
                  {[e.property_name, e.to_addresses.join(', '), e.days === 0 ? 'Sent today' : e.days + (e.days === 1 ? ' day ago' : ' days ago')].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className={cx(briefLink, 'text-xs shrink-0')}>{e.has_draft ? 'Review draft' : 'Review thread'} →</span>
            </a>
          ))}
        </div>
      </details>
    </Card>
  );
}

function WeeklySummaryCard() {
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
    <Card
      title={
        <span className="inline-flex items-center gap-1.5">
          <SparkleIcon />
          <span>Monthly performance summary</span>
          <Tag tone="neutral">{scopeLabel}</Tag>
        </span>
      }
      subtitle={item ? `Week ${item.week_key} · ${new Date(item.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Generated weekly on Friday at 6pm'}
      actions={
        <Button size="sm" disabled={refreshing || summary.loading} onClick={() => refresh(Boolean(hasCurrentWeek))}>
          {refreshing ? 'Generating…' : hasCurrentWeek ? '↻ Refresh' : 'Generate summary'}
        </Button>
      }
    >
      <ErrorNotice error={refreshError || summary.error} />
      {summary.loading && !s ? (
        <Loading />
      ) : !item ? (
        <div className="space-y-1.5 text-[13px] text-muted">
          <p>No weekly performance summary has been generated yet for <strong>{scopeLabel}</strong>. Automatic summaries run every Friday at 6pm.</p>
          <p className="text-xs">Click <strong>Generate summary</strong> above to create one now using your current monthly figures.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {!hasCurrentWeek && (
            <Notice>
              Showing the previous week's summary ({item.week_key}). This week's summary runs Friday at 6pm, or click Refresh to generate it now.
            </Notice>
          )}
          <p className="whitespace-pre-wrap text-[13px] leading-snug text-ink/90">{item.summary}</p>

        </div>
      )}
          {(m.income != null || m.net != null || m.equity != null) && (
            <div className="grid grid-cols-2 gap-1.5 border-t border-line pt-2 sm:grid-cols-4">
              <div className="min-w-0 rounded-lg border border-line/80 bg-white px-2.5 py-1.5">
                <div className="truncate text-[10.5px] font-medium text-muted">Month income</div>
                <div className="truncate font-display text-lg font-bold leading-tight tabular-nums text-ink">{money(m.income)}</div>
              </div>
              <div className="min-w-0 rounded-lg border border-line/80 bg-white px-2.5 py-1.5">
                <div className="truncate text-[10.5px] font-medium text-muted">Month costs</div>
                <div className="truncate font-display text-lg font-bold leading-tight tabular-nums text-ink">{money(m.costs)}</div>
              </div>
              <div className="min-w-0 rounded-lg border border-line/80 bg-white px-2.5 py-1.5">
                <div className="truncate text-[10.5px] font-medium text-muted">Month net</div>
                <div className={cx('truncate font-display text-lg font-bold leading-tight tabular-nums', (m.net || 0) < 0 ? 'text-rose-700' : 'text-teal')}>{money(m.net)}</div>
              </div>
              <div className="min-w-0 rounded-lg border border-line/80 bg-white px-2.5 py-1.5">
                <div className="truncate text-[10.5px] font-medium text-muted">{scopeType === 'property' ? 'Property equity' : 'Portfolio equity'}</div>
                <div className="truncate font-display text-lg font-bold leading-tight tabular-nums text-ink">{money(m.equity)}</div>
              </div>
            </div>
          )}
      {!!s?.months?.length && <div className="mt-2"><MonthsChart months={s.months} height={175}/></div>}
    </Card>
  );
}

function RecipeDecisionsCard({ runs }) {
  const decisionRuns = (runs || []).filter(
    (r) => r.status === 'awaiting_approval' || r.ai_review?.recommendation,
  );
  if (!decisionRuns.length) return null;
  return (
    <section
      aria-label="Recipe decisions"
      className="rounded-xl border border-amber-300/80 bg-amber-50/60 p-2.5 shadow-card sm:p-3"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
          <h2 className="text-[13px] font-semibold text-ink sm:text-sm">Needs your decision · Recipes</h2>
          <Tag tone="warning" className="tabular-nums">{decisionRuns.length}</Tag>
        </div>
        <a href="#/recipes/runs" className="text-xs font-medium text-teal hover:underline">All runs →</a>
      </div>
      <div className="space-y-1.5">
        {decisionRuns.slice(0, 6).map((r) => (
          <a
            key={r.id}
            href={`#/recipes/runs/${encodeURIComponent(r.id)}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/90 bg-white px-2.5 py-2 transition hover:border-teal"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-ink">
                  {r.recipe_name || 'Recipe run'}
                  {r.property_name ? ` · ${r.property_name}` : ''}
                </span>
                <Tag tone={r.status === 'awaiting_approval' ? 'warning' : 'accent'}>
                  {r.status === 'awaiting_approval' ? 'Awaiting approval' : 'AI reviewed'}
                </Tag>
              </div>
              {(r.ai_review?.recommendation || r.ai_review?.summary) && (
                <p className="mt-0.5 truncate text-xs text-muted">
                  {r.ai_review.recommendation || r.ai_review.summary}
                </p>
              )}
            </div>
            <span className="shrink-0 text-xs font-medium text-teal">Review →</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function AttentionUrgentCard({ emails, runs }) {
  const urgentEmails = (emails || []).filter((e) => e.needs_attention && e.status !== 'done' && e.status !== 'ignored');
  const importantRuns = (runs || []).filter((r) => r.ai_review?.important);
  if (!urgentEmails.length && !importantRuns.length) return null;
  const total = urgentEmails.length + importantRuns.length;

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-1.5">
          <span>Needs your attention</span>
          <Tag tone={urgentEmails.some((e) => e.attention_level === 'urgent') ? 'solidDanger' : 'warning'} className="tabular-nums">
            {total}
          </Tag>
        </span>
      }
      subtitle="Urgent emails and important AI-reviewed recipe updates"
      actions={<a href="#/email" className="text-xs font-medium text-teal hover:underline">Email inbox →</a>}
    >
      <div className="divide-y divide-line/80">
        {urgentEmails.slice(0, 8).map((e) => (
          <a
            key={`em-${e.id}`}
            href={`#/email/${encodeURIComponent(e.id)}`}
            className="group -mx-1 flex items-start justify-between gap-2.5 rounded-lg px-1 py-1.5 transition hover:bg-paper/70"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag tone={e.attention_level === 'urgent' ? 'solidDanger' : 'warning'}>
                  {e.attention_level === 'urgent' ? 'Urgent' : 'Attention'}
                </Tag>
                <span className="truncate text-[13px] font-medium text-ink group-hover:text-teal">
                  {e.subject || '(no subject)'}
                </span>
              </div>
              <div className="mt-0.5 truncate text-xs text-muted">
                {[e.from_name || e.from_address, e.property_name, e.attention_reason].filter(Boolean).join(' · ')}
              </div>
            </div>
            <span className="shrink-0 text-xs font-medium text-teal">Open →</span>
          </a>
        ))}
        {importantRuns.slice(0, 6).map((r) => (
          <a
            key={`run-${r.id}`}
            href={`#/recipes/runs/${encodeURIComponent(r.id)}`}
            className="group -mx-1 flex items-start justify-between gap-2.5 rounded-lg px-1 py-1.5 transition hover:bg-paper/70"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag tone="warning">Important</Tag>
                <span className="truncate text-[13px] font-medium text-ink group-hover:text-teal">
                  {r.recipe_name || 'Recipe run'}
                  {r.property_name ? ` · ${r.property_name}` : ''}
                </span>
              </div>
              {(r.ai_review?.summary || r.ai_review?.reason || r.ai_review?.recommendation) && (
                <div className="mt-0.5 truncate text-xs text-muted">
                  {r.ai_review.summary || r.ai_review.reason || r.ai_review.recommendation}
                </div>
              )}
            </div>
            <span className="shrink-0 text-xs font-medium text-teal">Open →</span>
          </a>
        ))}
      </div>
    </Card>
  );
}

function UpcomingViewingsCard({ viewings }) {
  const nowMs = Date.now();
  const weekMs = nowMs + 7 * 86400000;
  const upcoming = (viewings || [])
    .filter((v) => {
      if (v.status === 'cancelled') return false;
      const ts = Date.parse(v.scheduled_for);
      return Number.isFinite(ts) && ts >= nowMs && ts <= weekMs;
    })
    .sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for));

  return (
    <Card
      title="Upcoming viewings"
      subtitle="Next 7 days"
      actions={<a href="#/viewings" className="text-xs font-medium text-teal hover:underline">Calendar →</a>}
    >
      {upcoming.length === 0 ? (
        <p className="text-[13px] text-muted">Nothing scheduled in the next 7 days.</p>
      ) : (
        <ul className="divide-y divide-line/80">
          {upcoming.slice(0, 8).map((v) => {
            const isEvent = v.event_type === 'event';
            return (
              <li key={v.id}>
                <a
                  href={`#/viewings/${encodeURIComponent(v.id)}`}
                  className="group -mx-1 flex items-start justify-between gap-2 rounded-lg px-1 py-1.5 transition hover:bg-paper/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-ink group-hover:text-teal">{v.title}</span>
                      <Tag tone={isEvent ? 'info' : 'accent'} className="py-0 text-[10px]">
                        {isEvent ? 'Event' : 'Viewing'}
                      </Tag>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted">
                      {new Date(v.scheduled_for).toLocaleString('en-GB', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {v.address ? ` · ${v.address}` : ''}
                    </div>
                  </div>
                  {v.calendar_target && (
                    <Tag tone="neutral" className="shrink-0 capitalize">{v.calendar_target}</Tag>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Dashboard() {
  const session = useSession();
  const [showAll, setShowAll] = useState(false);
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const data = useLoad(async () => {
    const [properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings] = await Promise.all([
      api.get('/api/properties', { ...entityFilter(session), limit: 5000 }).then((rows) => session.property ? rows.filter((p) => p.id === session.property.id) : rows),
      api.get('/api/compliance', { limit: 5000 }),
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/projects', filter),
      api.get('/api/tasks', { limit: 5000 }),
      api.get('/api/config/settings'),
      api.get('/api/tenancies', { limit: 5000 }),
      session.isOwner ? api.get('/api/freeagent/reconciliation').catch(() => []) : [],
      filter.entity_id ? [] : api.get('/api/follow-ups', { within: 3 }).catch(() => []),
      session.isOwner ? api.get('/api/runs', { limit: 40 }).catch(() => []) : [],
      session.isOwner ? api.get('/api/email', { needs_attention: 'true', limit: 30 }).catch(() => []) : [],
      session.isOwner ? api.get('/api/viewings', { limit: 200, sort: 'scheduled_for', dir: 'asc' }).catch(() => []) : [],
    ]);
    return { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings };
  }, JSON.stringify(filter));
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps, runs, attentionEmails, viewings } = data.data;
  const propIds = new Map(properties.map(p => [p.id, p.name]));
  const projIds = new Map(projects.map(p => [p.id, p.name]));
  const tasksByProject = new Map(projects.map(p => [p.id, []]));
  for (const task of tasks) tasksByProject.get(task.project_id)?.push(task);
  const propName = (id) => propIds.get(id) ?? '';
  const settingsRules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));

  const items = [
    ...compliance.filter((c) => propIds.has(c.property_id) && c.status !== 'not_needed' && (c.status === 'missing' || (c.next_due && daysUntil(c.next_due) <= 60)))
      .map((c) => ({ id: `c${c.id}`, when: c.next_due, title: `${settingsRules[c.rule_key] || c.rule_key.replace(/_/g, ' ')} · ${propName(c.property_id)}`, detail: c.status === 'missing' ? 'Not on file' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due', href: `#/property/${c.property_id}/compliance`, tone: c.status === 'missing' ? 'danger' : dueTone(c.next_due) })),
    ...tasks.filter((t) => projIds.has(t.project_id) && !t.done_at && t.due_on && daysUntil(t.due_on) <= 14)
      .map((t) => ({ id: `t${t.id}`, when: t.due_on, title: t.name, detail: projIds.get(t.project_id), href: `#/project/${t.project_id}?task=${encodeURIComponent(t.id)}`, tone: dueTone(t.due_on, 3) })),
    ...loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 180)
      .map((l) => ({ id: `l${l.id}`, when: l.fixed_until, title: `Fixed rate ends · ${l.lender}`, detail: propName(l.property_id) || 'Review with your broker', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.fixed_until, 60) })),
    ...loans.filter((l) => l.term_end && daysUntil(l.term_end) <= 180)
      .map((l) => ({ id: `lt${l.id}`, when: l.term_end, title: `Loan term ends · ${l.lender}`, detail: propName(l.property_id) || 'Arrange refinance or repayment', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.term_end, 60) })),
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
          detail: term ? rest.charAt(0).toUpperCase() + rest.slice(1) : 'Ask the letting agent for the protection certificate',
          href: `#/property/${t.property_id}/tenancy`,
          tone: f.tone,
        };
      })),
    ...payments.filter((r) => r.status === 'missing' && (!filter.entity_id || r.entity_id === filter.entity_id))
      .map((r) => ({ id: `pay${r.statement_id}${r.entity_id}`, when: r.period_end || r.received_on, title: `Agent payment not in the bank · ${r.entity_name}`, detail: `£${Number(r.amount).toFixed(2)} for the statement ending ${dayMonth(r.period_end || r.received_on)}`, href: '#/finance/bank', tone: 'danger' })),
    ...session.entities.filter((e) => !filter.entity_id || e.id === filter.entity_id).flatMap((e) => [
      e.accounts_due && daysUntil(e.accounts_due) <= (settings.company_alerts?.accountsDays ?? 60)
        && { id: `ea${e.id}`, when: e.accounts_due, title: `Company accounts due · ${e.name}`, detail: 'File with Companies House (and the CT600 with HMRC)', href: `#/entity/${e.id}`, tone: dueTone(e.accounts_due, 21) },
      e.confirmation_due && daysUntil(e.confirmation_due) <= (settings.company_alerts?.confirmationDays ?? 30)
        && { id: `ec${e.id}`, when: e.confirmation_due, title: `Confirmation statement due · ${e.name}`, detail: 'File with Companies House', href: `#/entity/${e.id}`, tone: dueTone(e.confirmation_due, 14) },
    ].filter(Boolean)),
    ...(filter.entity_id ? [] : followUps).map((f) => ({ id: `fu${f.contact_id}`, when: f.due, title: `Follow up · ${f.name}`, detail: [f.kind, f.company, f.lastContact ? `last contact ${dayMonth(f.lastContact)}` : null].filter(Boolean).join(' · '), href: `#/contact/${f.contact_id}`, tone: f.overdue ? 'warning' : 'neutral' })),
  ].sort((a, b) => (a.when || '0000').localeCompare(b.when || '0000'));

  const live = projects.map((p) => ({ p, prog: projectProgress(tasksByProject.get(p.id)) })).filter((x) => x.prog.done < x.prog.total);
  const overdue = items.filter((i) => i.when && daysUntil(i.when) < 0).length;
  const urgentEmailCount = (attentionEmails || []).filter((e) => e.needs_attention && e.status !== 'done' && e.status !== 'ignored').length;
  const importantRunCount = (runs || []).filter((r) => r.ai_review?.important).length;
  const attentionTotal = items.length + urgentEmailCount + importantRunCount;

  return (
    <div className="space-y-2 sm:space-y-2.5">
      {session.isOwner && <PendingApprovalsStrip onChanged={data.reload} />}
      {session.isOwner && <RecipeDecisionsCard runs={runs} />}
      <div className="grid grid-cols-2 gap-2 sm:gap-2.5 lg:grid-cols-4">
        <a className="rounded-xl hover:ring-2 hover:ring-teal" href={urgentEmailCount ? '#/email' : importantRunCount ? '#/recipes/runs' : '#/tasks'}><Stat label="Needs attention" value={String(attentionTotal)} hint={overdue ? `${overdue} overdue` : urgentEmailCount ? `${urgentEmailCount} flagged email${urgentEmailCount === 1 ? '' : 's'}` : 'Nothing overdue'} /></a>
        <a className="rounded-xl hover:ring-2 hover:ring-teal" href="#/portfolio"><Stat label="Properties" value={String(properties.length)} hint={session.entity ? session.entity.name : `${session.entities.length} entities`} /></a>
        <a className="rounded-xl hover:ring-2 hover:ring-teal" href="#/tasks"><Stat label="Live projects" value={String(live.length)} hint={live.some((x) => x.prog.behind) ? 'Some behind plan' : 'On plan'} /></a>
        <a className="rounded-xl hover:ring-2 hover:ring-teal" href="#/finance/loans"><Stat label="Borrowing" value={`£${Math.round(loans.reduce((t, l) => t + (l.balance || 0), 0)).toLocaleString('en-GB')}`} hint={`${loans.length} loan${loans.length === 1 ? '' : 's'}`} /></a>
      </div>
      {session.isOwner && <AttentionUrgentCard emails={attentionEmails} runs={runs} />}
      {session.isOwner && (
        <div className="grid items-start gap-2 sm:gap-2.5 lg:grid-cols-2">
          <TodayBriefing key={session.entityId} />
          <WeeklySummaryCard />
        </div>
      )}
      <div className="grid gap-2 sm:gap-2.5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-2 sm:space-y-2.5">
          {session.isOwner && <ResearchBrief />}
          {session.isOwner && <CallsInboxPanel />}
          <Card title="Coming up" subtitle="Everything due">
            {items.length === 0 ? <p className="text-[13px] text-muted">Nothing due. Add compliance dates, loans and policies on each property to fill this in.</p> : (
              <ul className="divide-y divide-line/80">
                {items.slice(0, showAll ? undefined : 9).map((i) => (
                  <li key={i.id}>
                    <a href={i.href} className="group -mx-1 flex items-center justify-between gap-2.5 rounded-lg px-1 py-1.5 transition hover:bg-paper/70">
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
                      <Tag tone={i.tone} className="shrink-0 tabular-nums">{i.when ? dueLabel(i.when) : 'missing'}</Tag>
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {items.length > 9 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1.5 text-xs font-semibold text-teal hover:underline">
                {showAll ? 'Show less' : `Show all (${items.length})`}
              </button>
            )}
          </Card>
          {session.isOwner && <Digest />}
        </div>
        <div className="min-w-0 space-y-2 sm:space-y-2.5">
          {session.isOwner && <UpcomingViewingsCard viewings={viewings} />}
          {session.isOwner && <ApprovalsCard onTaskCreated={data.reload} />}
          <Card title="Live projects" actions={<a href="#/projects" className="text-xs font-medium text-teal hover:underline">Board</a>}>
            {live.length === 0 ? <p className="text-[13px] text-muted">No projects running.</p> : (
              <div className="divide-y divide-line/80">
                {live.map(({ p, prog }) => (
                  <a key={p.id} href={`#/project/${p.id}`} className="group -mx-1 block rounded-lg px-1 py-1.5 transition hover:bg-paper/70">
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="min-w-0 truncate font-medium text-ink group-hover:text-teal">{p.name}</span>
                      <Tag tone={prog.behind ? 'warning' : 'neutral'} className="shrink-0">{prog.stage}</Tag>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                      <div className="h-full rounded-full bg-gradient-to-r from-teal to-emerald-500" style={{ width: `${(prog.done / prog.total) * 100}%` }} />
                    </div>
                    <div className={cx('mt-1 text-[11px] tabular-nums', prog.behind ? 'font-medium text-amber-700' : 'text-muted')}>
                      {prog.behind ? `${prog.behind} days behind` : prog.next ? `Next: ${prog.next.name}, ${dayMonth(prog.next.due_on)}` : ''}
                    </div>
                  </a>
                ))}
              </div>
            )}
          </Card>
          <SalesPipelineCard compact dealStageMeta={settings.deal_stage_meta || {}} />
          <DealPipeline compact />
          {session.isOwner && <GoalsCard />}
        </div>
      </div>
      {session.entity && <p className="text-xs text-muted">Showing <EntityChip id={session.entity.id} /> only. Pick Household to see everything.</p>}
    </div>
  );
}

function DealPipeline({ compact }) {
  const { deals, settings } = useStore();
  const stages = dealStages(settings).filter((s) => s !== 'Dropped');
  const count = (s) => deals.filter((d) => d.stage === s).length;
  const recent = [...deals].filter((d) => !isInactiveDeal(d, settings)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, compact ? 3 : 5);
  return (
    <Card title="Deal pipeline" actions={<a href="#/deals" className="text-xs font-medium text-teal hover:underline">All deals</a>}>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 lg:grid-cols-3">
        {stages.map((s) => (
          <div key={s} className="rounded-lg border border-line/70 bg-paper/70 px-2.5 py-1.5">
            <div className="truncate text-[10.5px] font-medium text-muted">{s}</div>
            <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{count(s)}</div>
          </div>
        ))}
      </div>
      {recent.length > 0 && (
        <ul className="mt-2 divide-y divide-line/80">
          {recent.map((d) => (
            <li key={d.id}>
              <a href={`#/deal/${d.id}`} className="group -mx-1 flex items-center justify-between gap-2 rounded-md px-1 py-1.5 text-[13px] transition hover:bg-paper/70">
                <span className="min-w-0 truncate font-medium text-ink group-hover:text-teal">{d.address}</span>
                <Tag tone="neutral" className="shrink-0">{d.stage}</Tag>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** New and reduced listings from portal alerts, scored against the buy box. */
function ResearchBrief() {
  const summary = useResearchSummary(true);
  const s = summary.data;
  if (summary.error) return <ErrorNotice error={summary.error} onRetry={summary.reload} />;
  if (!s) return null;
  if (!s.total && !s.newCount && !s.shortlisted) return <a className="block text-[13px] font-medium text-teal hover:underline" href="#/settings/research">Set up postcode searches with Hermes →</a>;
  return (
    <Card
      title="Opportunities"
      subtitle={(s.schedulerEnabled === false ? 'Automatic searches are off' : s.scheduled + ' scheduled searches') + (s.running ? ' · ' + s.running + ' running' : '')}
      actions={<a href="#/settings/research" className="text-xs font-medium text-teal hover:underline">Manage searches</a>}
    >
      <div className="flex flex-wrap gap-3 text-[13px] font-medium text-teal">
        <a href="#/deal-inbox" className="tabular-nums hover:underline">{s.newCount} new listings →</a>
        <a href="#/deal-inbox?status=shortlisted" className="tabular-nums hover:underline">{s.shortlisted} shortlisted →</a>
      </div>
      {s.attention > 0 && (
        <a className="mt-1.5 block text-xs font-medium text-amber-700 hover:underline" href="#/settings/research">
          {s.attention} searches had failed or incomplete checks. Open run reports →
        </a>
      )}
    </Card>
  );
}

function Digest() {
  const d = useDealReport('/api/digest');
  if (d.loading || d.error) return null;
  const r = d.data;
  return (
    <Card
      title="New listings"
      subtitle={`Since ${new Date(r.since).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}, scored against your buy box${r.hidden ? ` · ${r.hidden} under ${r.minScore} hidden` : ''}`}
      actions={<a href="#/deals" className="text-xs font-medium text-teal hover:underline">All deals</a>}
    >
      {r.items.length === 0 ? (
        <p className="text-[13px] text-muted">
          No new or reduced deals. Check the <a className="text-teal hover:underline" href="#/deal-inbox">Opportunities</a> for research matches.
        </p>
      ) : (
        <ul className="divide-y divide-line/80">
          {r.items.map((i) => (
            <li key={i.id}>
              <a href={`#/deal/${i.id}`} className="group -mx-1 flex items-center gap-2.5 rounded-lg px-1 py-1.5 transition hover:bg-paper/70">
                <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums', i.score >= 70 ? 'bg-lime text-ink' : i.score >= 50 ? 'bg-teal-soft text-teal' : 'bg-paper text-muted')}>
                  {i.score ?? '—'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink group-hover:text-teal">{i.address}</span>
                  <span className="block truncate text-[11px] text-muted">{i.mode === 'incomplete' ? 'Needs appraisal' : i.reasons.filter((x) => x.ok !== null).slice(0, 3).map((x) => x.text).join(' · ')}</span>
                </span>
                <span className="shrink-0 text-right text-[13px] font-semibold tabular-nums text-ink">
                  {i.price ? '£' + i.price.toLocaleString('en-GB') : 'Price unknown'}
                  {i.why === 'reduced' && <span className="block text-[11px] font-medium text-amber-700">was £{Number(i.was).toLocaleString('en-GB')}</span>}
                  {i.why === 'new' && <span className="block text-[11px] font-normal text-muted">new</span>}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
