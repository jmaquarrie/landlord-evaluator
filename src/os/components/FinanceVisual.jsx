import { useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  ReferenceLine,
  ReferenceDot,
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ComposedChart,
  Area,
} from 'recharts';
import { Glyph, IconButton, Heading, Button, TextButton, Picker, Input, Toggle, Modal } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { todayIso } from '../format.js';
import { useBehindBooks } from '../pages/Books.jsx';

import { useReportWidths } from './MoneyReports.jsx';
import ResizeCorner from './ResizeCorner.jsx';
import { gridStyle } from '../../lib/reportWidths.js';
import { addMonthsYm } from '../../lib/ukDate.js';
import { investmentRoom, outlook } from '../../lib/finance/overview.js';

const teal = '#19b596',
  orange = '#ff884e',
  purple = '#9685ee',
  red = '#ef626e';
const colours = [purple, orange, teal, '#509bdb', '#d074a9', '#92b552', '#ae8b68'];
const gbp = (v) => (v == null ? '—' : Number(v).toLocaleString('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }));
const percent = (v) => (v == null ? '—' : v + '%');
const month = (m) =>
  m === 'Now'
    ? m
    : new Date(m.slice(0, 7) + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const ask = (q) => window.dispatchEvent(new CustomEvent('nectar:ask', { detail: q }));
const axis = { axisLine: false, tickLine: false, fontSize: 11, tick: { fill: 'currentColor' } };
const tip = (
  <Tooltip
    formatter={gbp}
    labelFormatter={month}
    contentStyle={{ background: '#20242d', color: 'white', border: 0, borderRadius: 10 }}
    cursor={{ fill: '#9992' }}
  />
);
const poundAxis = <YAxis {...axis} width={54} tickFormatter={(v) => (Math.abs(v) >= 1000 ? '£' + +(v / 1000).toFixed(1) + 'k' : gbp(v))} />;
const grid = <CartesianGrid vertical={false} stroke="currentColor" opacity={0.12} />;
const Empty = ({ children }) => <p className="p-3 text-sm text-muted">{children}</p>;
const cards = [
  ['flow', 'Cashflow & forecast', 7, '#/finance/cashflow'],
  ['rent', 'Rent collected', 5, '#/finance/rent-ledger'],
  ['months', 'Income & costs', 7, '#/finance/pnl'],
  ['costs', 'Where money goes', 5, '#/finance/transactions'],
  ['homes', 'Property performance', 7, '#/portfolio'],
  ['room', 'Available to invest', 5, '#/growth/planner'],
  ['wealth', 'Wealth growth', 12, '#/finance/balance-sheet'],
];
function Spark({ values }) {
  if (!values || values.length < 2 || values.some((v) => !Number.isFinite(v))) return null;
  const min = Math.min(...values),
    range = Math.max(...values) - min;
  const points = values.map((v, i) => [(i * 64) / (values.length - 1), range ? 20 - ((v - min) / range) * 18 : 11].join(',')).join(' ');
  return (
    <svg viewBox="0 0 64 22" width="64" height="22" aria-hidden>
      <polyline points={points} fill="none" stroke={teal} strokeWidth="2" />
    </svg>
  );
}
function Tile({ meta, size, onWide, children, move }) {
  const box = useRef(null);
  const [expanded,setExpanded]=useState(false);
  const [id, title, , href] = meta;
  return (
    <section
      ref={box}
      className="report-slot group/card relative min-w-0"
      style={gridStyle(size)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => move(e.dataTransfer.getData('text/plain'), id)}
    >
      <div className="report-content">
        <div className="panel space-y-3 p-3 sm:p-4">
          <div className="flex items-center gap-2 pr-6">
          <Heading className="min-w-0 flex-1 cursor-grab" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', id)}>
            <a href={href} className="flex items-center justify-between hover:text-brand" draggable={false}>
              {title}
              <Glyph name="external" />
            </a>
          </Heading>
          <IconButton icon="expand" label={'Expand '+title} onClick={()=>setExpanded(true)}/>
          </div>
          {expanded&&<Modal open wide title={title} onClose={()=>setExpanded(false)}>
            {children}
            <TextButton href={href} onClick={()=>setExpanded(false)}>Open report</TextButton>
          </Modal>}
          {children}
        </div>
      </div>
      <ResizeCorner box={box} title={title} size={size} onWide={onWide} />
    </section>
  );
}
function Ring({ items, label }) {
  const total = items.reduce((s, i) => s + i.value, 0);
  let start = 0;
  const parts = items.map(({ value, color }) => {
    const end = start + (100 * value) / total;
    const part = color + ' ' + start + '% ' + end + '%';
    start = end;
    return part;
  });
  return (
    <div className="flex min-h-44 flex-wrap items-center justify-evenly gap-4">
      {total > 0 && (
        <div className="relative size-36 shrink-0">
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: 'conic-gradient(' + parts.join(',') + ')',
              maskImage: 'radial-gradient(circle,transparent 50%,black 51%)',
            }}
          />
          <strong className="absolute inset-0 grid place-items-center text-xl">{label}</strong>
        </div>
      )}
      <div className="min-w-0 flex-1 basis-36">
        {items.map((i, k) => (
          <TextButton
            key={k}
            href={i.href}
            onClick={i.click}
            className="flex w-full items-center gap-2 py-1 text-left"
            title={i.name + ' · ' + gbp(i.value)}
          >
            <span className="size-2 shrink-0 rounded-full" style={{ background: i.color }} />
            <span className="truncate">{i.name}</span>
            <b className="ml-auto">{gbp(i.value)}</b>
          </TextButton>
        ))}
      </div>
    </div>
  );
}
function Rankings({ b, perf, show }) {
  const [metric, set] = useState('profit');
  const list = ['profit', 'maintenance'].includes(metric)
    ? b.properties.map((p) => ({ ...p, value: metric === 'profit' ? p.income - p.costs : p.maintenance }))
    : (perf?.properties || []).map((p) => ({ ...p, value: metric === 'gain' ? p.gain : p.now?.[metric] }));
  const rows = list.filter((p) => p.value != null).sort((a, b) => b.value - a.value);
  const high = Math.max(0, ...rows.map((p) => p.value)),
    low = Math.min(0, ...rows.map((p) => p.value));
  const scale = 100 / (high - low || 1);
  return (
    <>
      <Picker aria-label="Rank properties by" value={metric} onChange={(e) => set(e.target.value)}>
        {Object.entries({
          profit: 'Operating profit',
          grossYield: 'Gross yield',
          netYield: 'Net yield',
          cashOnCash: 'Annual cash return',
          gain: 'Capital gain',
          maintenance: 'Repairs & maintenance',
        }).map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </Picker>
      {!rows.length && <Empty>No figures for this measure.</Empty>}
      {rows.map((p) => (
        <TextButton
          key={p.property_id || 'none'}
          className="flex w-full items-center gap-2"
          title={p.name}
          href={metric !== 'profit' ? (p.property_id ? '#/property/' + p.property_id + '/money' : '#/finance/transactions') : undefined}
          onClick={
            metric === 'profit'
              ? () => show('income', { property_id: p.property_id ?? null, title: p.name + ' · income and costs' })
              : undefined
          }
        >
          <span className="w-1/3 truncate text-left">{p.name}</span>
          <span className="relative h-3 flex-1">
            <span
              className="absolute inset-y-0 rounded-sm"
              style={{
                background: p.value < 0 ? red : teal,
                left: (Math.min(0, p.value) - low) * scale + '%',
                width: Math.abs(p.value) * scale + '%',
              }}
            />
          </span>
          <b>{['profit', 'gain', 'maintenance'].includes(metric) ? gbp(p.value) : percent(p.value)}</b>
        </TextButton>
      ))}
    </>
  );
}
function Room({ plan }) {
  const [tax, setTax] = useState('0'),
    [other, setOther] = useState('0');
  const rows = plan.entities;
  const available = investmentRoom(rows, tax, other);
  const sum = (k) => (rows.some((r) => r[k] == null) ? null : rows.reduce((s, r) => s + r[k], 0));
  return (
    <>
      <strong className="text-xl">{gbp(available)}</strong>
      {available == null && <Empty>Check balances, project budgets and deductions before estimating available cash.</Empty>}
      {[
        ['Bank balance', 'cash'],
        ['Operating reserves', 'reserve'],
        ['Committed projects', 'committed'],
      ].map(([label, key]) => (
        <div key={key} className="flex justify-between text-sm">
          <span>{label}</span>
          <b>{gbp(sum(key))}</b>
        </div>
      ))}
      {[
        [tax, setTax, 'Tax provision'],
        [other, setOther, 'Other liabilities'],
      ].map(([v, set, label]) => (
        <label key={label} className="flex items-center justify-between gap-2 text-sm">
          {label} (£)
          <Input type="number" min="0" className="w-24" value={v} onChange={(e) => set(e.target.value)} />
        </label>
      ))}
      <p className="text-xs text-muted">Estimate only. Enter extra deductions for this scenario. Excludes refinancing.</p>
      <TextButton href="#/growth/planner">Check acquisition budget</TextButton>
      {plan.totals.release > 0 && (
        <p className="text-xs text-muted">Potential equity release {gbp(plan.totals.release)} subject to lending checks.</p>
      )}
    </>
  );
}
function useData(path, query, enabled = true) {
  return useLoad(() => (enabled ? api.get('/api/reports/' + path, query) : null), 'reports-' + path + JSON.stringify([enabled, query]));
}
function Scenario({ apply, close }) {
  const [values, set] = useState({ rateRisePoints: 1, bigRepairGbp: 0, rentDropPercent: 0, purchase: 0 });
  return (
    <Modal open title="What if?" onClose={close}>
      <p className="text-sm">
        Preview only. Purchase cash is deducted immediately. New borrowing and rental income from the purchase are excluded.
      </p>
      {Object.entries({
        purchase: 'Cash used for a purchase (£)',
        rateRisePoints: 'Rate rise (percentage points)',
        bigRepairGbp: 'Repair in month three (£ per entity)',
        rentDropPercent: 'Rent reduction (%)',
      }).map(([k, label]) => (
        <label key={k} className="my-3 block text-sm">
          {label}
          <Input type="number" min="0" value={values[k]} onChange={(e) => set({ ...values, [k]: e.target.value })} />
        </label>
      ))}
      <Button
        disabled={Object.values(values).some((v) => v === '' || Number(v) < 0) || values.rentDropPercent > 100}
        onClick={() => {
          apply(values);
          close();
        }}
      >
        Preview forecast
      </Button>
    </Modal>
  );
}
export default function FinanceVisual({ b, filter, period, config, save, position }) {
  const session = useSession();
  const sized = useReportWidths();
  const [scenario, apply] = useState(null),
    [edit, setEdit] = useState(false);
  const now = todayIso().slice(0, 7);
  const selected = period.to.slice(0, 7) < now ? period.to.slice(0, 7) : now;
  const six = addMonthsYm(selected, -5) + '-01';
  const property = filter.property_id;
  const hidden = config.hidden || ['wealth'];
  const extraMonths=useData('books',{...filter,detail:'trend',from:six,to:period.to},
    period.from>six && !(hidden.includes('months') && hidden.includes('head')));
  const trend=period.from<=six ? {data:b} : extraMonths;
  const [show, dialog] = useBehindBooks(b, filter);
  const [bars, barDialog] = useBehindBooks(trend.data || b, filter);

  const { purchase = 0, ...stress } = scenario || {};
  const flow = useData('cashflow', { ...filter, months: 12, ...stress, voidMonthsPerProperty: 0, stressFixed: false }, !property);
  const performance = useData('performance', filter, session.can('properties'));
  const capital = useData('capital-plan', filter, session.isOwner && !property && !hidden.includes('room'));
  const full = performance.data;
  const home = full?.properties.find((p) => p.property_id === property);
  const perf =
    property && full
      ? {
          ...full,
          properties: home ? [home] : [],
          checks: [],
          moves: [],
          trend: [],
          leftOut: home?.value == null ? [property] : [],
          totals: { equity: home?.equity, ltv: home?.ltv, cashOnCash: home?.now?.cashOnCash },
        }
      : full;
  const totals = perf?.properties.length && !perf.leftOut.length ? perf.totals : null;
  const rent = position.data;
  const rentHref = property ? '#/property/' + property + '/tenancy' : '#/finance/rent-ledger';
  const cash = outlook(flow.data, b.history, scenario);
  const chart = cash?.rows.map((r) => ({ ...r, forecast: r.forecast == null ? null : r.forecast - Number(purchase) }));
  const issues = rent?.rows.filter((r) => r.review) || [];
  const stale = rent?.accounts.some((a) => a.warning);
  const checks = [
    b.connected.some((c) => c.last_error || !c.last_sync_at) && ['FreeAgent sync needs attention.', 'Check sync', '#/finance/transactions'],
    stale && ['Rent figures need a sync check.', 'Check rent', '#/finance/rent-ledger'],
    cash &&
      !scenario &&
      cash.shortfall && [
        'Forecast cash falls below reserves in ' + month(cash.shortfall.month) + '.',
        'Review forecast',
        '#/finance/cashflow',
      ],
    issues.length > 0 && [issues[0].property_name + ' · ' + (issues[0].reason || issues[0].status), 'Review rent', '#/finance/rent-ledger'],
    !property &&
      b.unexplained.count > 0 && [
        b.unexplained.count + ' bank payments need explaining.',
        'Review payments',
        '#/finance/transactions?review=1',
      ],
    ...(perf?.checks || [])
      .filter((c) => ['warning', 'danger'].includes(c.tone))
      .map((c) => [c.label + ' · ' + c.value, 'Review', c.id === 'rent' ? '#/finance/pnl' : '#/finance/loans']),
    ...(perf?.moves || []).slice(0, 1).map((m) => [m.title + ' ' + m.detail, 'Explore', '#' + m.href]),
  ].filter(Boolean);
  const snoozeKey = 'finance.snoozes.' + session.me?.user?.id + '.' + (filter.entity_id || 'all');
  const [dismissed, dismiss] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(snoozeKey) || '{}') || {};
    } catch {
      return {};
    }
  });
  const active = checks.filter(([title]) => dismissed[title] !== todayIso());
  const summary =
    (b.lineCount ? 'Operating result for ' + period.label + ' is ' + gbp(b.totals.net) + '.' : 'No entries in ' + period.label + '.') +
    (b.bankMovement != null ? ' Bank movement ' + (b.bankMovement > 0 ? '+' : '') + gbp(b.bankMovement) + '.' : '');
  const spark = {
    'Cash now': b.history?.map((r) => r.actual),
    'Operating profit': trend.data?.months.map((r) => r.net),
    Equity: perf?.trend.map((r) => r.equity),
    LTV: perf?.trend.map((r) => (r.value > 0 ? r.debt / r.value : null)),
  };
  const expenses = (b.spend || []).filter((s) => s.value > 0);
  const configured = cards.filter(
    ([id]) =>
      (!property || !['flow', 'room', 'wealth'].includes(id)) &&
      (id !== 'room' || session.isOwner) &&
      (id !== 'rent' || !!b.connected.length) &&
      (!['rent', 'wealth'].includes(id) || session.can('properties')),
  );
  const move = (a, z) => {
    const order = configured.map((c) => c[0]);
    if (!order.includes(a) || a === z) return;
    order.splice(order.indexOf(a), 1);
    order.splice(order.indexOf(z), 0, a);
    save({ ...config, order });
  };
  configured.sort((a, b) => (config.order?.indexOf(a[0]) ?? 0) - (config.order?.indexOf(b[0]) ?? 0));
  const wealth = perf?.trend.map((r) => {
    const cash = b.history?.find((h) => h.month === r.month)?.actual;
    return { ...r, cash, net: cash == null ? null : cash + r.equity };
  });
  const content = {
    flow: (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-xl">{gbp(cash?.cash)}</strong>
          <TextButton onClick={() => (scenario ? apply(null) : setEdit(true))}>{scenario ? 'Reset scenario' : 'What if?'}</TextButton>
        </div>
        {!cash ? (
          <Empty>Waiting for confirmed balances in all selected entities.</Empty>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={185}>
              <LineChart data={chart}>
                {grid}
                {poundAxis}
                <XAxis {...axis} dataKey="month" tickFormatter={month} minTickGap={18} />
                {tip}
                <ReferenceLine y={cash.reserve} stroke={orange} strokeDasharray="3 4" ifOverflow="extendDomain" />
                {perf?.renewals
                  ?.filter((m) => chart.some((r) => r.month === m))
                  .map((m) => (
                    <ReferenceLine
                      key={m}
                      x={m}
                      stroke={purple}
                      strokeDasharray="2 3"
                      label={{ value: 'Fix ends', fill: purple, fontSize: 10, position: 'insideTop' }}
                    />
                  ))}
                <Line type="linear" dataKey="actual" strokeWidth={3} name="Balance" stroke={teal} dot={false} isAnimationActive={false} />
                <Line
                  type="linear"
                  dataKey="forecast"
                  name={scenario ? 'Scenario' : 'Forecast'}
                  stroke={teal}
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  dot={false}
                  isAnimationActive={false}
                />
                {chart
                  .filter((r) => r.forecast != null && r.forecast < cash.reserve)
                  .map((r) => (
                    <ReferenceDot key={r.month} x={r.month} y={r.forecast} fill={red} r={3} />
                  ))}
              </LineChart>
            </ResponsiveContainer>
            <div className="text-xs text-muted">
              {b.history?.length > 1 ? 'Reconstructed balances · ' : ''}
              {scenario ? 'Scenario' : '12-month forecast'} low {gbp(cash.low - purchase)} · Reserve {gbp(cash.reserve)}
            </div>
            {flow.data.some((e) => e.missing.length > 0) && (
              <details className="text-xs text-muted">
                <summary>Check forecast assumptions</summary>
                {flow.data.flatMap((e) =>
                  e.missing.map((m) => (
                    <p key={e.entity_id + m}>
                      {e.name} · {m}
                    </p>
                  )),
                )}
              </details>
            )}
          </>
        )}
      </>
    ),
    rent: position.error ? (
      <Empty>Rent unavailable</Empty>
    ) : !rent ? (
      <Loading />
    ) : (
      <>
        <p className="text-sm text-muted">
          {month(selected)} · Connected accounts {stale ? '· Unconfirmed' : ''}
        </p>
        {rent.expected > 0 && rent.received >= 0 && !stale ? (
          <Ring
            label={Math.round((100 * rent.received) / rent.expected) + '%'}
            items={[
              { name: 'Received', value: Math.max(0, rent.received), color: teal, href: rentHref },
              { name: 'Remaining', value: Math.max(0, rent.expected - rent.received), color: orange, href: rentHref },
            ]}
          />
        ) : (
          <Empty>
            {stale ? 'Check sync before comparing rent.' : rent.received < 0 ? 'Refunds exceeded receipts.' : 'No rent expected.'}
          </Empty>
        )}
        <TextButton href={rentHref}>
          Net received {gbp(rent.received)} / {gbp(rent.expected)} expected
        </TextButton>
      </>
    ),
    months: (
      <>
        <div className="text-sm">
          <span style={{ color: purple }}>●</span> Income · <span style={{ color: orange }}>●</span> Costs ·{' '}
          {trend.data && month(trend.data.from)} – {month(period.to)}
        </div>
        <ResponsiveContainer width="100%" height={195}>
          <BarChart data={trend.data?.months || []}>
            {grid}
            {poundAxis}
            <XAxis {...axis} dataKey="month" tickFormatter={month} />
            {tip}
            {['income', 'costs'].map((key, i) => (
              <Bar
                key={key}
                dataKey={key}
                name={i ? 'Costs' : 'Income'}
                fill={i ? orange : purple}
                maxBarSize={27}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
                cursor="pointer"
                onClick={(r) => bars(key, { month: r.month || r.payload.month })}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
        <div className="flex flex-wrap gap-3">
          <span className="text-xs text-muted">{period.label}</span>
          {['income', 'costs'].map((k) => (
            <TextButton key={k} onClick={() => show(k, { title: k === 'income' ? 'Income' : 'Costs' })}>
              {k === 'income' ? 'Income' : 'Costs'} {gbp(b.totals[k])}
            </TextButton>
          ))}
        </div>
      </>
    ),
    costs: expenses.length ? (
      <>
        <Ring
          label={gbp(expenses.reduce((s, e) => s + e.value, 0))}
          items={expenses.map((s, i) => ({
            ...s,
            color: colours[i % colours.length],
            name: s.category || 'Other',
            click: () => show('costs', { category: s.category, title: s.category || 'Other' }),
          }))}
        />
        <p className="text-xs text-muted">{period.label} · Excludes capital and net credit categories</p>
      </>
    ) : (
      <Empty>No running costs for this period.</Empty>
    ),
    homes: <Rankings b={b} perf={perf} show={show} />,
    room: capital.data ? <Room plan={capital.data} /> : <Empty>Capital plan unavailable.</Empty>,
    wealth: perf?.trend.length ? (
      <ResponsiveContainer width="100%" height={220}>
        <ComposedChart data={wealth}>
          {grid}
          {poundAxis}
          <XAxis {...axis} dataKey="month" tickFormatter={month} />
          {tip}
          <Area stackId="value" dataKey="equity" name="Equity" stroke={teal} fill={teal} />
          <Area stackId="value" dataKey="debt" name="Borrowing" stroke={purple} fill={purple} />
          <Line dataKey="cash" name="Bank cash" stroke={orange} />
          <Line dataKey="net" name="Equity plus cash" stroke="currentColor" />
        </ComposedChart>
      </ResponsiveContainer>
    ) : (
      <Empty>Monthly valuation snapshots will appear here.</Empty>
    ),
  };
  return (
    <>
      {dialog}
      {barDialog}
      {edit && <Scenario apply={apply} close={() => setEdit(false)} />}
      {[flow, capital, performance, position, trend].map((r, i) => r.error && <ErrorNotice key={i} error={r.error} onRetry={r.reload} />)}
      <div className="panel flex flex-wrap items-center gap-3 p-3 sm:p-4 text-sm">
        <TextButton
          title="Ask Maestro about these figures"
          onClick={() => ask('Explain my financial position and the most important next step. ' + summary + ' ' + (active[0]?.[0] || ''))}
        >
          ✦ Maestro
        </TextButton>
        <div className="min-w-0 flex-auto basis-60">
          {summary} {active[0]?.[0]}
        </div>
        {active.length > 0 && <Button href={active[0][2]}>{active[0][1]}</Button>}
        {!!active.length && (
          <details className="basis-full">
            <summary className="cursor-pointer text-xs text-muted">Financial checks ({active.length})</summary>
            {active.map(([title, label, href], i) => (
              <div key={i} className="flex flex-wrap gap-3 py-2">
                <span className="flex-1">{title}</span>
                <TextButton href={href}>{label}</TextButton>
                <TextButton onClick={() => ask('Explain this finance check and my options. ' + title)}>Ask Maestro</TextButton>
                <TextButton
                  onClick={() => {
                    const next = { ...dismissed, [title]: todayIso() };
                    dismiss(next);
                    try {
                      localStorage.setItem(snoozeKey, JSON.stringify(next));
                    } catch {}
                  }}
                >
                  Hide today
                </TextButton>
              </div>
            ))}
          </details>
        )}
      </div>
      {!hidden.includes('head') && (
        <div className="panel grid grid-cols-2 gap-3 p-3 sm:p-4 sm:grid-cols-3 lg:grid-cols-5">
          {[
            ['Cash now', gbp(cash?.cash), 'Opening balance for the forecast', '#/finance/cashflow'],
            ['Operating profit', gbp(b.totals.net), 'Income less running costs for ' + period.label, '#/finance/pnl'],
            ['Equity', gbp(totals?.equity), 'Current valuations less borrowing', '#/finance/balance-sheet'],
            ['Annual cash return', percent(totals?.cashOnCash), 'Estimated annual cashflow divided by cash invested', '#/growth'],
            ['LTV', percent(totals?.ltv), 'Borrowing divided by property value', '#/finance/loans'],
          ]
            .filter(([label]) => !property || label !== 'Cash now')
            .map(([label, v, hint, href]) => (
              <a key={label} href={href} title={hint} className="hover:text-brand">
                <div className="text-xs text-muted">{label}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-xl tabular-nums">{v}</b>
                  <Spark values={spark[label]} />
                </div>
              </a>
            ))}
        </div>
      )}
      <div className="report-grid">
        {configured
          .filter((c) => !hidden.includes(c[0]))
          .map((meta) => {
            const id = 'visual:' + meta[0],
              sz = sized(id);
            return (
              <Tile
                key={id}
                meta={property ? [...meta.slice(0, 3), meta[0] === 'rent' ? rentHref : '#/property/' + property + '/money'] : meta}
                size={session.preferences?.reportWidths?.[id] ? sz.size : { columns: meta[2], rows: 0 }}
                onWide={sz.onWide}
                move={move}
              >
                {content[meta[0]]}
              </Tile>
            );
          })}
      </div>
    </>
  );
}
export function VisualSettings({ config, save }) {
  const hidden = config.hidden || ['wealth'];
  return [['head', 'Headline figures'], ...cards].map(([id, title]) => (
    <Toggle
      key={id}
      label={title}
      checked={!hidden.includes(id)}
      onChange={() => save({ ...config, hidden: hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id] })}
    />
  ));
}
