import {closedByDefault} from '../../lib/dealRetention.js';
// Dashboards: every money report in one place, HubSpot style. Reads the FreeAgent books
// (/api/reports/books), FreeAgent's own P&L per account (/api/freeagent/pnl, owner only), the
// rental cashflow forecast (/api/reports/cashflow) and net worth (/api/reports/net-worth).
// Which tiles show is a setting (`dashboards.widgets`), changed with Customise.
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Select, Tag, cx } from '../../components/ui.jsx';
import { dealStages } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer, TableHeader } from '../components.jsx';
import { COSTS, CategoryList, INCOME, KpiTile, MonthsChart, PropertyTable, SyncBar, gbp, taxYears, useBooks } from './Books.jsx';
import ReportChart from '../components/ReportChart.jsx';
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

export default function DashboardsPage() {
  return (
    <RequireServer title="Dashboards">
      <Dashboards />
    </RequireServer>
  );
}

function Dashboards() {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const [year, setYear] = useState(taxYears()[0].value);
  const [sales,setSales]=useState(false);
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

  if (sales) return <>
    <PageHeader title="Monthly sales" actions={<Button onClick={()=>setSales(false)}>Finance dashboard</Button>}/>
    <MonthlySales meta={allSettings.data?.deal_stage_meta || {}}/>
    <SalesPipelineCard dealStageMeta={allSettings.data?.deal_stage_meta || {}}/>
  </>;
  if (books.loading || allSettings.loading) return <><PageHeader title="Dashboards" /><Loading /></>;
  const b = books.data;
  const h = worth.data?.household;
  const cash = b ? b.bank.reduce((t, a) => t + (a.current_balance || 0), 0) : 0;

  return (
    <>
      <PageHeader title="Dashboards" subtitle="Finance, rental cashflow and profit, together"
        actions={<>
          <Button onClick={() => navigate('/reports')}>Custom reports</Button>
          <Button onClick={()=>setSales(true)}>Sales dashboard</Button>
          <Select value={year} onChange={setYear} aria-label="Tax year" options={taxYears()} />
          {session.isOwner && <Button onClick={() => setCustomising((c) => !c)} aria-expanded={customising}>{customising ? 'Done' : 'Customise'}</Button>}
        </>} />
      {customising && (
        <Card title="Show on this dashboard" className="mb-5">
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
              <KpiTile label="Costs" value={gbp(b.totals.costs)} />
              <KpiTile label="Profit" value={gbp(b.totals.net)} tone={b.totals.net < 0 ? 'danger' : 'neutral'} hint={b.totals.income ? `${Math.round((b.totals.net / b.totals.income) * 100)}% margin` : 'Before tax'} />
              <KpiTile label="Cash in bank" value={b.bank.length ? gbp(cash) : '—'} hint="FreeAgent balances" />
              <KpiTile label="Portfolio value" value={h ? gbp(h.value) : '—'} hint={h?.ltv != null ? `LTV ${h.ltv}%` : 'Add valuations'} />
              <KpiTile label="Equity" value={h ? gbp(h.equity) : '—'} hint={h ? `Debt ${gbp(h.debt)}` : ''} />
            </div>
          )}
          {on('unexplained') && b.unexplained.count > 0 && (
            <Notice tone="warning">{b.unexplained.count} bank line{b.unexplained.count === 1 ? '' : 's'} ({gbp(b.unexplained.total, 2)}) still to explain in FreeAgent. They join these figures once explained and fetched.</Notice>
          )}
          <PinnedCustomReportsSection />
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

function PinnedCustomReportsSection() {
  const session = useSession();
  const pinnedLoad = useLoad(() => api.get('/api/report-builder/reports', { pinned: 'true' }).catch(() => []), 'dash-pinned-reports');
  const items = pinnedLoad.data || [];

  if (!items.length && !session.isOwner) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">
          Custom reports{items.length ? ` (${items.length})` : ''}
        </div>
        <div className="flex items-center gap-2">
          <a href="#/reports" className="text-xs font-medium text-teal hover:underline">Manage reports →</a>
          {session.isOwner && (
            <Button size="sm" variant="accent" onClick={() => navigate('/reports/new')}>+ Build report</Button>
          )}
        </div>
      </div>
      {items.length > 0 ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {items.map((rep) => (
            <PinnedReportTile
              key={rep.id}
              report={rep}
              onUnpin={session.isOwner ? async () => {
                await api.patch(`/api/report-builder/reports/${encodeURIComponent(rep.id)}`, { pinned_to_dashboard: false });
                pinnedLoad.reload();
              } : null}
            />
          ))}
        </div>
      ) : (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
            <p className="text-xs text-muted">
              Pin any report from the <a href="#/reports" className="font-medium text-teal hover:underline">Custom Report Builder</a> to track Deals, Properties, Tasks, Compliance, Loans, or Contacts live on this dashboard.
            </p>
            {session.isOwner && (
              <Button size="sm" onClick={() => navigate('/reports')}>Browse templates</Button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

function PinnedReportTile({ report, onUnpin }) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const runLoad = useLoad(
    () => api.post(`/api/report-builder/reports/${encodeURIComponent(report.id)}/run`, { entity_id: entityId }),
    `dash-rep-${report.id}-${entityId || 'all'}`,
  );
  const result = runLoad.data?.result;

  return (
    <Card
      title={report.name}
      subtitle={result ? `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} records` : report.description || undefined}
      actions={(
        <>
          <a href={`#/reports/${report.id}`} className="text-xs font-medium text-teal hover:underline">Edit</a>
          {onUnpin && (
            <button type="button" onClick={onUnpin} className="text-xs text-muted hover:text-ink">Unpin</button>
          )}
        </>
      )}
    >
      {runLoad.loading && !result ? (
        <Loading />
      ) : runLoad.error ? (
        <ErrorNotice error={runLoad.error} onRetry={runLoad.reload} />
      ) : (
        <ReportChart result={result} height={220} compact />
      )}
    </Card>
  );
}
