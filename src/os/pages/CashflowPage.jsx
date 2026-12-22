// Finance > Cashflow: 12-month forecast per entity, base case vs a stress test you can adjust.
// Server: server/src/domain/cashflow.js. Defaults for the stress test: Settings > Rules > cashflow.
import { useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { EntityDot, ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { todayIso } from '../format.js';

const BASE = '#0B7A5E';
const STRESS = '#C2410C';
const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(Number(n))).toLocaleString('en-GB')}`);
const mon = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

const KNOBS = [
  { key: 'rateRisePoints', label: 'Interest rates up', suffix: 'points', step: 0.5 },
  { key: 'voidMonthsPerProperty', label: 'Empty months a year', suffix: 'per property', step: 0.5 },
  { key: 'rentDropPercent', label: 'Rent falls by', suffix: '%', step: 1 },
  { key: 'bigRepairGbp', label: 'Big repair in month 3', suffix: '£', step: 500 },
];

export function Cashflow({ filter }) {
  const [stress, setStress] = useState({});
  const [stressFixed, setStressFixed] = useState(false);
  const [stressOpen, setStressOpen] = useState(false);
  const query = { ...filter, ...stress, stressFixed: String(stressFixed) };
  const data = useLoad(() => api.get('/api/reports/cashflow', query), JSON.stringify(query));
  const defaults = data.data?.[0]?.stress || {};
  const val = (k) => (stress[k] !== undefined && stress[k] !== '' ? Number(stress[k]) : Number(defaults[k] ?? 0));
  const hasOverrides = Object.values(stress).some((v) => v !== '' && v !== undefined) || stressFixed;
  const summary = data.data?.[0]
    ? `+${val('rateRisePoints')} pts rates · ${val('voidMonthsPerProperty')} void mo · ${val('rentDropPercent')}% rent drop · ${gbp(val('bigRepairGbp'))} repair${stressFixed ? ' · incl. fixed' : ''}`
    : "How long each entity's cash lasts";
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card
        title="Stress test"
        subtitle={stressOpen ? "How long each entity's cash lasts" : summary}
        className={!stressOpen ? '[&>header]:mb-0' : ''}
        actions={(
          <>
            {hasOverrides && (
              <Button size="sm" variant="ghost" onClick={() => { setStress({}); setStressFixed(false); }}>
                Reset
              </Button>
            )}
            <Button size="sm" aria-expanded={stressOpen} onClick={() => setStressOpen((o) => !o)}>
              {stressOpen ? 'Hide stress test ▴' : 'Adjust stress test ▾'}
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
                    <input type="number" min="0" step={k.step} className="h-9 w-28 rounded-lg border border-line px-2 tabular-nums focus:border-brand focus:outline-none"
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
      </Card>
      {data.loading && !data.data ? <Loading /> : data.error ? <ErrorNotice error={data.error} onRetry={data.reload} /> : (
        data.data.map((f) => <EntityForecast key={f.entity_id} f={f} onCash={data.reload} />)
      )}
      <p className="text-xs text-muted">Before tax. Rent from tenancies, costs from Settings, mortgages from loans.</p>
    </div>
  );
}

function EntityForecast({ f, onCash }) {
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
        <label className="mb-3 flex items-center gap-2 text-sm">
          <span className="text-muted">Cash in this entity's bank today</span>
          <input type="number" step="100" aria-label="Cash today" className="h-8 w-32 rounded-lg border border-line px-2 tabular-nums" defaultValue={f.startCash || ''} onBlur={(e) => setCash(e.target.value)} />
          <span className="text-xs text-muted">or connect FreeAgent to use the bank balance</span>
        </label>
      )}
      {f.missing.length > 0 && <div className="mb-3"><Notice tone="warning">{f.missing.join('. ')}.</Notice></div>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Figure label="Net cash, next 12 months" value={gbp(f.base.totals.net)} hint={`${gbp(f.base.totals.rent)} rent in`} />
        <Figure label="Under stress" value={gbp(f.stressed.totals.net)} hint={`Lowest cash ${gbp(f.stressed.lowestCash)}`} danger={f.stressed.totals.net < 0} />
        <Figure label="Monthly mortgage now" value={gbp(f.base.rows[0]?.mortgage)} hint={`Stressed ${gbp(f.stressed.rows[0]?.mortgage)}`} />
      </div>
      <div className="mt-3 h-48 sm:h-64" role="img" aria-label={`Cash balance forecast for ${f.name}, base case and stress case`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
            <CartesianGrid stroke="#E7E5DD" vertical={false} />
            <XAxis dataKey="month" tickFormatter={mon} tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
            <YAxis tickFormatter={(v) => gbp(v)} tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={false} tickLine={false} width={72} />
            <Tooltip formatter={(v, n) => [gbp(v), n === 'base' ? 'Base case' : 'Stress case']} labelFormatter={mon} cursor={{ stroke: '#5B6660', strokeDasharray: '3 3' }} />
            <Legend formatter={(v) => <span className="text-xs text-ink">{v === 'base' ? 'Base case' : 'Stress case'}</span>} />
            {f.reserveTarget > 0 && <ReferenceLine y={f.reserveTarget} ifOverflow="extendDomain" stroke="#5B6660" strokeDasharray="4 4" label={{ value: 'Reserve', position: 'insideTopLeft', fontSize: 11, fill: '#5B6660' }} />}
            <ReferenceLine y={0} stroke="#0F1A16" strokeWidth={1} />
            <Line isAnimationActive={false} type="monotone" dataKey="base" stroke={BASE} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
            <Line isAnimationActive={false} type="monotone" dataKey="stressed" stroke={STRESS} strokeWidth={2} strokeDasharray="6 3" dot={false} activeDot={{ r: 4 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted">Month by month (stress case)</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-muted">{['Month', 'Rent', 'Agent', 'Upkeep', 'Mortgage', 'Insurance', 'Repair', 'Net', 'Cash'].map((h) => <th key={h} className={cx('py-1.5 pr-3 font-medium', h !== 'Month' && 'text-right')}>{h}</th>)}</tr></thead>
            <tbody>
              {f.stressed.rows.map((r) => (
                <tr key={r.month} className="border-t border-line tabular-nums">
                  <td className="py-1.5 pr-3">{mon(r.month)}</td>
                  {[r.rent, r.agentFees, r.maintenance + r.compliance, r.mortgage, r.insurance, r.repair, r.net].map((v, i) => <td key={i} className="py-1.5 pr-3 text-right">{gbp(v)}</td>)}
                  <td className={cx('py-1.5 pr-3 text-right font-medium', r.negative ? 'text-rose-700' : r.belowReserve ? 'text-amber-700' : '')}>{gbp(r.cash)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

function Figure({ label, value, hint, danger }) {
  return (
    <div className="rounded-lg bg-paper px-4 py-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cx('mt-0.5 text-xl font-semibold tabular-nums', danger ? 'text-rose-700' : 'text-ink')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}
