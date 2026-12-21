import {closedByDefault} from '../../lib/dealRetention.js';
// Dashboards: HubSpot-style switcher across built-in Finance/Sales dashboards and
// user-created Custom Dashboards housing saved custom reports.
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Select, Tag, cx } from '../../components/ui.jsx';
import { dealStages } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { entityFilter, useSession } from '../session.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, TableHeader } from '../components.jsx';
import { COSTS, CategoryList, INCOME, KpiTile, MonthsChart, PropertyTable, SyncBar, gbp, taxYears, useBooks } from './Books.jsx';
import ReportChart from '../components/ReportChart.jsx';
import { AddReportsToDashboardModal, DashboardFormModal } from '../components/CustomDashboardModals.jsx';
import { navigate } from '../../router.js';

const WIDGETS = [
  { id: 'kpis', label: 'Headline figures' },
  { id: 'sales_pipeline', label: 'Sales & pipeline completion' },
  { id: 'pnl_months', label: 'Money in and out by month' },
  { id: 'freeagent_pnl', label: 'Profit and loss from FreeAgent' },
  { id: 'cashflow', label: 'Rental cashflow forecast' },
  { id: 'rent_by_property', label: 'Profit by property' },
  { id: 'costs_by_category', label: 'Biggest costs' },
  { id: 'unexplained', label: 'Lines to explain in FreeAgent' },
];
const AXIS = { fontSize: 12, fill: '#5B6660' };

export function SalesPipelineCard({ compact = false, dealStageMeta: propMeta = null }) {
  const session = useSession();
  const { deals, settings: storeSettings } = useStore();
  const metaLoad = useLoad(
    () => (propMeta ? Promise.resolve(propMeta) : api.get('/api/config/settings').then((all) => all.deal_stage_meta || {}).catch(() => ({}))),
    `sales-stage-meta-${propMeta ? 'prop' : 'fetch'}`,
  );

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
    .filter((d) => !session.entity || !d.buyerId || d.buyerId === session.entity.id);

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
      actions={<a href="#/deals" className="text-xs font-medium text-teal hover:underline">Pipeline →</a>}
    >
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-2 gap-1.5 sm:grid-cols-4'}>
        <div className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-[10.5px] font-medium text-muted">Active deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{activeCount}</div>
        </div>
        <div className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-[10.5px] font-medium text-muted">Weighted pipeline</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-teal">{gbp(weightedValue)}</div>
        </div>
        <div className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-[10.5px] font-medium text-muted">Closed deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">{closedCount}</div>
        </div>
        <div className="rounded-lg border border-line/80 bg-paper/70 px-2.5 py-1.5">
          <div className="truncate text-[10.5px] font-medium text-muted">Won deals</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-emerald-700">{wonCount}</div>
        </div>
      </div>

      <ul className={cx('mt-2.5 space-y-1.5 border-t border-line pt-2', compact && 'text-xs')}>
        {rows.map((r) => {
          const widthPct = r.count > 0 ? Math.max(4, Math.round((r.count / maxDeals) * 100)) : 0;
          return (
            <li key={r.stage} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-medium text-ink">{r.stage}</span>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-muted">{r.completionPct}%</span>
                  {r.won && <Tag tone="success" className="py-0 text-[9.5px]">Won</Tag>}
                  {!r.won && r.closed && <Tag tone="neutral" className="py-0 text-[9.5px]">Closed</Tag>}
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
                    r.won ? 'bg-emerald-600' : r.closed ? 'bg-muted/40' : 'bg-teal',
                  )}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const DATE_OVERRIDE_OPTIONS = [
  { value: '', label: 'Range: Report default' },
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
  const dashListLoad = useLoad(() => api.get('/api/report-builder/dashboards').catch(() => []), 'custom-dashboards-list');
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
    && !customDashboards.some((d) => d.id === activeCustomId);

  const handleCreated = (created) => {
    dashListLoad.reload();
    if (created?.id) navigate(`/dashboards/${encodeURIComponent(created.id)}`);
  };

  return (
    <div className="space-y-3">
      <DashboardSwitcherBar
        customDashboards={customDashboards}
        activeMode={activeMode}
        activeCustomId={activeCustomId}
        isOwner={session.isOwner}
        onNewDashboard={() => setCreateOpen(true)}
      />

      {activeMode === 'finance' && <FinanceDashboardView />}
      {activeMode === 'sales' && <SalesDashboardView />}
      {activeMode === 'custom' && missingCustom && (
        <Notice tone="warning">
          This custom dashboard could not be found (it may have been deleted).{' '}
          <a href="#/dashboards/finance" className="font-medium underline">Go to Finance dashboard</a>
          {session.isOwner && (
            <>
              {' · '}
              <button type="button" onClick={() => setCreateOpen(true)} className="font-medium underline">
                Create a new dashboard
              </button>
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

function DashboardSwitcherBar({ customDashboards, activeMode, activeCustomId, isOwner, onNewDashboard }) {
  const pillClass = (isActive) => cx(
    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
    isActive ? 'bg-teal-soft text-teal ring-1 ring-inset ring-teal/30' : 'text-muted hover:bg-paper hover:text-ink',
  );

  const selectValue = activeMode === 'custom' ? (activeCustomId || '') : activeMode;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white px-2.5 py-2 shadow-card">
      {/* Mobile dropdown for quick switching when many dashboards exist */}
      <div className="w-full sm:hidden">
        <Select
          value={selectValue}
          aria-label="Choose dashboard"
          onChange={(val) => {
            if (!val) return;
            navigate(`/dashboards/${encodeURIComponent(val)}`);
          }}
          options={[
            { value: 'finance', label: 'Finance', group: 'Built-in' },
            { value: 'sales', label: 'Sales', group: 'Built-in' },
            ...customDashboards.map((d) => ({
              value: d.id,
              label: `${d.is_default ? '★ ' : ''}${d.name} (${d.report_count ?? 0})`,
              group: 'Custom dashboards',
            })),
          ]}
        />
      </div>

      {/* Desktop scrollable pill bar */}
      <nav aria-label="Dashboards" className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto sm:flex">
        <button type="button" onClick={() => navigate('/dashboards/finance')} className={pillClass(activeMode === 'finance')}>
          Finance
        </button>
        <button type="button" onClick={() => navigate('/dashboards/sales')} className={pillClass(activeMode === 'sales')}>
          Sales
        </button>
        {customDashboards.length > 0 && <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden="true" />}
        {customDashboards.map((d) => {
          const isActive = activeMode === 'custom' && activeCustomId === d.id;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => navigate(`/dashboards/${encodeURIComponent(d.id)}`)}
              className={pillClass(isActive)}
              title={d.description || d.name}
            >
              {d.is_default && (
                <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0 text-amber-500" fill="currentColor" aria-hidden="true">
                  <path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.5 1.3 6.6L12 17.2l-5.9 3.3 1.3-6.6-4.9-4.5 6.6-.8L12 2.5z" />
                </svg>
              )}
              <span className="max-w-[180px] truncate">{d.name}</span>
              <span className={cx('rounded-full px-1.5 py-0 text-[10px] font-semibold tabular-nums', isActive ? 'bg-white/80 text-teal' : 'bg-paper text-muted')}>
                {d.report_count ?? 0}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" onClick={() => navigate('/reports')}>Custom reports</Button>
        {isOwner && (
          <Button size="sm" variant="accent" onClick={onNewDashboard}>+ New dashboard</Button>
        )}
      </div>
    </div>
  );
}

function SalesDashboardView() {
  const allSettings = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-sales-cfg');
  if (allSettings.loading && !allSettings.data) return <><PageHeader title="Sales dashboard" /><Loading /></>;
  const meta = allSettings.data?.deal_stage_meta || {};
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        eyebrow="Built-in Dashboard"
        title="Sales dashboard"
        subtitle="Pipeline completion, monthly won/lost deals and conversion rates"
        actions={<Button onClick={() => navigate('/deals')}>Open pipeline</Button>}
      />
      <MonthlySales meta={meta} />
      <SalesPipelineCard dealStageMeta={meta} />
    </div>
  );
}

function FinanceDashboardView() {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const [year, setYear] = useState(taxYears()[0].value);
  const [customising, setCustomising] = useState(false);
  const allSettings = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-cfg');
  const dashCfg = allSettings.data?.dashboards || {};
  const books = useBooks(filter, year);
  const worth = useLoad(() => api.get('/api/reports/net-worth', filter).catch(() => null), `worth-${key}`);
  const flow = useLoad(() => api.get('/api/reports/cashflow', { ...filter, months: 12 }).catch(() => []), `flow-${key}`);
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
        eyebrow="Built-in Dashboard"
        title="Finance dashboard"
        subtitle="Books, rental cashflow and profit by property"
        actions={<>
          <Select value={year} onChange={setYear} aria-label="Tax year" options={taxYears()} />
          {session.isOwner && <Button onClick={() => setCustomising((c) => !c)} aria-expanded={customising}>{customising ? 'Done' : 'Customise'}</Button>}
        </>}
      />
      {customising && (
        <Card title="Show on this dashboard" className="mb-3">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {WIDGETS.map((w) => (
              <label key={w.id} className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-teal" checked={on(w.id)} onChange={() => toggle(w.id)} />{w.label}
              </label>
            ))}
          </div>
        </Card>
      )}
      {books.error ? <ErrorNotice error={books.error} onRetry={books.reload} /> : (
        <div className="space-y-3 sm:space-y-4">
          <SyncBar books={b} onSynced={books.reload} />
          {on('kpis') && (
            <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <KpiTile label={`Money in ${b.label}`} value={gbp(b.totals.income)} />
              <a href="#/finance/transactions?dir=out" className="block rounded-xl transition hover:ring-1 hover:ring-teal/40">
                <KpiTile label="Costs" value={gbp(b.totals.costs)} />
              </a>
              <KpiTile label="Profit" value={gbp(b.totals.net)} tone={b.totals.net < 0 ? 'danger' : 'neutral'} hint={b.totals.income ? `${Math.round((b.totals.net / b.totals.income) * 100)}% margin` : 'Before tax'} />
              <KpiTile label="Cash in bank" value={b.bank.length ? gbp(cash) : '—'} hint="FreeAgent balances" />
              <KpiTile label="Portfolio value" value={h ? gbp(h.value) : '—'} hint={h?.ltv != null ? `LTV ${h.ltv}%` : 'Add valuations'} />
              <KpiTile label="Equity" value={h ? gbp(h.equity) : '—'} hint={h ? `Debt ${gbp(h.debt)}` : ''} />
            </div>
          )}
          {on('unexplained') && b.unexplained.count > 0 && (
            <Notice tone="warning">{b.unexplained.count} bank line{b.unexplained.count === 1 ? '' : 's'} ({gbp(b.unexplained.total, 2)}) still to explain in FreeAgent. They join these figures once explained and fetched.</Notice>
          )}
          {(on('sales_pipeline') || !dashCfg.widgets) && (
            <SalesPipelineCard dealStageMeta={allSettings.data?.deal_stage_meta || {}} />
          )}
          <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
            {on('pnl_months') && <Card title="Money in and out by month" subtitle={`From your books, ${b.label}`}><MonthsChart months={b.months} /></Card>}
            {on('cashflow') && <CashflowWidget data={flow.data} loading={flow.loading} />}
          </div>
          {on('freeagent_pnl') && session.isOwner && b.connected.length > 0 && <FreeAgentPnl connected={b.connected} year={year} />}
          <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
            {on('rent_by_property') && (
              <Card padded={false} className={cx(on('costs_by_category') ? 'lg:col-span-2' : 'lg:col-span-3')}>
                <TableHeader title="Profit by property" subtitle={b.label} actions={<a href="#/finance/pnl" className="text-sm font-medium text-teal hover:underline">Full P&amp;L ›</a>} />
                <PropertyTable rows={b.properties} />
              </Card>
            )}
            {on('costs_by_category') && <Card title="Biggest costs" subtitle="By FreeAgent category"><CategoryList rows={b.categories} /></Card>}
          </div>
          <p className="text-xs text-muted">More: <a className="underline" href="#/reports">Custom report builder</a> · <a className="underline" href="#/finance/transactions">Transactions</a> · <a className="underline" href="#/finance/cashflow">Cashflow stress test</a> · <a className="underline" href="#/finance/networth">Net worth</a> · <a className="underline" href="#/finance/goals">Goals</a></p>
        </div>
      )}
    </>
  );
}

/** Next 12 months: rent in vs everything out, all selected entities added up (base case). */
function CashflowWidget({ data, loading }) {
  if (loading) return <Card title="Rental cashflow, next 12 months"><Loading /></Card>;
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
    <Card title="Rental cashflow, next 12 months" subtitle={rows.length ? `Forecast net ${gbp(net)} · from tenancies, loans and policies` : 'Add tenancies and loans to forecast'}
      actions={<a href="#/finance/cashflow" className="text-sm font-medium text-teal hover:underline">Stress test ›</a>}>
      {rows.length ? (
        <div className="h-48 sm:h-[260px]" role="img" aria-label="Forecast rent and outgoings by month">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#E7E5DD" vertical={false} />
              <XAxis dataKey="label" tick={AXIS} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
              <YAxis tickFormatter={(v) => gbp(v)} tick={AXIS} axisLine={false} tickLine={false} width={72} />
              <Tooltip formatter={(v, n) => [gbp(v, 2), n]} cursor={{ fill: '#F3F2EC' }} contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }} />
              <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: '#0F1A16' }} />
              <Bar dataKey="rent" name="Rent" fill={INCOME} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="out" name="Outgoings" fill={COSTS} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="text-sm text-muted">Nothing to forecast yet.</p>}
    </Card>
  );
}

/** FreeAgent's own P&L summary for each connected account, for the tax year. */
function FreeAgentPnl({ connected, year }) {
  const from = `${year}-04-06`;
  const to = `${Number(year) + 1}-04-05`;
  const ids = connected.map((c) => c.entity_id).join(',');
  const data = useLoad(() => Promise.all(connected.map((c) => api.get('/api/freeagent/pnl', { entity_id: c.entity_id, from, to }).catch((e) => ({ entity_id: c.entity_id, error: e.message })))), `fa-pnl-${ids}-${year}`);
  return (
    <Card padded={false}>
      <TableHeader title="Profit and loss in FreeAgent" subtitle="Straight from each account's P&L summary" />
      {data.loading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-muted">
              <th className="px-3 sm:px-4 py-2.5 font-medium">Account</th><th className="px-3 py-2.5 text-right font-medium">Income</th><th className="px-3 py-2.5 text-right font-medium">Expenses</th><th className="px-3 py-2.5 text-right font-medium">Operating profit</th><th className="px-3 sm:px-4 py-2.5 text-right font-medium">Retained profit</th>
            </tr></thead>
            <tbody>
              {(data.data || []).map((r) => (
                <tr key={r.entity_id} className="border-b border-line last:border-0">
                  <td className="px-3 sm:px-4 py-2.5 font-medium">{r.account || connected.find((c) => c.entity_id === r.entity_id)?.company_name || 'FreeAgent'}</td>
                  {r.error ? <td colSpan={4} className="px-3 py-2.5 text-rose-700">{r.error}</td> : <>
                    <td className="px-3 py-2.5 text-right tabular-nums">{gbp(r.income, 2)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{gbp(r.expenses, 2)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{gbp(r.operating_profit, 2)}</td>
                    <td className="px-3 sm:px-4 py-2.5 text-right tabular-nums">{gbp(r.retained_profit, 2)}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function MonthlySales({meta}) {
  const {deals}=useStore();
  const session=useSession();
  const now=new Date();
  const data=Array.from({length:12},(_,i)=>{
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-11+i,1));
    return {month:date.toISOString().slice(0,7),added:0,won:0,lost:0,value:0};
  });
  for (const d of deals) {
    if(d.sample || (session.entity && d.buyerId!==session.entity.id)) continue;
    const created=data.find(m=>d.createdAt?.startsWith(m.month));
    if(created) created.added++;
    const decisions=d.decisions?.length ? d.decisions : [{to:d.stage,at:d.createdAt}];
    for(const row of data) {
      const last=decisions.filter(x=>x.at?.startsWith(row.month)).at(-1);
      if(!last)continue;
      const stage=meta[last.to] || {};
      if(stage.won ?? last.to==='Refinanced') { row.won++;row.value+=Number(d.purchasePrice || d.askingPrice || 0); }
      else if(stage.closed ?? closedByDefault(last.to)) row.lost++;
    }
  }
  return <Card title="Deal performance" subtitle="Last 12 months · Last stage change per deal each month. Won value uses purchase price or asking price.">
    <div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={data}>
      <XAxis dataKey="month" tick={AXIS}/><YAxis allowDecimals={false}/><Tooltip/><Legend/>
      <Bar dataKey="added" name="New" fill="#527ba5"/><Bar dataKey="won" name="Won" fill="#087963"/><Bar dataKey="lost" name="Lost" fill="#c65154"/>
    </BarChart></ResponsiveContainer></div>
    <div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr>{['Month','New','Won','Lost','Win rate','Won value'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead>
    <tbody>{[...data].reverse().map(r=><tr className="border-t border-line" key={r.month}>
      {[r.month,r.added,r.won,r.lost,r.won+r.lost ? Math.round(100*r.won/(r.won+r.lost))+'%' : '—',gbp(r.value)].map((v,i)=><td className="p-2" key={i}>{v}</td>)}
    </tr>)}</tbody></table></div>
  </Card>;
}

function CustomDashboardView({ dashboardId, onListChanged, onOpenCreate }) {
  const session = useSession();
  const dashLoad = useLoad(
    () => api.get(`/api/report-builder/dashboards/${encodeURIComponent(dashboardId)}`),
    `custom-dash-${dashboardId}`,
  );
  const [datePreset, setDatePreset] = useState('');
  const [editingLayout, setEditingLayout] = useState(false);
  const [inlineRenaming, setInlineRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [addReportsOpen, setAddReportsOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (dashLoad.loading && !dashLoad.data) return <><PageHeader title="Custom Dashboard" /><Loading /></>;
  if (dashLoad.error) {
    return (
      <div className="space-y-3">
        <PageHeader title="Custom Dashboard" />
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

  const toggleTileWidth = async (index) => {
    const next = reports.map((r, i) => (i === index ? { ...r, width: Number(r.width) === 2 ? 1 : 2 } : r));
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
      <input
        type="text"
        value={renameDraft}
        onChange={(e) => setRenameDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setInlineRenaming(false);
        }}
        autoFocus
        aria-label="Dashboard name"
        className="h-9 min-w-[200px] rounded-lg border border-teal bg-white px-2.5 font-display text-xl font-bold text-ink focus:outline-none focus:ring-2 focus:ring-teal-soft"
      />
      <Button size="sm" variant="primary" type="submit" disabled={busy || !renameDraft.trim()}>Save</Button>
      <Button size="sm" variant="ghost" onClick={() => setInlineRenaming(false)}>Cancel</Button>
    </form>
  ) : (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{dashboard.name}</span>
      {dashboard.is_default && <Tag tone="accent">Default</Tag>}
      {session.isOwner && (
        <button
          type="button"
          onClick={() => {
            setRenameDraft(dashboard.name);
            setInlineRenaming(true);
          }}
          title="Rename dashboard"
          aria-label="Rename dashboard"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-paper hover:text-ink"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
        </button>
      )}
    </span>
  );

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Custom Dashboard"
        title={titleNode}
        subtitle={dashboard.description || `${reports.length} ${reports.length === 1 ? 'report' : 'reports'} · Live cross-object data`}
        actions={(
          <>
            <div className="w-44">
              <Select
                value={datePreset}
                onChange={setDatePreset}
                aria-label="Dashboard date range override"
                options={DATE_OVERRIDE_OPTIONS}
              />
            </div>
            <Button size="sm" onClick={() => setRefreshNonce((n) => n + 1)} disabled={busy}>
              Refresh
            </Button>
            {session.isOwner && (
              <>
                <Button size="sm" variant="accent" onClick={() => setAddReportsOpen(true)} disabled={busy}>
                  + Add report
                </Button>
                {reports.length > 0 && (
                  <Button
                    size="sm"
                    variant={editingLayout ? 'primary' : 'secondary'}
                    onClick={() => setEditingLayout((v) => !v)}
                  >
                    {editingLayout ? 'Done' : 'Edit layout'}
                  </Button>
                )}
                <ActionsMenu
                  label="Dashboard actions"
                  items={[
                    { label: 'Rename / edit details', onClick: () => setEditModalOpen(true) },
                    { label: 'Duplicate dashboard', onClick: duplicateDashboard },
                    { label: dashboard.is_default ? 'Unset default' : 'Set as default', onClick: toggleDefault },
                    { label: 'Build new report', onClick: () => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`) },
                    { label: 'Create another dashboard', onClick: onOpenCreate },
                    { label: 'Delete dashboard', tone: 'danger', onClick: deleteDashboard },
                  ]}
                />
              </>
            )}
          </>
        )}
      />

      <ErrorNotice error={error} />

      {editingLayout && reports.length > 0 && (
        <Notice tone="info">
          Layout mode: use <strong>← / →</strong> to reorder tiles, toggle <strong>Half / Full width</strong>, or remove reports from this dashboard. Removing a tile keeps the saved report.
        </Notice>
      )}

      {reports.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <div className="max-w-md space-y-1">
              <p className="font-display text-base font-bold text-ink">No reports on this dashboard yet</p>
              <p className="text-xs text-muted">
                Add any saved custom report from your library, or build a new cross-object chart, table, or pivot directly for this dashboard.
              </p>
            </div>
            {session.isOwner && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" size="sm" onClick={() => setAddReportsOpen(true)}>+ Add existing report</Button>
                <Button variant="accent" size="sm" onClick={() => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`)}>
                  + Build new report
                </Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {reports.map((rep, idx) => (
            <CustomDashboardTile
              key={rep.id}
              report={rep}
              datePreset={datePreset}
              refreshNonce={refreshNonce}
              editingLayout={editingLayout}
              isOwner={session.isOwner}
              isFirst={idx === 0}
              isLast={idx === reports.length - 1}
              busy={busy}
              onMoveLeft={() => moveTile(idx, -1)}
              onMoveRight={() => moveTile(idx, 1)}
              onToggleWidth={() => toggleTileWidth(idx)}
              onRemove={() => removeTile(rep.id)}
            />
          ))}
        </div>
      )}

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
  datePreset,
  refreshNonce,
  editingLayout,
  isOwner,
  isFirst,
  isLast,
  busy,
  onMoveLeft,
  onMoveRight,
  onToggleWidth,
  onRemove,
}) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const isFull = Number(report.width) === 2;
  const runLoad = useLoad(
    () => api.post(`/api/report-builder/reports/${encodeURIComponent(report.id)}/run`, {
      entity_id: entityId,
      ...(datePreset ? { dateRangeOverride: { preset: datePreset } } : {}),
    }),
    `cd-rep-${report.id}-${entityId || 'all'}-${datePreset || 'default'}-${refreshNonce}`,
  );
  const result = runLoad.data?.result;

  return (
    <div className={cx('min-w-0', isFull && 'xl:col-span-2')}>
      <Card
        title={report.name}
        subtitle={result ? `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} records` : undefined}
        actions={editingLayout ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" disabled={busy || isFirst} onClick={onMoveLeft} aria-label="Move earlier">←</Button>
            <Button size="sm" variant="ghost" disabled={busy || isLast} onClick={onMoveRight} aria-label="Move later">→</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={onToggleWidth}>
              {isFull ? 'Half' : 'Full'}
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={onRemove}>Remove</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <a href={`#/reports/${encodeURIComponent(report.id)}`} className="text-xs font-medium text-teal hover:underline">Edit</a>
            {isOwner && (
              <ActionsMenu
                label={`Actions for ${report.name}`}
                items={[
                  { label: isFull ? 'Half width' : 'Full width', onClick: onToggleWidth },
                  ...(!isFirst ? [{ label: 'Move earlier', onClick: onMoveLeft }] : []),
                  ...(!isLast ? [{ label: 'Move later', onClick: onMoveRight }] : []),
                  { label: 'Edit report', onClick: () => navigate(`/reports/${encodeURIComponent(report.id)}`) },
                  { label: 'Remove from dashboard', tone: 'danger', onClick: onRemove },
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
          <ReportChart result={result} height={isFull ? 280 : 230} compact={!isFull} />
        )}
        {report.description?.trim() && (
          <p className="mt-2.5 border-t border-line/70 pt-2 text-xs leading-relaxed text-muted">
            {report.description}
          </p>
        )}
      </Card>
    </div>
  );
}

