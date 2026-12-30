// Finance > Cashflow: 12-month forecast per entity, base case vs a stress test you can adjust.
// Server: server/src/domain/cashflow.js. Defaults for the stress test: Settings › Finance › Cashflow forecast.
import { useCallback, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Tag, cx, DataTable, Input, TextButton } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { api, useLoad } from '../api.js';
import { EntityDot, ErrorNotice, Loading, Table } from '../components.jsx';
import { Behind } from '../components/Behind.jsx';
import { useSession } from '../session.jsx';
import { todayIso } from '../format.js';
import ReportPart, { ReportFrame, WholeOnly } from '../components/ReportPart.jsx';
import ReportMenu from '../components/ReportMenu.jsx';
import { CHART } from '../../lib/chartColours.js';

const BASE = CHART.in;
const STRESS = CHART.out;
const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(Number(n))).toLocaleString('en-GB')}`);
const mon = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

const KNOBS = [
  { key: 'rateRisePoints', label: 'Interest rates up', suffix: 'points', step: 0.5 },
  { key: 'voidMonthsPerProperty', label: 'Empty months a year', suffix: 'per property', step: 0.5 },
  { key: 'rentDropPercent', label: 'Rent falls by', suffix: '%', step: 1 },
  { key: 'bigRepairGbp', label: 'Big repair in month 3', suffix: '£', step: 500 },
];

export function Cashflow({ filter, months = 12 }) {
  const [stress, setStress] = useState({});
  const [stressFixed, setStressFixed] = useState(false);
  const [stressOpen, setStressOpen] = useState(false);
  const query = { ...filter, months, ...stress, stressFixed: String(stressFixed) };
  const data = useLoad(() => api.get('/api/reports/cashflow', query), JSON.stringify(query));
  const defaults = data.data?.[0]?.stress || {};
  const val = (k) => (stress[k] !== undefined && stress[k] !== '' ? Number(stress[k]) : Number(defaults[k] ?? 0));
  const hasOverrides = Object.values(stress).some((v) => v !== '' && v !== undefined) || stressFixed;
  const summary = data.data?.[0]
    ? `+${val('rateRisePoints')} pts rates · ${val('voidMonthsPerProperty')} void mo · ${val('rentDropPercent')}% rent drop · ${gbp(val('bigRepairGbp'))} repair${stressFixed ? ' · incl. fixed' : ''}`
    : "How long each entity's cash lasts";
  return (
    <ReportFrame menu={<ReportMenu card="finance:cashflow" title="Cashflow" about={`Next ${months} months`} disabled={!data.data} />}>
      <WholeOnly><Card
        title="Stress test"
        subtitle={stressOpen ? "How long each entity's cash lasts" : summary}
        className={!stressOpen ? '[&>header]:mb-0' : ''}
        actions={(
          <>
            {hasOverrides && (
              <Button onClick={() => { setStress({}); setStressFixed(false); }}>
                Reset
              </Button>
            )}
            <Button aria-expanded={stressOpen} onClick={() => setStressOpen((o) => !o)}>
              {stressOpen ? 'Hide stress test' : 'Adjust stress test'}
            </Button>
          </>
        )}
      >
        {stressOpen && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {KNOBS.map((k) => (
                <label key={k.key} className="text-sm">
                  <span className="text-xs font-medium text-muted">{k.label}</span>
                  <span className="mt-1 flex items-center gap-2">
                    <Input type="number" min="0" step={k.step} className="w-28 tabular-nums"
                      value={stress[k.key] ?? defaults[k.key] ?? ''} onChange={(e) => setStress({ ...stress, [k.key]: e.target.value })} />
                    <span className="text-xs text-muted">{k.suffix}</span>
                  </span>
                </label>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={stressFixed} onChange={(e) => setStressFixed(e.target.checked)} />
              Apply the rate rise to fixed-rate loans too (normally they only move when the fix ends)
            </label>
          </>
        )}
      </Card></WholeOnly>
      {data.loading && !data.data ? <Loading /> : data.error ? <ErrorNotice error={data.error} onRetry={data.reload} /> : (
        data.data.map((f) => <ReportPart key={f.entity_id} id={`entity/${f.entity_id}`}><EntityForecast f={f} onCash={data.reload} /></ReportPart>)
      )}
      <WholeOnly><p className="text-xs text-muted">Before tax. Rent from tenancies, costs from Settings, mortgages from loans.</p></WholeOnly>
    </ReportFrame>
  );
}

/** One month of the forecast, line by line, as expected and under stress. */
function MonthBehind({ f, month, onClose }) {
  const at = (c) => c.rows.find((r) => r.month === month);
  const [base, stressed] = [at(f.base), at(f.stressed)];
  const rows = [['Rent', (r) => r.rent], ['Agent', (r) => -r.agentFees], ['Upkeep', (r) => -(r.maintenance + r.compliance)], ['Mortgage', (r) => -r.mortgage],
    ['Insurance', (r) => -r.insurance], ['Licence fees', (r) => -(r.licence || 0)], ['Repair', (r) => -(r.repair || 0)], ['Net for the month', (r) => r.net], [f.cashKnown ? 'Cash at the end' : 'Change in cash since the start', (r) => r.cash]]
    .map(([label, of]) => ({ id: label, label, base: of(base), stressed: of(stressed) })).filter((r) => r.base || r.stressed);
  return (
    <Behind title={`${f.name}, ${mon(month)}`} about="Forecast before tax, from tenancies, loans and policies" onClose={onClose}>
      <Table rows={rows} columns={[
        { key: 'label', label: 'Line' },
        { key: 'base', label: 'Base case', align: 'right', render: (r) => gbp(r.base) },
        { key: 'stressed', label: 'Stress case', align: 'right', render: (r) => gbp(r.stressed) },
      ]} />
    </Behind>
  );
}

function EntityForecast({ f, onCash }) {
  const [month, setMonth] = useState(null); // open over the page
  const close = useCallback(() => setMonth(null), []);
  const session = useSession();
  const entity = session.entities.find((e) => e.id === f.entity_id) || {};
  const canEdit = session.canWrite(f.entity_id) && !f.cashSource.startsWith('FreeAgent');
  const setCash = async (v) => {
    if (v === '' || Number(v) === f.startCash) return;
    await api.patch(`/api/entities/${f.entity_id}`, { cash_balance: Number(v), cash_balance_on: todayIso() });
    onCash();
  };
  const rows = f.base.rows.map((r, i) => ({ month: r.month, base: r.cash, stressed: f.stressed.rows[i].cash }));
  const runOut = f.stressed.firstNegative;
  const tone = runOut ? 'danger' : f.stressed.firstBelowReserve ? 'warning' : 'success';
  return (
    <Card title={<span className="flex items-center gap-2"><EntityDot entity={entity} />{f.name}</span>}
      subtitle={`Starting cash ${f.cashKnown ? gbp(f.startCash) : 'unknown'} (${f.cashSource}) · reserve target ${gbp(f.reserveTarget)}`}
      actions={!f.cashKnown ? <Tag tone="warning">Cash movements only</Tag> : <Tag tone={tone}>{runOut ? `Stress case runs out ${mon(runOut)}` : f.stressed.firstBelowReserve ? `Stress case under reserve from ${mon(f.stressed.firstBelowReserve)}` : 'Holds up under stress'}</Tag>}>
      {!f.cashKnown && <Notice>The chart shows changes from zero. Confirm opening cash before comparing balances with the reserve.</Notice>}
      {canEdit && (
        <label className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Cash in this entity's bank today</span>
          <Input type="number" step="100" aria-label="Cash today" className="w-32 tabular-nums" defaultValue={f.startCash || ''} onBlur={(e) => setCash(e.target.value)} />
          <span className="text-xs text-muted">or connect FreeAgent to use the bank balance</span>
        </label>
      )}
      {f.missing.length > 0 && <div className="mb-3"><Notice tone="warning">{f.missing.join('. ')}.</Notice></div>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Figure label={`Net cash, next ${rows.length} months`} value={gbp(f.base.totals.net)} hint={`${gbp(f.base.totals.rent)} rent in`} />
        <Figure label="Under stress" value={gbp(f.stressed.totals.net)} hint={`Lowest cash ${gbp(f.stressed.lowestCash)}`} danger={f.stressed.totals.net < 0} />
        <Figure label="Monthly mortgage now" value={gbp(f.base.rows[0]?.mortgage)} hint={`Stressed ${gbp(f.stressed.rows[0]?.mortgage)}`} />
      </div>
      <div className="mt-3 h-48 sm:h-64" role="img" aria-label={`Cash balance forecast for ${f.name}, base case and stress case`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 8 }} className="cursor-pointer" onClick={(at) => at?.activeLabel && setMonth(at.activeLabel)}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={mon} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={{ stroke: CHART.grid }} tickLine={false} />
            <YAxis tickFormatter={(v) => gbp(v)} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={72} />
            <Tooltip content={<ChartTooltip formatter={(v, n) => [gbp(v), n === 'base' ? 'Base case' : 'Stress case']} labelFormatter={mon} />} cursor={{ stroke: CHART.axis, strokeDasharray: '3 3' }} />
            <Legend formatter={(v) => <span className="text-xs text-ink">{v === 'base' ? 'Base case' : 'Stress case'}</span>} />
            {f.reserveTarget > 0 && <ReferenceLine y={f.reserveTarget} ifOverflow="extendDomain" stroke={CHART.axis} strokeDasharray="4 4" label={{ value: 'Reserve', position: 'insideTopLeft', fontSize: 12, fill: CHART.axis }} />}
            <ReferenceLine y={0} stroke={CHART.ink} strokeWidth={1} />
            <Line isAnimationActive={false} type="monotone" dataKey="base" stroke={BASE} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
            <Line isAnimationActive={false} type="monotone" dataKey="stressed" stroke={STRESS} strokeWidth={2} strokeDasharray="6 3" dot={false} activeDot={{ r: 4 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      {month && <MonthBehind f={f} month={month} onClose={close} />}
      <details className="mt-3 text-sm">
        <summary>Month by month (stress case)</summary>
        <div className="mt-2 overflow-x-auto">
          <DataTable flush>
            <thead><tr>{['Month', 'Rent', 'Agent', 'Upkeep', 'Mortgage', 'Insurance', 'Licences', 'Repair', 'Net', 'Cash'].map((h) => <th key={h} className={cx(h !== 'Month' && 'text-right')}>{h}</th>)}</tr></thead>
            <tbody>
              {f.stressed.rows.map((r) => (
                <tr key={r.month} className="tabular-nums">
                  <td><TextButton onClick={() => setMonth(r.month)}>{mon(r.month)}</TextButton></td>
                  {[r.rent, r.agentFees, r.maintenance + r.compliance, r.mortgage, r.insurance, r.licence || 0, r.repair, r.net].map((v, i) => <td key={i} className="text-right">{gbp(v)}</td>)}
                  <td className={cx('text-right font-medium', r.negative ? 'text-rose-700' : r.belowReserve ? 'text-amber-700' : '')}>{gbp(r.cash)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      </details>
    </Card>
  );
}

function Figure({ label, value, hint, danger }) {
  return (
    <div data-figure="" className="rounded-lg bg-paper px-4 py-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cx('mt-0.5 text-xl font-semibold tabular-nums', danger ? 'text-rose-700' : 'text-ink')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}
