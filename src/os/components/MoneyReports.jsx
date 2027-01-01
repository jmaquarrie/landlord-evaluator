import { netSeries } from '../../lib/reportFilters.js';
import { useReportFilter } from '../components/ReportEdit.jsx';
// Reports about money that stand by themselves: on Finance › Overview, and on Today.
import { useCallback, useState } from 'react';
import { Bar, ComposedChart, Line, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, DataTable } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { CHART } from '../../lib/chartColours.js';
import { isWide, reportSize } from '../../lib/reportWidths.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { COSTS, INCOME, gbp, useBooks } from '../pages/Books.jsx';
import { useSession } from '../session.jsx';
import { Behind } from './Behind.jsx';

const AXIS = { fontSize: 12, fill: CHART.axis };
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The size of each report on a page NectarOS lays out, kept with your account. Spread onto its `OnToday`. */
export function useReportWidths() {
  const session = useSession();
  const widths = session.preferences?.reportWidths || {};
  return (id, start = false) => ({
    id,
    size: reportSize(widths[id], start),
    wide: isWide(widths, id, start),
    onWide: (wide) => session.updatePreferences({ reportWidths: { ...widths, [id]: wide } }),
  });
}

export function CashflowReport({ filter, months }) {
  const flow = useLoad(() => api.get('/api/reports/cashflow', { ...filter, months }), `flow-${JSON.stringify([filter, months])}`);
  if (flow.error) return <ErrorNotice error={flow.error} onRetry={flow.reload} />;
  return <CashflowWidget data={flow.data} loading={flow.loading} span={months} />;
}

export function FreeAgentReport({ filter, year }) {
  const books = useBooks(filter, year);
  if (books.error) return <ErrorNotice error={books.error} onRetry={books.reload} />;
  if (books.data?.connected.length) return <FreeAgentPnl connected={books.data.connected} from={`${year}-04-06`} to={`${Number(year) + 1}-04-05`} />;
  return <Card title="Profit and loss in FreeAgent">{books.loading ? <Loading /> : <p className="text-sm text-muted">No FreeAgent account is connected.</p>}</Card>;
}

/** The next months: rent in vs everything out, all selected entities added up (base case). */
function CashflowWidget({ data, loading, span = 12 }) {
  const { netAxis } = useReportFilter('dashboard:cashflow');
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
      actions={<a href="#/finance/cashflow" className="no-print text-xs font-medium text-ink hover:underline">Stress test</a>}>
      {rows.length ? (
        <div className="h-48 sm:h-[260px]" role="img" aria-label="Forecast rent and outgoings by month">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={netSeries(rows, 'rent', 'out', netAxis)} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS} axisLine={{ stroke: CHART.grid }} tickLine={false} />
              <YAxis tickFormatter={(v) => gbp(v)} tick={AXIS} axisLine={false} tickLine={false} width={72} />
              <Tooltip content={<ChartTooltip formatter={(v, n) => [gbp(v, 2), n]} />} cursor={{ fill: CHART.hover }} />
              <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />
              <Bar dataKey="rent" name="Rent" fill={INCOME} radius={[4, 4, 0, 0]} isAnimationActive={false} cursor="pointer" onClick={(d) => setMonth(d.month || d.payload?.month)} />
              <Bar dataKey="out" name="Outgoings" fill={COSTS} radius={[4, 4, 0, 0]} isAnimationActive={false} cursor="pointer" onClick={(d) => setMonth(d.month || d.payload?.month)} />
              {netAxis && <YAxis yAxisId="net" orientation="right" tickFormatter={gbp} tick={AXIS} width={66} />}
              {netAxis === 'bar' && <Bar yAxisId="net" dataKey="netAxis" name="Net" fill={CHART.ink} isAnimationActive={false} />}
              {netAxis && netAxis !== 'bar' && <Line yAxisId="net" dataKey="netAxis" name={netAxis === 'cumulative' ? 'Cumulative net' : 'Net'} stroke={CHART.ink} strokeWidth={2} isAnimationActive={false} />}
            </ComposedChart>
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
export function FreeAgentPnl({ connected, from, to }) {
  const ids = connected.map((c) => c.entity_id).join(',');
  const data = useLoad(() => Promise.all(connected.map((c) => api.get('/api/freeagent/pnl', { entity_id: c.entity_id, from, to }).catch((e) => ({ entity_id: c.entity_id, error: e.message })))), `fa-pnl-${ids}-${from}-${to}`);
  return (
    <Card padded={false}>
      <TableHeader title="Profit and loss in FreeAgent" info="Straight from each account's P&L summary" />
      {data.loading ? <Loading /> : (
        <DataTable>
          <thead><tr className="border-t border-line">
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
      )}
    </Card>
  );
}
