import {closedByDefault} from '../../lib/dealRetention.js';
// Dashboards: HubSpot-style switcher across built-in Finance/Sales dashboards and
// user-created Custom Dashboards housing saved custom reports.
import { Fragment, useCallback, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Select, Tabs, Tag, cx, TextButton, IconButton, DataTable, Input, Caret, Heading, FigureRow } from '../../components/ui.jsx';
import { dealStages } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { entityFilter, useSession } from '../session.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { COSTS, CategoryList, INCOME, KpiTile, MonthsChart, PropertyTable, SyncBar, gbp, taxYears, useBehindBooks, useBooks } from './Books.jsx';
import { DefaultDates, DefaultDatesModal, useFinancePeriod } from '../components/FinancePeriod.jsx';
import { Behind, DealList, ReportWithRecords } from '../components/Behind.jsx';
import { useReport } from '../components/ReportMenu.jsx';
import { isWide } from '../../lib/reportWidths.js';
import OnToday from '../components/OnToday.jsx';
import { useReportFilter } from '../components/ReportEdit.jsx';
import { DEFAULT_DATES, defaultPeriod } from '../../lib/financePeriods.js';
import { todayIso } from '../format.js';
import { AddReportsToDashboardModal, DashboardFormModal } from '../components/CustomDashboardModals.jsx';
import { navigate } from '../../router.js';
import { CHART, SERIES, TOOLTIP } from '../../lib/chartColours.js';

const WIDGETS = [
  { id: 'kpis', label: 'Headline figures' },
  { id: 'pnl_months', label: 'Money in and out by month' },
  { id: 'freeagent_pnl', label: 'Profit and loss from FreeAgent' },
  { id: 'cashflow', label: 'Rental cashflow forecast' },
  { id: 'rent_by_property', label: 'Profit by property' },
  { id: 'costs_by_category', label: 'Biggest costs' },
  { id: 'unexplained', label: 'Lines to explain in FreeAgent' },
];
const AXIS = { fontSize: 12, fill: CHART.axis };

export function SalesPipelineCard({ compact = false, dealStageMeta: propMeta = null, entityId }) {
  const session = useSession();
  const owner = entityId || session.entity?.id;
  const { deals, settings: storeSettings } = useStore();
  const metaLoad = useLoad(
    () => (propMeta ? Promise.resolve(propMeta) : api.get('/api/config/settings').then((all) => all.deal_stage_meta || {}).catch(() => ({}))),
    `sales-stage-meta-${propMeta ? 'prop' : 'fetch'}`,
  );

  const [stage, setStage] = useState(null); // whose deals are open over the page
  const close = useCallback(() => setStage(null), []);
  const metaMap = propMeta || metaLoad.data || {};
  const stages = dealStages(storeSettings);
  const nonClosedCount = Math.max(1, stages.filter((s) => s !== 'Dropped').length - 1);

  const metaFor = (stageName) => {
    const idx = stages.indexOf(stageName);
    const raw = metaMap[stageName] || metaMap[String(stageName || '').toLowerCase()] || {};
    const defaultPct = stageName === 'Dropped' ? 0 : idx >= 0 ? Math.round((idx / nonClosedCount) * 100) : 0;
    const completionPct = raw.completionPct != null && Number.isFinite(Number(raw.completionPct))
      ? Math.max(0, Math.min(100, Number(raw.completionPct)))
      : defaultPct;
    const closed = raw.closed !== undefined ? Boolean(raw.closed) : closedByDefault(stageName);
    const won = raw.won !== undefined ? Boolean(raw.won) : stageName === 'Refinanced';
    return { completionPct, closed, won };
  };

  const realDeals = deals.filter((d) => !d.sample);
  const scopedDeals = (realDeals.length || session.status === 'ready' ? realDeals : deals)
    .filter((d) => !owner || !d.buyerId || d.buyerId === owner);

  let activeCount = 0;
  let closedCount = 0;
  let wonCount = 0;
  let weightedValue = 0;
  let rawActiveValue = 0;

  const byStage = new Map(stages.map((s) => [s, { stage: s, count: 0, value: 0, weighted: 0, ...metaFor(s) }]));
  for (const d of scopedDeals) {
    const s = d.stage || 'Lead';
    if (!byStage.has(s)) byStage.set(s, { stage: s, count: 0, value: 0, weighted: 0, ...metaFor(s) });
    const row = byStage.get(s);
    const price = Number(d.purchasePrice) || Number(d.askingPrice) || 0;
    const w = price * (row.completionPct / 100);
    row.count += 1;
    row.value += price;
    row.weighted += w;
    if (row.closed) closedCount += 1;
    else {
      activeCount += 1;
      rawActiveValue += price;
      weightedValue += w;
    }
    if (row.won) wonCount += 1;
  }

  const rows = [...byStage.values()];
  const maxDeals = Math.max(1, ...rows.map((r) => r.count));

  return (
    <Card
      title="Sales & pipeline completion"
      subtitle={rawActiveValue > 0 ? `Weighted against ${gbp(rawActiveValue)} active gross value` : 'Weighted by stage completion %'}
      actions={<a href="#/deals" className="no-print text-xs font-medium text-brand hover:underline">Pipeline</a>}
    >
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-2 gap-1.5 sm:grid-cols-4'}>
        <div data-figure="" className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-2xs font-medium text-muted">Active deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{activeCount}</div>
        </div>
        <div data-figure="" className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-2xs font-medium text-muted">Weighted pipeline</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-brand">{gbp(weightedValue)}</div>
        </div>
        <div data-figure="" className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-2xs font-medium text-muted">Closed deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{closedCount}</div>
        </div>
        <div data-figure="" className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-2xs font-medium text-muted">Won deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-emerald-700">{wonCount}</div>
        </div>
      </div>

      <ul className={cx('mt-2.5 space-y-1.5 border-t border-line pt-2', compact && 'text-xs')}>
        {rows.map((r) => {
          const widthPct = r.count > 0 ? Math.max(4, Math.round((r.count / maxDeals) * 100)) : 0;
          return (
            <li key={r.stage}><button type="button" data-reads="" disabled={!r.count} onClick={() => setStage(r.stage)} className="block w-full space-y-0.5 rounded-lg text-left enabled:hover:bg-paper">
              <div data-line="" className="flex items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-medium text-ink">{r.stage}</span>
                  <span className="shrink-0 text-2xs tabular-nums text-muted">{r.completionPct}%</span>
                  {r.won && <Tag tone="success">Won</Tag>}
                  {!r.won && r.closed && <Tag tone="neutral">Closed</Tag>}
                </div>
                <span className="shrink-0 tabular-nums text-muted">
                  <strong className="font-semibold text-ink">{r.count}</strong>
                  {r.value > 0 ? ` · ${gbp(r.value)}` : ''}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                <div
                  className={cx(
                    'h-full rounded-full transition-all',
                    r.won ? 'bg-emerald-600' : r.closed ? 'bg-muted/40' : 'bg-brand',
                  )}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </button></li>
          );
        })}
      </ul>
      {stage && <DealList title={stage} deals={scopedDeals.filter((d) => (d.stage || 'Lead') === stage)} onClose={close} />}
    </Card>
  );
}

const DATE_OVERRIDE_OPTIONS = [
  { value: '', label: 'Own dates' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'this_year', label: 'This year' },
  { value: 'uk_tax_year', label: 'UK tax year' },
  { value: 'all_time', label: 'All time' },
];

export default function DashboardsPage({ id = null }) {
  return (
    <RequireServer title="Dashboards">
      <DashboardsRouter id={id} />
    </RequireServer>
  );
}

function DashboardsRouter({ id }) {
  const session = useSession();
  const dashListLoad = useLoad(() => api.get('/api/report-builder/dashboards'), 'custom-dashboards-list');
  const [createOpen, setCreateOpen] = useState(false);

  const customDashboards = dashListLoad.data || [];
  const defaultCustom = customDashboards.find((d) => d.is_default) || null;

  let activeMode = 'finance';
  let activeCustomId = null;
  if (id === 'finance') activeMode = 'finance';
  else if (id === 'sales') activeMode = 'sales';
  else if (id) {
    activeMode = 'custom';
    activeCustomId = id;
  } else if (defaultCustom) {
    activeMode = 'custom';
    activeCustomId = defaultCustom.id;
  }

  const missingCustom = activeMode === 'custom'
    && !dashListLoad.loading
    && !dashListLoad.error
    && !customDashboards.some((d) => d.id === activeCustomId);

  const handleCreated = (created) => {
    dashListLoad.reload();
    if (created?.id) navigate(`/dashboards/${encodeURIComponent(created.id)}`);
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <DashboardSwitcherBar
        customDashboards={customDashboards}
        activeMode={activeMode}
        activeCustomId={activeCustomId}
        isOwner={session.isOwner}
        onNewDashboard={() => setCreateOpen(true)}
      />

      <ErrorNotice error={dashListLoad.error} onRetry={dashListLoad.reload} />
      {activeMode === 'finance' && <FinanceDashboardView />}
      {activeMode === 'sales' && <SalesDashboardView />}
      {activeMode === 'custom' && missingCustom && (
        <Notice tone="warning">
          This custom dashboard could not be found (it may have been deleted).{' '}
          <a href="#/dashboards/finance" className="font-medium underline">Go to Finance dashboard</a>
          {session.isOwner && (
            <>
              {' · '}
              <TextButton tone="inherit" onClick={() => setCreateOpen(true)}>
                Create a new dashboard
              </TextButton>
            </>
          )}
        </Notice>
      )}
      {activeMode === 'custom' && !missingCustom && activeCustomId && (
        <CustomDashboardView
          key={activeCustomId}
          dashboardId={activeCustomId}
          onListChanged={() => dashListLoad.reload()}
          onOpenCreate={() => setCreateOpen(true)}
        />
      )}

      <DashboardFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={handleCreated}
      />
    </div>
  );
}

/** Every dashboard by name in one row, which slides sideways when they don't all fit (F-497). */
function DashboardSwitcherBar({ customDashboards, activeMode, activeCustomId, isOwner, onNewDashboard }) {
  const tabs = [
    { id: 'finance', label: 'Finance' },
    { id: 'sales', label: 'Sales' },
    ...customDashboards.map((d) => ({ id: d.id, label: d.name })),
  ];
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Tabs tabs={tabs} label="Dashboards" active={activeMode === 'custom' ? activeCustomId : activeMode} onChange={(id) => navigate(`/dashboards/${encodeURIComponent(id)}`)} />
      </div>
      {isOwner && <IconButton boxed icon="add" label="New dashboard" onClick={onNewDashboard} />}
    </div>
  );
}

/** The size of each report on a built-in dashboard, kept with your account. Spread onto its `OnToday`. */
function useReportWidths() {
  const session = useSession();
  const widths = session.preferences?.reportWidths || {};
  return (id, start = false) => ({
    id,
    wide: isWide(widths, id, start),
    onWide: (wide) => session.updatePreferences({ reportWidths: { ...widths, [id]: wide ? 2 : 1 } }),
  });
}

function SalesDashboardView() {
  const sized = useReportWidths();
  const allSettings = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-sales-cfg');
  const report = useReport({ title: 'Sales dashboard' });
  if (allSettings.loading && !allSettings.data) return <><PageHeader title="Sales dashboard" /><Loading /></>;
  const meta = allSettings.data?.deal_stage_meta || {};
  return (
    <div ref={report.area}>
      <PageHeader title="Sales dashboard" menu={report.items} />
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        <OnToday editable {...sized('dashboard:pipeline', true)}><SalesPipelineCard dealStageMeta={meta} /></OnToday>
        <OnToday editable {...sized('dashboard:deals', true)}><MonthlySales meta={meta} /></OnToday>
      </div>
    </div>
  );
}

function FinanceDashboardView() {
  const session = useSession();
  const sized = useReportWidths();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const { period, picker, useDefault: openDefault } = useFinancePeriod();
  const [customising, setCustomising] = useState(false);
  const allSettings = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-cfg');
  const dashCfg = allSettings.data?.dashboards || {};
  const books = useBooks(filter, period);
  const [show, behind] = useBehindBooks(books.data, filter);
  const report = useReport({ title: 'Finance dashboard', about: period.label, disabled: !books.data });
  const worth = useLoad(() => api.get('/api/reports/net-worth', filter), `worth-${key}`);
  const flow = useLoad(() => api.get('/api/reports/cashflow', { ...filter, months: 12 }), `flow-${key}`);
  const on = (id) => (dashCfg.widgets || WIDGETS.map((w) => w.id)).includes(id);
  const toggle = async (id) => {
    const cur = dashCfg.widgets || WIDGETS.map((w) => w.id);
    const widgets = cur.includes(id) ? cur.filter((w) => w !== id) : WIDGETS.map((w) => w.id).filter((w) => w === id || cur.includes(w));
    await api.put('/api/config/settings/dashboards', { value: { ...dashCfg, widgets } });
    allSettings.reload();
  };

  if (books.loading || allSettings.loading) return <><PageHeader title="Finance dashboard" /><Loading /></>;
  const b = books.data;
  const h = worth.data?.household;
  const cash = b ? b.bank.reduce((t, a) => t + (a.current_balance || 0), 0) : 0;

  return (
    <>
      <PageHeader
        title="Finance dashboard"
        menu={[...report.items, session.isOwner && { label: customising ? 'Done' : 'Customise', onClick: () => setCustomising((c) => !c) }]}
      />
      {customising && (
        <Card title="Customise" className="mb-3">
          <DefaultDates className="mb-3 max-w-xs" onSaved={openDefault} />
          <Heading size="label">Show on this dashboard</Heading>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {WIDGETS.map((w) => (
              <label key={w.id} className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={on(w.id)} onChange={() => toggle(w.id)} />{w.label}
              </label>
            ))}
          </div>
        </Card>
      )}
      {books.error ? <div className="space-y-3">{picker}<ErrorNotice error={books.error} onRetry={books.reload} /></div> : (
        <div ref={report.area} className="space-y-3 sm:space-y-4">
          {behind}
          <SyncBar books={b} onSynced={books.reload}>{picker}</SyncBar>
          {on('kpis') && (
            <FigureRow label="Key figures">
              <KpiTile label={`Money in ${period.label}`} value={gbp(b.totals.income)} onClick={() => show('income', { title: `Money in, ${period.label}` })} />
              <KpiTile label="Costs" value={gbp(b.totals.costs)} onClick={() => show('costs', { title: `Costs, ${period.label}` })} />
              <KpiTile label="Profit" href="#/finance/pnl" value={gbp(b.totals.net)} tone={b.totals.net < 0 ? 'danger' : 'neutral'} hint={b.totals.income ? `${Math.round((b.totals.net / b.totals.income) * 100)}% margin` : 'Before tax'} />
              <KpiTile label="Cash in bank" href="#/finance/bank" value={b.bank.length ? gbp(cash) : '—'} hint="FreeAgent balances" />
              <KpiTile label="Portfolio value" href="#/portfolio" value={h ? gbp(h.value) : '—'} hint={worth.error ? 'Couldn’t load' : worth.loading ? '' : h?.ltv != null ? `LTV ${h.ltv}%` : 'Add valuations'} />
              <KpiTile label="Net worth" href="#/finance/networth" value={h ? gbp(h.equity) : '—'} hint={worth.error ? 'Couldn’t load' : h ? `With cash, after ${gbp(h.debt)} of debt` : ''} />
            </FigureRow>
          )}
          {on('unexplained') && b.unexplained.count > 0 && (
            <Notice tone="warning">{b.unexplained.count} bank line{b.unexplained.count === 1 ? '' : 's'} ({gbp(b.unexplained.total, 2)}) still to explain in FreeAgent. They join these figures once explained there and refreshed here.</Notice>
          )}
          <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
            {on('pnl_months') && <OnToday editable {...sized('finance:months')}><Card title="Money in and out by month" subtitle={`From your books, ${period.label}`}><MonthsChart months={b.months} onPick={show} /></Card></OnToday>}
            {on('cashflow') && <OnToday editable {...sized('dashboard:cashflow')}>{flow.error ? <ErrorNotice error={flow.error} onRetry={flow.reload} /> : <CashflowWidget data={flow.data} loading={flow.loading} />}</OnToday>}
            {on('freeagent_pnl') && session.isOwner && b.connected.length > 0 && <OnToday editable {...sized('dashboard:freeagent', true)}><FreeAgentPnl connected={b.connected} from={period.from} to={period.to} /></OnToday>}
            {on('rent_by_property') && (
              <OnToday editable {...sized('finance:properties')}><Card padded={false}>
                <TableHeader title="Profit by property" subtitle={period.label} actions={<a href="#/finance/pnl" className="no-print text-sm font-medium text-brand hover:underline">Full P&amp;L</a>} />
                <PropertyTable rows={b.properties} onPick={show} />
              </Card></OnToday>
            )}
            {on('costs_by_category') && <OnToday editable {...sized('finance:costs')}><Card title="Biggest costs" info="By FreeAgent category"><CategoryList rows={b.categories} onPick={show} /></Card></OnToday>}
          </div>
          <p className="no-print text-xs text-muted">More: <a className="underline" href="#/reports">Custom report builder</a> · <a className="underline" href="#/finance/transactions">Transactions</a> · <a className="underline" href="#/finance/cashflow">Cashflow stress test</a> · <a className="underline" href="#/finance/networth">Net worth</a> · <a className="underline" href="#/finance/goals">Goals</a></p>
        </div>
      )}
    </>
  );
}

/** A dashboard card by itself, on Today (F-397). */
export function DashboardReport({ id }) {
  const { filter, period, months, entityId } = useReportFilter(id);
  if (id === 'dashboard:pipeline') return <SalesPipelineCard compact entityId={entityId} />;
  if (id === 'dashboard:cashflow') return <CashflowReport filter={filter} months={months || 12} />;
  if (id === 'dashboard:freeagent') return <FreeAgentReport filter={filter} year={period?.key || taxYears()[0].value} />;
  return <DealsReport months={months || 12} entityId={entityId} />;
}

function CashflowReport({ filter, months }) {
  const flow = useLoad(() => api.get('/api/reports/cashflow', { ...filter, months }), `flow-${JSON.stringify([filter, months])}`);
  if (flow.error) return <ErrorNotice error={flow.error} onRetry={flow.reload} />;
  return <CashflowWidget data={flow.data} loading={flow.loading} span={months} />;
}

function FreeAgentReport({ filter, year }) {
  const books = useBooks(filter, year);
  if (books.error) return <ErrorNotice error={books.error} onRetry={books.reload} />;
  if (books.data?.connected.length) return <FreeAgentPnl connected={books.data.connected} from={`${year}-04-06`} to={`${Number(year) + 1}-04-05`} />;
  return <Card title="Profit and loss in FreeAgent">{books.loading ? <Loading /> : <p className="text-sm text-muted">No FreeAgent account is connected.</p>}</Card>;
}

function DealsReport(props) {
  const all = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-sales-cfg');
  return <MonthlySales meta={all.data?.deal_stage_meta || {}} {...props} />;
}

/** The next months: rent in vs everything out, all selected entities added up (base case). */
function CashflowWidget({ data, loading, span = 12 }) {
  const title = `Rental cashflow, next ${span} months`;
  const [month, setMonth] = useState(null); // open over the page
  const close = useCallback(() => setMonth(null), []);
  if (loading) return <Card title={title}><Loading /></Card>;
  const months = new Map();
  for (const e of data || []) {
    for (const r of e.base?.rows || []) {
      const m = months.get(r.month) || { month: r.month, rent: 0, out: 0, net: 0 };
      m.rent += r.rent;
      m.out += r.out;
      m.net += r.net;
      months.set(r.month, m);
    }
  }
  const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((m) => ({
    ...m, label: new Date(`${m.month.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
  }));
  const net = rows.reduce((t, r) => t + r.net, 0);
  return (
    <Card title={title} subtitle={rows.length ? `Forecast net ${gbp(net)} · from tenancies, loans and policies` : 'Add tenancies and loans to forecast'}
      actions={<a href="#/finance/cashflow" className="no-print text-sm font-medium text-brand hover:underline">Stress test</a>}>
      {rows.length ? (
        <div className="h-48 sm:h-[260px]" role="img" aria-label="Forecast rent and outgoings by month">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS} axisLine={{ stroke: CHART.grid }} tickLine={false} />
              <YAxis tickFormatter={(v) => gbp(v)} tick={AXIS} axisLine={false} tickLine={false} width={72} />
              <Tooltip formatter={(v, n) => [gbp(v, 2), n]} cursor={{ fill: CHART.hover }} contentStyle={TOOLTIP} />
              <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />
              <Bar dataKey="rent" name="Rent" fill={INCOME} radius={[4, 4, 0, 0]} isAnimationActive={false} cursor="pointer" onClick={(d) => setMonth(d.month || d.payload?.month)} />
              <Bar dataKey="out" name="Outgoings" fill={COSTS} radius={[4, 4, 0, 0]} isAnimationActive={false} cursor="pointer" onClick={(d) => setMonth(d.month || d.payload?.month)} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="text-sm text-muted">Nothing to forecast yet.</p>}
      {month && <MonthForecast month={month} entities={data || []} onClose={close} />}
    </Card>
  );
}

/** What one month of the forecast is made of, for each entity. */
function MonthForecast({ month, entities, onClose }) {
  const rows = entities.map((e) => ({ id: e.entity_id, name: e.name, ...e.base?.rows?.find((r) => r.month === month) })).filter((r) => r.month);
  const figure = (key, label, of = (r) => r[key]) => ({ key, label, align: 'right', render: (r) => gbp(of(r)) });
  return (
    <Behind title={monthName(month.slice(0, 7))} about="Forecast before tax, from tenancies, loans and policies" onClose={onClose} open={{ href: '#/finance/cashflow', label: 'Open Cashflow' }}>
      <Table rows={rows} columns={[
        { key: 'name', label: 'Entity' }, figure('rent', 'Rent'), figure('agentFees', 'Agent'), figure('upkeep', 'Upkeep', (r) => r.maintenance + r.compliance),
        figure('mortgage', 'Mortgage'), figure('insurance', 'Insurance'), figure('net', 'Net'),
      ]} />
    </Behind>
  );
}

/** FreeAgent's own P&L summary for each connected account, for the dates picked. */
function FreeAgentPnl({ connected, from, to }) {
  const ids = connected.map((c) => c.entity_id).join(',');
  const data = useLoad(() => Promise.all(connected.map((c) => api.get('/api/freeagent/pnl', { entity_id: c.entity_id, from, to }).catch((e) => ({ entity_id: c.entity_id, error: e.message })))), `fa-pnl-${ids}-${from}-${to}`);
  return (
    <Card padded={false}>
      <TableHeader title="Profit and loss in FreeAgent" info="Straight from each account's P&L summary" />
      {data.loading ? <Loading /> : (
        <div className="overflow-x-auto">
          <DataTable>
            <thead><tr className="border-t">
              <th>Account</th><th className="text-right">Income</th><th className="text-right">Expenses</th><th className="text-right">Operating profit</th><th className="text-right">Retained profit</th>
            </tr></thead>
            <tbody>
              {(data.data || []).map((r) => (
                <tr key={r.entity_id}>
                  <td className="font-medium">{r.account || connected.find((c) => c.entity_id === r.entity_id)?.company_name || 'FreeAgent'}</td>
                  {r.error ? <td colSpan={4} className="px-3 py-2.5 text-rose-700">{r.error}</td> : <>
                    <td className="text-right tabular-nums">{gbp(r.income, 2)}</td>
                    <td className="text-right tabular-nums">{gbp(r.expenses, 2)}</td>
                    <td className="text-right font-semibold tabular-nums">{gbp(r.operating_profit, 2)}</td>
                    <td className="text-right tabular-nums">{gbp(r.retained_profit, 2)}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}
    </Card>
  );
}

const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortMonth = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

function MonthlySales({meta, months=12, entityId}) {
  const [open,setOpen]=useState(()=>new Set()); // months showing their deals (F-482)
  const [picked,setPicked]=useState(null); // the bar whose deals are open over the page
  const close=useCallback(()=>setPicked(null),[]);
  const bar=(what)=>({maxBarSize:24,radius:[4,4,0,0],isAnimationActive:false,cursor:'pointer',onClick:(d)=>setPicked({what,month:d.month || d.payload?.month})});
  const toggle=(m)=>setOpen(now=>{const next=new Set(now);if(!next.delete(m)) next.add(m);return next;});
  const {deals}=useStore();
  const session=useSession();
  const owner=entityId || session.entity?.id;
  const now=new Date();
  const data=Array.from({length:months},(_,i)=>{
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-months+1+i,1));
    return {month:date.toISOString().slice(0,7),added:0,won:0,lost:0,value:0,deals:[]};
  });
  for (const d of deals) {
    if(d.sample || (owner && d.buyerId!==owner)) continue;
    const created=data.find(m=>d.createdAt?.startsWith(m.month));
    const note=(row,what)=>{const seen=row.deals.find(x=>x.id===d.id);if(seen) seen.what.push(what);else row.deals.push({id:d.id,name:d.address || d.postcode || 'Unnamed deal',what:[what]});};
    if(created) { created.added++;note(created,'New'); }
    const decisions=d.decisions?.length ? d.decisions : [{to:d.stage,at:d.createdAt}];
    for(const row of data) {
      const last=decisions.filter(x=>x.at?.startsWith(row.month)).at(-1);
      if(!last)continue;
      const stage=meta[last.to] || {};
      if(stage.won ?? last.to==='Refinanced') { row.won++;note(row,'Won');row.value+=Number(d.purchasePrice || d.askingPrice || 0); }
      else if(stage.closed ?? closedByDefault(last.to)) { row.lost++;note(row,'Lost'); }
    }
  }
  return <Card title="Deal performance" info={`Last ${months} months · Last stage change per deal each month. Won value uses purchase price or asking price.`}>
    <div className="h-56" role="img" aria-label="New, won and lost deals each month, as in the table below"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} barGap={2} margin={{top:8,right:8,left:0,bottom:0}}>
      <CartesianGrid stroke={CHART.grid} vertical={false}/><XAxis dataKey="month" tickFormatter={shortMonth} tick={AXIS} axisLine={{stroke:CHART.grid}} tickLine={false}/><YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={32}/>
      <Tooltip labelFormatter={monthName} cursor={{fill:CHART.hover}} contentStyle={TOOLTIP}/><Legend iconType="square" iconSize={10} wrapperStyle={{fontSize:12,color:CHART.ink}}/>
      <Bar dataKey="added" name="New" fill={SERIES[1]} {...bar('New')}/><Bar dataKey="won" name="Won" fill={CHART.in} {...bar('Won')}/><Bar dataKey="lost" name="Lost" fill="#c65154" {...bar('Lost')}/>
    </BarChart></ResponsiveContainer></div>
    {picked && <DealList title={`${picked.what} deals, ${monthName(picked.month)}`} onClose={close}
      deals={deals.filter(d=>data.find(m=>m.month===picked.month)?.deals.some(x=>x.id===d.id && x.what.includes(picked.what)))}/>}
    <div className="overflow-x-auto"><DataTable flush><thead><tr>{['Month','New','Won','Lost','Win rate','Won value'].map((h,i)=><th key={h} className={i ? 'text-right' : undefined}>{h}</th>)}</tr></thead>
    <tbody>{[...data].reverse().map(r=><Fragment key={r.month}><tr>
      <td className="whitespace-nowrap">{r.deals.length ? <button type="button" aria-expanded={open.has(r.month)} onClick={()=>toggle(r.month)} className="flex items-center gap-1.5 text-left font-medium text-ink"><Caret open={open.has(r.month)}/>{monthName(r.month)}</button>
        : <span className="pl-5">{monthName(r.month)}</span>}</td>
      {[r.added,r.won,r.lost,r.won+r.lost ? Math.round(100*r.won/(r.won+r.lost))+'%' : '—',gbp(r.value)].map((v,i)=><td className="text-right tabular-nums" key={i}>{v}</td>)}
    </tr>{open.has(r.month) && <tr><td colSpan={6}><ul className="space-y-1.5 pl-5">
      {r.deals.map(d=><li key={d.id} className="flex flex-wrap items-center gap-2"><a className="font-medium text-brand hover:underline" href={'#/deal/'+encodeURIComponent(d.id)}>{d.name}</a>
        {d.what.map(w=><Tag key={w} tone={w==='Won' ? 'success' : w==='Lost' ? 'danger' : 'neutral'}>{w}</Tag>)}</li>)}
    </ul></td></tr>}</Fragment>)}</tbody></DataTable></div>
  </Card>;
}

function CustomDashboardView({ dashboardId, onListChanged, onOpenCreate }) {
  const session = useSession();
  const dashLoad = useLoad(
    () => api.get(`/api/report-builder/dashboards/${encodeURIComponent(dashboardId)}`),
    `custom-dash-${dashboardId}`,
  );
  const savedDates = DEFAULT_DATES.find((d) => d.value === session.preferences?.reportDates) || null;
  const [picked, setDatePreset] = useState(null); // null: the saved default, or else each report's own dates
  const datePreset = picked ?? (savedDates ? 'mine' : '');
  const mine = savedDates && defaultPeriod(savedDates.value, todayIso());
  const [datesOpen, setDatesOpen] = useState(false);
  const [editingLayout, setEditingLayout] = useState(false);
  const [inlineRenaming, setInlineRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [addReportsOpen, setAddReportsOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const report = useReport({
    title: dashLoad.data?.name,
    about: datePreset === 'mine' ? savedDates.label : DATE_OVERRIDE_OPTIONS.find((o) => o.value && o.value === datePreset)?.label,
    disabled: !dashLoad.data?.reports?.length,
  });
  if (dashLoad.loading && !dashLoad.data) return <><PageHeader title="Custom dashboard" /><Loading /></>;
  if (dashLoad.error) {
    return (
      <div className="space-y-3">
        <PageHeader title="Custom dashboard" />
        <ErrorNotice error={dashLoad.error} onRetry={dashLoad.reload} />
      </div>
    );
  }

  const dashboard = dashLoad.data;
  if (!dashboard) return null;
  const reports = dashboard.reports || [];

  const reloadAll = async () => {
    await dashLoad.reload();
    await onListChanged?.();
  };

  const commitInlineRename = async () => {
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === dashboard.name) {
      setInlineRenaming(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`, { name: trimmed });
      setInlineRenaming(false);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleDefault = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`, {
        is_default: !dashboard.is_default,
      });
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const duplicateDashboard = async () => {
    setBusy(true);
    setError(null);
    try {
      const copy = await api.post(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/duplicate`, {});
      await onListChanged?.();
      if (copy?.id) navigate(`/dashboards/${encodeURIComponent(copy.id)}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteDashboard = async () => {
    const ok = await confirmDialog({
      title: `Delete "${dashboard.name}"?`,
      message: 'This removes the dashboard only. All saved custom reports will remain available in Custom Reports.',
      confirmLabel: 'Delete dashboard',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`);
      await onListChanged?.();
      navigate('/dashboards/finance');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const persistLayout = async (nextReports) => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/layout`, {
        items: nextReports.map((r, idx) => ({
          report_id: r.id,
          position: idx,
          width: Number(r.width) === 2 ? 2 : 1,
        })),
      });
      await dashLoad.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const moveTile = async (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= reports.length) return;
    const next = [...reports];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    await persistLayout(next);
  };

  const setTileWidth = async (index, wide) => {
    const next = reports.map((r, i) => (i === index ? { ...r, width: wide ? 2 : 1 } : r));
    dashLoad.setData((d) => ({ ...d, reports: next })); // at once; saved behind
    await persistLayout(next);
  };

  const removeTile = async (reportId) => {
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/reports/${encodeURIComponent(reportId)}`);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const titleNode = inlineRenaming ? (
    <form
      className="inline-flex flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        commitInlineRename();
      }}
    >
      <Input size="title"
        type="text"
        value={renameDraft}
        onChange={(e) => setRenameDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setInlineRenaming(false);
        }}
        autoFocus
        aria-label="Dashboard name"
        className="min-w-0 w-full sm:w-auto sm:min-w-[200px]"
      />
      <Button size="sm" onClick={() => setInlineRenaming(false)}>Cancel</Button>
      <Button size="sm" variant="primary" type="submit" disabled={busy || !renameDraft.trim()}>Save</Button>
    </form>
  ) : (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{dashboard.name}</span>
      {dashboard.is_default && <Tag tone="accent">Default</Tag>}
      {session.isOwner && (
        <IconButton icon="edit" label="Rename dashboard" onClick={() => { setRenameDraft(dashboard.name); setInlineRenaming(true); }} />
      )}
    </span>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title={titleNode}
        subtitle={dashboard.description || `${reports.length} ${reports.length === 1 ? 'report' : 'reports'}`}
        actions={(
          <>
            <div className="w-36 shrink-0 sm:w-44">
              <Select
                value={datePreset}
                onChange={setDatePreset}
                aria-label="Dates for every report"
                options={[...(savedDates ? [{ value: 'mine', label: `Default: ${savedDates.label}` }] : []), ...DATE_OVERRIDE_OPTIONS]}
              />
            </div>
            {!session.isOwner && <ActionsMenu items={report.items} />}
            {session.isOwner && (
              <>
                {editingLayout && <Button onClick={() => setEditingLayout(false)}>Done</Button>}
                <ActionsMenu
                  items={[
                    ...report.items,
                    { label: 'Refresh', onClick: () => setRefreshNonce((n) => n + 1) },
                    ...(reports.length > 0 && !editingLayout ? [{ label: 'Edit layout', onClick: () => setEditingLayout(true) }] : []),
                    { label: 'Edit details', onClick: () => setEditModalOpen(true) },
                    { label: 'Default dates', onClick: () => setDatesOpen(true) },
                    { label: 'Duplicate dashboard', onClick: duplicateDashboard },
                    { label: dashboard.is_default ? 'Unset default' : 'Set as default', onClick: toggleDefault },
                    { label: 'New report', onClick: () => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`) },
                    { label: 'New dashboard', onClick: onOpenCreate },
                    'divider',
                    { label: 'Delete dashboard', danger: true, onClick: deleteDashboard },
                  ]}
                />
                <Button onClick={() => setAddReportsOpen(true)} disabled={busy}>
                  Add report
                </Button>
              </>
            )}
          </>
        )}
      />

      <ErrorNotice error={error} />

      {editingLayout && reports.length > 0 && (
        <Notice tone="info">
          Move reports with the arrows, make them half or full width, or take them off. The report itself is kept.
        </Notice>
      )}

      {reports.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <div className="max-w-md space-y-1">
              <p className="font-display text-base font-bold text-ink">No reports on this dashboard yet</p>
              <p className="text-xs text-muted">
                Add a saved report, or make a new one.
              </p>
            </div>
            {session.isOwner && (
              <div className="flex flex-nowrap items-center justify-center gap-2">
                <Button size="sm" onClick={() => setAddReportsOpen(true)}>Add existing report</Button>
                <Button size="sm" onClick={() => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`)}>
                  New report
                </Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div ref={report.area} className="grid gap-3 xl:grid-cols-2">
          {reports.map((rep, idx) => (
            <CustomDashboardTile
              key={rep.id}
              report={rep}
              dates={datePreset === 'mine' ? { preset: 'custom', from: mine.from, to: mine.to } : datePreset ? { preset: datePreset } : null}
              refreshNonce={refreshNonce}
              editingLayout={editingLayout}
              isOwner={session.isOwner}
              isFirst={idx === 0}
              isLast={idx === reports.length - 1}
              busy={busy}
              onMoveLeft={() => moveTile(idx, -1)}
              onMoveRight={() => moveTile(idx, 1)}
              onWide={(wide) => setTileWidth(idx, wide)}
              onRemove={() => removeTile(rep.id)}
            />
          ))}
        </div>
      )}

      {datesOpen && <DefaultDatesModal onClose={() => setDatesOpen(false)} onSaved={() => setDatePreset(null)} />}
      <DashboardFormModal
        open={editModalOpen}
        dashboard={dashboard}
        onClose={() => setEditModalOpen(false)}
        onSaved={() => reloadAll()}
      />
      <AddReportsToDashboardModal
        open={addReportsOpen}
        dashboard={dashboard}
        onClose={() => setAddReportsOpen(false)}
        onSaved={() => reloadAll()}
      />
    </div>
  );
}

function CustomDashboardTile({
  report,
  dates,
  refreshNonce,
  editingLayout,
  isOwner,
  isFirst,
  isLast,
  busy,
  onMoveLeft,
  onMoveRight,
  onWide,
  onRemove,
}) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const isFull = Number(report.width) === 2;
  const run = (drill) => api.post(`/api/report-builder/reports/${encodeURIComponent(report.id)}/run`, {
    entity_id: entityId, drill, ...(dates ? { dateRangeOverride: dates } : {}),
  });
  const runLoad = useLoad(
    () => run(),
    `cd-rep-${report.id}-${entityId || 'all'}-${dates ? JSON.stringify(dates) : 'default'}-${refreshNonce}`,
  );
  const result = runLoad.data?.result;

  return (
    <OnToday id={`custom:${report.id}`} title={report.name} wide={isFull} onWide={isOwner ? onWide : undefined}>
      <Card
        title={report.name}
        subtitle={result ? `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} ${result.totals?.totalRecords === 1 ? 'record' : 'records'}` : undefined}
        actions={editingLayout ? (
          <div className="flex flex-wrap items-center gap-1">
            <IconButton icon="left" label="Move earlier" disabled={busy || isFirst} onClick={onMoveLeft} />
            <IconButton icon="right" label="Move later" disabled={busy || isLast} onClick={onMoveRight} />
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onWide(!isFull)}>
              {isFull ? 'Half' : 'Full'}
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={onRemove}>Remove</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {!isOwner && <a href={`#/reports/${encodeURIComponent(report.id)}`} className="no-print text-xs font-medium text-brand hover:underline">Open</a>}
            {isOwner && (
              <ActionsMenu icon="more"
                label={`Actions for ${report.name}`}
                items={[
                  { label: 'Edit report', onClick: () => navigate(`/reports/${encodeURIComponent(report.id)}`) },
                  { label: isFull ? 'Half width' : 'Full width', onClick: () => onWide(!isFull) },
                  ...(!isFirst ? [{ label: 'Move earlier', onClick: onMoveLeft }] : []),
                  ...(!isLast ? [{ label: 'Move later', onClick: onMoveRight }] : []),
                  { label: 'Remove from dashboard', danger: true, onClick: onRemove },
                ]}
              />
            )}
          </div>
        )}
      >
        {runLoad.loading && !result ? (
          <Loading />
        ) : runLoad.error ? (
          <ErrorNotice error={runLoad.error} onRetry={runLoad.reload} />
        ) : (
          <ReportWithRecords run={async (drill) => (await run(drill)).result} result={result} height={isFull ? 280 : 230} compact={!isFull} />
        )}
        {report.description?.trim() && (
          <p className="mt-2.5 border-t border-line/70 pt-2 text-xs leading-relaxed text-muted">
            {report.description}
          </p>
        )}
      </Card>
    </OnToday>
  );
}

