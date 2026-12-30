// Finance > Overview: how the whole portfolio is doing, in one line of figures and four questions. Today shows the first as an answer.
// Every figure and every judgement comes from the server (server/src/domain/performance.js).
import { Fragment, useCallback, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Answer, Button, Card, Caret, DataTable, FigureRow, LinePicture, Notice, Stat, Tag, TextButton, cx } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { CHART } from '../../lib/chartColours.js';
import { api, useLoad } from '../api.js';
import { EntityDot, ErrorNotice, Loading, Table } from '../components.jsx';
import { Behind } from '../components/Behind.jsx';
import OnToday from '../components/OnToday.jsx';
import ReportPart, { PartLayout, ReportFrame, WholeOnly, WholeReport } from '../components/ReportPart.jsx';
import ReportMenu from '../components/ReportMenu.jsx';
import { fullDate } from '../format.js';
import { useSession } from '../session.jsx';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`);
const plus = (n) => (n > 0 ? `+${gbp(n)}` : gbp(n));
const pc = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`);
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Where the return comes from, in a few words after the verdict. */
function reason({ income, growth }) {
  if (income <= 0) return 'all of it is assumed house price growth';
  return income < growth ? 'more of it is assumed growth than rent' : 'most of it comes from rent';
}

/** The two or three facts that explain it. */
function story(r) {
  const out = [];
  const empties = r.properties.filter((p) => p.empty && p.now);
  if (empties.length) {
    const share = r.totals.equity > 0 ? Math.round(empties.reduce((t, p) => t + p.equity, 0) / r.totals.equity * 100) : 0;
    out.push(`${list(empties.map((p) => p.name))} ${empties.length > 1 ? 'are' : 'is'} empty${share > 0 && share <= 100 ? ` and hold${empties.length > 1 ? '' : 's'} ${share}% of your equity` : ''}.`);
  }
  const fix = r.checks.find((c) => c.id.startsWith('fix-') && c.tone === 'danger');
  if (fix) out.push(`${fix.label}${/goes to/.test(fix.detail) ? `: ${fix.detail}` : ''}.`);
  if (r.allLet) out.push(`Let at the last rent, the portfolio would return ${pc(r.allLet.totalReturn)}.`);
  if (!out.length && r.properties.length > 1 && r.properties[0].now) out.push(`${r.properties[0].name} returns the least, at ${pc(r.properties[0].now.totalReturn)}.`);
  return out.join(' ');
}

const ABOUT = (r) => `Rent less every cost and interest for the next 12 months, plus ${r.growthPercent}% assumed house price growth, divided by your equity. Before tax. Change the rules in Settings › Finance › Performance.`;

function Overall({ r }) {
  const session = useSession();
  const t = r.totals;
  const top = Math.max(r.required * 2, (t.totalReturn || 0) * 1.15, 1);
  const low = Math.min(0, t.totalReturn || 0);
  const weak = r.properties.find((p) => p.now && p.verdict.tone !== 'success');
  if (!r.properties.length) return <Answer label="Total return on your money" title="Add a property to see how it is doing" actions={<Button variant="primary" href="#/portfolio">Go to Portfolio</Button>} />;
  if (t.totalReturn == null) return <Answer label="Total return on your money" title="Not known yet" body="It needs a value above what you owe, for at least one property." />;
  return (
    <Answer label="Total return on your money, at today’s pace" tone={r.verdict.tone} figure={pc(t.totalReturn)} unit="a year"
      info={ABOUT(r)}
      title={r.verdict.key === 'losing' ? 'Losing money: costs are more than the rent and the growth' : `${r.verdict.label}: ${reason(t)}`}
      body={story(r)}
      picture={<LinePicture min={low} max={top} goal={r.required} says={`${pc(t.totalReturn)} a year, against the ${pc(r.required)} you need`}
        marks={[{ at: t.totalReturn, label: 'Now', value: pc(t.totalReturn) }, { at: r.required, label: 'You need', value: pc(r.required), below: true }]} />}
      actions={weak && session.isOwner && <Button variant="primary" href={`#/property/${weak.property_id}/sell`}>Compare options for {weak.name}</Button>}
      figures={<ReturnFigures r={r} />} />
  );
}

const ReturnFigures = ({ r }) => {
  const t = r.totals;
  return <>
        <Stat label="Your equity" value={gbp(t.equity)} hint={`${gbp(t.value)} less ${gbp(t.debt)} owed`} />
        <Stat label="From rent" value={`${gbp(t.income)} a year`} tone={t.income < 0 ? 'danger' : 'neutral'} hint={r.allLet ? `${gbp(r.allLet.income)} with all let` : 'After costs and interest'} />
        <Stat label="From growth" value={`${gbp(t.growth)} a year`} hint={`Assumed ${r.growthPercent}%, not money in hand`} />
        <Stat label="Can you trust this?" value={r.trust} tone={r.trust === 'Yes' ? 'success' : 'warning'} hint={r.missing.length ? `${r.missing.length} thing${r.missing.length === 1 ? '' : 's'} missing, listed below` : 'Nothing is missing'} />
  </>;
};

/** How each figure for one property is worked out. */
function Workings({ p, r }) {
  const y = p.ifLet || p.now;
  const lines = [
    ['Gross yield', pc(y.grossYield), `${gbp(y.rent)} rent ÷ ${gbp(p.value)} value`],
    ['Net yield', pc(y.netYield), `${gbp(y.rent)} rent less ${gbp(y.costs)} running costs ÷ value`],
    ['Cash on cash', p.allCashOut ? 'All cash out' : pc(y.cashOnCash), p.cashIn == null ? 'Needs the purchase price' : `${gbp(y.cash)} after the mortgage ÷ ${gbp(p.cashIn)} of your cash still in`],
    ['Return on equity', pc(y.returnOnEquity), `${gbp(y.income)} after interest ÷ ${gbp(p.equity)} equity`],
    ['Total return', pc(y.totalReturn), `${gbp(y.income)} from rent and ${gbp(y.growth)} assumed growth ÷ equity`],
    ['ROI since you bought it', pc(p.roi), p.roi == null ? 'Needs the books and what it cost' : `${gbp(p.received)} received and ${gbp(p.gain)} gain ÷ ${gbp(p.cashIn)} of your cash`],
    [`IRR, next ${r.years} years`, pc(y.irr), 'A year, if you keep it that long and then sell'],
    [`NPV at ${pc(r.required)}`, y.npv == null ? '—' : plus(y.npv), y.npv == null ? 'Nothing would be left after a sale' : y.npv >= 0 ? 'Keeping it beats your required return by this much' : 'Keeping it falls short of your required return by this much'],
  ];
  return (
    <div className="sticky left-3 w-[calc(100vw-3.5rem)] whitespace-normal sm:static sm:w-auto">
      {p.ifLet && <p className="mb-1 text-xs text-muted">As it would be, let again at {gbp(p.lastRent)} a month.</p>}
      <div className="grid gap-x-8 sm:grid-cols-2">
        {lines.map(([name, value, how]) => (
          <div key={name} data-line="" className="flex items-center justify-between gap-3 border-t border-line py-1.5 text-sm leading-snug">
            <span>{name}<span className="block text-xs text-muted">{how}</span></span>
            <strong className="whitespace-nowrap tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function PropertyReturns({ r }) {
  const [open, setOpen] = useState(null);
  const cell = (p, key, show = pc) => (
    <td className={cx('whitespace-nowrap text-right tabular-nums', p.now[key] < 0 && 'text-rose-700')}>
      {show(p.now[key])}{p.ifLet && <span className="block text-xs text-muted">{show(p.ifLet[key])} if let</span>}
    </td>
  );
  const t = r.totals;
  return (
    <Card title="Is each property earning its keep?" info="Weakest first. Choose a property to see how its figures are worked out." padded={false} className="[&>header]:mb-0 [&>header]:px-3 [&>header]:py-2.5 sm:[&>header]:px-4">
      <DataTable label="Returns by property">
        <thead><tr>
          <th>Property</th><th className="text-right">Equity</th><th className="text-right">Net yield</th><th className="text-right">Cash on cash</th><th className="text-right">Return on equity</th>
          <th className="text-right">Total return</th><th className="text-right">{r.years}-year IRR</th><th>Verdict</th>
        </tr></thead>
        <tbody>
          {r.properties.map((p) => (
            <Fragment key={p.property_id}>
              <tr>
                <td className="whitespace-nowrap">
                  {p.now ? (
                    <button type="button" aria-expanded={open === p.property_id} onClick={() => setOpen(open === p.property_id ? null : p.property_id)} className="flex min-h-[40px] items-center gap-2 text-left">
                      <Caret open={open === p.property_id} />
                      <span><span className="font-medium">{p.name}</span><PropertyLine p={p} />
                        <span className="mt-1 flex items-center gap-1.5 sm:hidden"><Tag tone={p.verdict.tone}>{p.verdict.label}</Tag><span className="text-xs">{pc(p.now.totalReturn)} total return</span></span></span>
                    </button>
                  ) : <a className="font-medium hover:underline" href={`#/property/${p.property_id}/value`}>{p.name}<PropertyLine p={p} /></a>}
                </td>
                <td className="whitespace-nowrap text-right tabular-nums">{gbp(p.equity)}</td>
                {p.now ? <>
                  {cell(p, 'netYield')}
                  {p.allCashOut ? <td className="whitespace-nowrap text-right">All cash out<span className="block text-xs text-muted">{gbp(p.now.cash)} a year</span></td> : cell(p, 'cashOnCash')}
                  {cell(p, 'returnOnEquity')}{cell(p, 'totalReturn')}{cell(p, 'irr')}
                </> : <td colSpan={5} className="text-right text-muted">Needs a value</td>}
                <td><Tag tone={p.verdict.tone}>{p.verdict.label}</Tag></td>
              </tr>
              {open === p.property_id && <tr><td colSpan={8} className="bg-paper/40"><Workings {...{ p, r }} /></td></tr>}
            </Fragment>
          ))}
          {r.properties.length > 1 && (
            <tr className="bg-paper/40 font-semibold">
              <td>Together{r.overheads > 0 && <span className="block text-xs font-normal text-muted">After {gbp(r.overheads)} of company costs</span>}</td>
              <td className="text-right tabular-nums">{gbp(t.equity)}</td><td className="text-right tabular-nums">{pc(t.netYield)}</td><td className="text-right tabular-nums">{pc(t.cashOnCash)}</td>
              <td className="text-right tabular-nums">{pc(t.returnOnEquity)}</td><td className="text-right tabular-nums">{pc(t.totalReturn)}</td><td className="text-right">—</td>
              <td><Tag tone={r.verdict.tone}>{r.verdict.label}</Tag></td>
            </tr>
          )}
        </tbody>
      </DataTable>
    </Card>
  );
}

const PropertyLine = ({ p }) => (
  <span className="flex items-center gap-1.5 text-xs font-normal text-muted"><EntityDot entity={{ color: p.entityColor }} />{p.entity} · {p.empty ? `empty${p.emptySince ? ` since ${fullDate(p.emptySince)}` : ''}` : `let at ${gbp(p.monthRent)} a month`}</span>
);

/** A fact with its figure at the right, one under another. */
function Fact({ title, detail, value, tone, href }) {
  return (
    <div data-line={value == null ? undefined : ''} className="flex items-center justify-between gap-3 border-t border-line py-2 text-sm leading-snug first:border-t-0">
      <span className="min-w-0">{href ? <a className="font-medium hover:underline" href={`#${href}`}>{title}</a> : <span className="font-medium">{title}</span>}{detail && <span className="block text-xs text-muted">{detail}</span>}</span>
      {value != null && <span className="shrink-0 font-semibold tabular-nums">{tone ? <Tag tone={tone}>{value}</Tag> : value}</span>}
    </div>
  );
}

function Growing({ r }) {
  const known = r.properties.filter((p) => p.gain != null);
  const gain = known.reduce((t, p) => t + p.gain, 0);
  const [months, setMonths] = useState(false); // each month's figures, open over the page
  const close = useCallback(() => setMonths(false), []);
  return (
    <Card title="Is it growing?" subtitle={known.length ? `Worth ${gbp(Math.abs(gain))} ${gain < 0 ? 'less' : 'more'} than ${known.length === 1 ? 'it' : 'they'} cost` : undefined}
      actions={r.trend.length > 1 && <TextButton onClick={() => setMonths(true)}>Each month</TextButton>}>
      {known.map((p) => <Fact key={p.property_id} title={p.name} value={plus(p.gain)} detail={`Cost ${gbp(p.cost)}${p.acquiredOn ? ` since ${p.acquiredOn.slice(0, 4)}` : ''}, worth ${gbp(p.value)}${p.valueSource === 'estimate' ? ' by your estimate' : ''}`} />)}
      {r.trend.length > 1 ? (
        <div className="mt-2 h-44" role="img" aria-label={`Equity by month, from ${gbp(r.trend[0].equity)} in ${monthName(r.trend[0].month)} to ${gbp(r.trend.at(-1).equity)} in ${monthName(r.trend.at(-1).month)}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={r.trend.map((m) => ({ ...m, label: monthName(m.month) }))} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} className="cursor-pointer" onClick={() => setMonths(true)}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: CHART.axis }} axisLine={{ stroke: CHART.grid }} tickLine={false} />
              <YAxis domain={['auto', 'auto']} tickFormatter={gbp} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={72} />
              <Tooltip content={<ChartTooltip formatter={(v) => [gbp(v), 'Equity']} />} />
              <Line type="monotone" dataKey="equity" name="Equity" stroke={CHART.in} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : <Fact title="Month by month" detail="The figures are kept from now on. The line starts next month." />}
      {months && (
        <Behind title="Month by month" about="Kept at the end of each month. Rent is a year’s, after costs and interest, at that month’s pace." onClose={close}>
          <Table rows={[...r.trend].reverse()} rowKey={(m) => m.month} columns={[
            { key: 'month', label: 'Month', render: (m) => monthName(m.month) },
            ...[['value', 'Value'], ['debt', 'Borrowing'], ['equity', 'Equity'], ['income', 'From rent']].map(([key, label]) => ({ key, label, align: 'right', render: (m) => gbp(m[key]) })),
            { key: 'totalReturn', label: 'Total return', align: 'right', render: (m) => pc(m.totalReturn) },
          ]} />
        </Behind>
      )}
    </Card>
  );
}

/** What the deal said beside what the property does now, in the same measures and before tax. */
function AgainstDeal({ p }) {
  const f = p.forecast;
  const y = p.ifLet || p.now;
  const cash = (x, year) => (x.allCashOut ? 'All cash out' : pc(year.cashOnCash));
  // [measure, the deal's, now's, is now at least as good]
  const lines = [
    ['Rent a month', gbp(f.monthRent), gbp(p.monthRent ?? p.lastRent), (p.monthRent ?? p.lastRent) >= f.monthRent],
    ['Cost, with works and fees', gbp(f.cost), gbp(p.cost), p.cost <= f.cost],
    ['Value', gbp(f.value), gbp(p.value), p.value >= f.value],
    ['Your cash still in', gbp(f.cashIn), gbp(p.cashIn), p.cashIn <= f.cashIn],
    ['Net yield', pc(f.netYield), pc(y.netYield), y.netYield >= f.netYield],
    ['Cash after the mortgage, a year', gbp(f.cash), gbp(y.cash), y.cash >= f.cash],
    ['Cash on cash', cash(f, f), cash(p, y), p.allCashOut || (!f.allCashOut && y.cashOnCash >= f.cashOnCash)],
  ];
  return (
    <Card title="Against the deal" subtitle={f.on ? `Appraisal saved ${fullDate(f.on)}` : 'The deal as it stands now'} info="The deal’s side is after its refinance. Both are before tax." padded={false} className="[&>header]:mb-0 [&>header]:px-3 [&>header]:py-2.5 sm:[&>header]:px-4">
      <DataTable label="The deal against now">
        <thead><tr><th>Measure</th><th className="text-right">The deal said</th><th className="text-right">{p.ifLet ? 'If let again' : 'Now'}</th></tr></thead>
        <tbody>{lines.map(([name, said, now, good]) => (
          <tr key={name}>
            <td>{name}</td><td className="text-right tabular-nums text-muted">{said}</td>
            <td className={cx('text-right font-medium tabular-nums', now !== '—' && now !== said && (good ? 'text-emerald-700' : 'text-rose-700'))}>
              {now}{now !== '—' && now !== said && <span className="sr-only">{good ? ', better' : ', worse'}</span>}
            </td>
          </tr>
        ))}</tbody>
      </DataTable>
    </Card>
  );
}

/** Property › Money: one property's returns, with how each is worked out. */
export function PropertyPerformance({ p }) {
  const state = useLoad(() => api.get('/api/reports/performance', { entity_id: p.entity_id }), `performance-property-${p.entity_id}`);
  if (state.error) return <ErrorNotice error={state.error} onRetry={state.reload} />;
  if (!state.data) return <Loading />;
  const mine = state.data.properties.find((x) => x.property_id === p.id);
  if (!mine?.now) return <Card><p className="text-sm text-muted">{mine ? <>It needs a value first. <a className="text-ink hover:underline" href={`#/property/${p.id}/value`}>Add a valuation</a></> : 'Nothing to show for a property that is sold.'}</p></Card>;
  return (
    <div className="space-y-3 sm:space-y-4">
    <Card title={`${pc(mine.now.totalReturn)} a year on your equity`} info="Rent after costs and interest for the next 12 months, plus assumed growth, before tax. The rules are in Settings › Finance › Performance."
      actions={<><Tag tone={mine.verdict.tone}>{mine.verdict.label}</Tag><TextButton href="#/finance">Whole portfolio</TextButton></>}>
      <Workings p={mine} r={state.data} />
      {mine.missing.map((m) => <Fact key={m.text} title={m.text} href={m.href} />)}
    </Card>
    {mine.forecast && <AgainstDeal p={mine} />}
    </div>
  );
}

/** The same on Finance › Overview, under the year's profit, which is that page's answer. */
export function PortfolioReturns({ filter, wide, onWide }) {
  const session = useSession();
  const state = useLoad(() => api.get('/api/reports/performance', filter), `performance-${JSON.stringify(filter)}`);
  if (state.error) return <ErrorNotice error={state.error} onRetry={state.reload} />;
  if (!state.data) return <Loading />;
  const r = state.data;
  if (!r.properties.length || r.totals.totalReturn == null) return null;
  const weak = r.properties.find((p) => p.now && p.verdict.tone !== 'success');
  return (
    <WholeReport id="finance:performance">
      <OnToday id="finance:performance/overall" wide={wide} onWide={onWide}>
        <Card title="Return on your money" subtitle={story(r)} info={ABOUT(r)}
          actions={weak && session.isOwner && <Button href={`#/property/${weak.property_id}/sell`}>Compare options for {weak.name}</Button>}>
          <FigureRow label="Return on your money">
            <Stat label="Total return" value={`${pc(r.totals.totalReturn)} a year`} tone={r.verdict.tone} hint={`${r.verdict.label}. You need ${pc(r.required)}`} />
            <ReturnFigures r={r} />
          </FigureRow>
        </Card>
      </OnToday>
      <Parts r={r} />
    </WholeReport>
  );
}

export default function Performance({ filter }) {
  const state = useLoad(() => api.get('/api/reports/performance', filter), `performance-${JSON.stringify(filter)}`);
  if (state.error) return <ErrorNotice error={state.error} onRetry={state.reload} />;
  if (!state.data) return <Loading />;
  const r = state.data;
  if (!r.properties.length) return <ReportPart id="overall"><Overall r={r} /></ReportPart>;
  return (
    <ReportFrame menu={<ReportMenu card="finance:performance/overall" title="Performance" about={`Next 12 months from ${fullDate(r.on)}, before tax`} />}>
      <ReportPart id="overall"><Overall r={r} /></ReportPart>
      <Parts r={r} />
    </ReportFrame>
  );
}

function Parts({ r }) {
  return <>
      <WholeOnly>{r.leftOut.length > 0 && <Notice tone="warning">{list(r.leftOut)} {r.leftOut.length > 1 ? 'have' : 'has'} no value, so {r.leftOut.length > 1 ? 'they are' : 'it is'} not in these figures.</Notice>}</WholeOnly>
      <ReportPart id="properties"><PropertyReturns r={r} /></ReportPart>
      <PartLayout className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <ReportPart id="growing"><Growing r={r} /></ReportPart>
        <ReportPart id="safe"><Card title="Is it safe?" info="The limits are in Settings › Finance › Performance.">
          {r.checks.map((c) => <Fact key={c.id} title={c.label} detail={c.detail} value={c.value} tone={c.tone} href={c.href} />)}
        </Card></ReportPart>
      </PartLayout>
      {r.moves.length > 0 && (
        <ReportPart id="moves"><Card title="What would move it most?">
          {r.moves.map((m) => <Fact key={m.id} title={m.title} detail={m.detail} href={m.href} value={<span className="text-emerald-700">{m.upTo ? `Up to ${gbp(m.gain)}` : plus(m.gain)} a year</span>} />)}
        </Card></ReportPart>
      )}
      <WholeOnly>{r.missing.length > 0 && (
        <Card fold title="What is missing" subtitle={[...new Set(r.missing.map((m) => m.short))].join(', ')}>
          {r.missing.map((m) => <Fact key={m.property + m.text} title={m.property} detail={m.text} href={m.href} />)}
        </Card>
      )}</WholeOnly>
  </>;
}
