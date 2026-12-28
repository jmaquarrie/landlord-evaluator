// The Compare tab: which kind of house does most for the goal, how each home does, and live deals side by side.
import { useMemo, useState } from 'react';
import { Answer, Button, DataTable, Segmented, Stat, Tag, cx } from '../../components/ui.jsx';
import { CHART } from '../../lib/chartColours.js';
import { COLUMNS, LEVELS, METRIC, compare, derive, options, single } from '../../lib/finance/planner.js';
import { GOALS, about, bedWords, dealSpec, describe, difference, monthly, mostToPay, percent, pounds, setEveryHouse, setSpec } from '../../lib/strategyPlan.js';
import { PartHead } from './parts.jsx';

const same = (a, b) => ['area', 'beds0', 'beds', 'level'].every((k) => String(a?.[k]) === String(b?.[k]));
const brief = (n, key) => (Math.abs(n) < 50 ? 'Same' : key === 'income' ? `${n < 0 ? '−' : '+'}£${Math.abs(Math.round(n / 5) * 5).toLocaleString('en-GB')}` : `${n < 0 ? '−' : '+'}£${Math.round(Math.abs(n) / 1e3)}k`);

function BestHouse({ s, list, best, picked, setCell }) {
  const { A, R, key, change } = s; const d = derive(A, picked.spec); const next = list[1]; const little = Math.abs(picked.d) < 50;
  const all = () => { change(`Every house is now a ${bedWords(picked.spec)} in ${picked.spec.area}`, (p) => setEveryHouse(p, picked.spec)); setCell(null); };
  return (
    <Answer label={picked === best ? `Best kind of house for ${GOALS[A.goal].word}` : 'The one you picked'} title={describe(A, picked.spec)}
      body={<>{little ? 'This is what your plan already uses.' : `If every house looked like this, you would have ${difference(picked.d, key)} by ${A.until}.`}{picked === best && next && ` Next best is a ${describe(A, next.spec)}.`}{!picked.safe && <span className="mt-2 block"><Tag tone="danger">Too tight if rates rise or cash runs short</Tag></span>}</>}
      actions={<>{picked !== best && <Button onClick={() => setCell(null)}>Back to the best</Button>}{R.buys.length > 0 && <Button onClick={() => change(`House 1 is now a ${bedWords(picked.spec)} in ${picked.spec.area}`, (p) => setSpec(p, 0, picked.spec))}>Only house 1</Button>}<Button variant="primary" disabled={little} onClick={all}>Use for every house</Button></>}
      figures={<>
        <Stat label="Pay up to" value={about(d.price)} hint={`${pounds(d.refurb)} of works`} /><Stat label="Worth after works" value={about(d.after)} hint={`Rents for about ${pounds(d.rent)}`} />
        <Stat label="Cash needed" value={about(picked.need)} hint={`${about(Math.max(0, picked.home.left))} left in after refinancing`} /><Stat label="Profit a month" value={monthly(picked.home.profit)} hint={`${percent(picked.home.roe)} a year on your equity`} />
      </>} />
  );
}

function Grid({ s, list, best, picked, level, setLevel, setCell }) {
  const { A, key } = s; const cells = list.filter((o) => o.spec.level === level); const most = Math.max(1, ...cells.map((o) => Math.abs(o.d)));
  return (
    <section>
      <PartHead title="What to buy, and where"><Button onClick={() => s.open('areas')}>Change areas</Button><Segmented label="Level of works" value={level} onChange={setLevel} options={Object.entries(LEVELS).map(([value, l]) => ({ value, label: l.name }))} /></PartHead>
      <p className="mb-2 text-sm text-muted">Change to {GOALS[A.goal].word} by {A.until} if every house were this kind. Press one to see it.</p>
      <DataTable tight label="Kinds of house by area and bedrooms">
        <thead><tr><th>Area</th>{COLUMNS.map(([a, b]) => <th key={`${a}${b}`} className="text-center">{a === b ? `${a} bed` : `${a} made into ${b}`}</th>)}</tr></thead>
        <tbody>{Object.entries(A.areas).map(([code, a]) => (
          <tr key={code}>
            <th scope="row" className="text-left"><span className="font-semibold text-ink">{code}</span><span className="block text-xs font-normal text-muted">{a.name.replace(code, '').trim()}</span></th>
            {COLUMNS.map(([b0, b1]) => {
              const o = cells.find((q) => q.spec.area === code && q.spec.beds0 === b0 && q.spec.beds === b1);
              if (!o) return <td key={`${b0}${b1}`} className="text-center text-xs text-muted">None affordable</td>;
              const strength = Math.round((Math.abs(o.d) / most) * 38);
              return (
                <td key={`${b0}${b1}`} className="p-0.5">
                  <button type="button" aria-pressed={o === picked} aria-label={`${describe(A, o.spec)}: ${brief(o.d, key)}${o === best ? ', best' : o.safe ? '' : ', tight'}`} onClick={() => setCell(o.spec)} className={cx('flex h-11 w-full flex-col items-center justify-center rounded-md text-sm font-medium leading-tight tabular-nums hover:brightness-95', o === picked && 'ring-2 ring-inset ring-ink')} style={{ background: `color-mix(in srgb, ${o.d < 0 ? CHART.out : CHART.in} ${strength}%, ${CHART.surface})` }}>
                    <span>{brief(o.d, key)}</span>{o === best ? <span className="text-xs font-semibold">Best</span> : !o.safe && <span className="text-xs">Tight</span>}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}</tbody>
      </DataTable>
    </section>
  );
}

const verdictOf = (h, rate) => (h.profit < 0 ? ['Losing money', 'danger'] : h.stands && h.stands < rate + 0.01 ? ['Tight on rates', 'warning'] : h.roe >= 0.15 ? ['Strong', 'success'] : h.roe >= 0.08 ? ['Fair', 'neutral'] : ['Weak', 'warning']);
function Homes({ s }) {
  const { A, R, C, plan, key } = s; const [all, setAll] = useState(false);
  const list = R.homes.filter((h) => h.old || all || Number(h.id.slice(1)) < 3).sort((a, b) => b.roe - a.roe); const top = Math.max(0.01, ...list.map((h) => h.roe)); const hidden = R.homes.length - list.length;
  const worst = R.homes.filter((h) => h.old).sort((a, b) => a.roe - b.roe)[0];
  // What selling it would do, a few months in or when its fix ends.
  const sold = useMemo(() => {
    const h = worst && A.homes.find((x) => x.id === worst.id); if (!h || h.sell != null) return null;
    const c = compare({ ...A, homes: A.homes.map((x) => (x.id === h.id ? { ...x, sell: Math.max(3, x.fix ?? 3) } : x)) });
    return c.all[plan.route || c.best]?.end[METRIC[A.goal]] ?? null;
  }, [A, plan.route, worst?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!R.homes.length) return null;
  return (
    <section>
      <PartHead title="How each home performs" hint="In its first settled year, best return first" />
      {worst && <p className="mb-2 text-sm text-muted">{worst.name} earns the least on the money in it: {percent(worst.roe)} a year on {about(worst.equity)}.{sold != null && ` Selling it would leave you ${difference(sold - C.all[R.route].end[key], key)} by ${A.until}, after fees and tax on the gain.`}</p>}
      <DataTable label="Homes">
        <thead><tr><th>Home</th><th className="text-right">Worth</th><th className="text-right">Your equity</th><th className="text-right">Cash left in</th><th className="text-right">Profit a month</th><th>Return a year</th><th className="text-right">Breaks even at</th><th>Verdict</th></tr></thead>
        <tbody>{list.map((h) => {
          const [word, tone] = verdictOf(h, A.rate);
          return (
            <tr key={h.id}>
              <td><button type="button" className="text-left font-medium hover:underline" onClick={() => s.open(h.old ? 'home' : 'house', h.id)}><span>{h.name}</span><span className="block text-xs font-normal text-muted">{h.old ? 'You own this' : `${bedWords(h.spec)}${h.spec.area ? `, ${h.spec.area}` : ''}`}</span></button></td>
              <td className="text-right tabular-nums">{about(h.value)}</td><td className="text-right tabular-nums">{about(h.equity)}</td><td className="text-right tabular-nums">{h.left == null ? '' : about(Math.max(0, h.left))}</td><td className="text-right tabular-nums">{monthly(h.profit)}</td>
              <td><span className="flex items-center gap-2 tabular-nums"><i className="h-2.5 rounded-sm" style={{ width: Math.max(2, (Math.max(0, h.roe) / top) * 64), background: CHART.in }} />{percent(h.roe)}</span></td>
              <td className="text-right tabular-nums">{h.stands ? `${percent(h.stands)} rate` : 'No loan'}</td><td><Tag tone={tone}>{word}</Tag></td>
            </tr>
          );
        })}</tbody>
      </DataTable>
      {(hidden > 0 || all) && <Button className="mt-2" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${hidden} more`}</Button>}
      <p className="mt-2 text-xs text-muted">Return counts a year of profit and price growth against your equity. Press a home to change it.</p>
    </section>
  );
}

function Deals({ s }) {
  const { A, R, plan, records, setStep } = s; const deals = records.deals;
  const rows = useMemo(() => (deals || []).map((d) => {
    const spec = dealSpec(A, d); const h = spec && single(A, spec); if (!h) return { d };
    const most = mostToPay(A, spec);
    return { d, spec, h, most, over: d.price - most, back: (h.profit * 12 + h.value * A.growth) / Math.max(1000, h.left) };
  }).sort((a, b) => (b.back ?? -9) - (a.back ?? -9)), [A, deals]);
  if (!deals) return null;
  return (
    <section>
      <PartHead title="Your live deals, side by side" />
      <p className="mb-2 text-sm text-muted">At asking price, using each deal’s own works, value and rent where it has them, and its area where it doesn’t. Best return on the cash you leave in comes first.</p>
      {!rows.length ? <p className="text-sm">No live deals. Add one in Deals and it shows here.</p> : (
        <DataTable label="Live deals">
          <thead><tr><th>Deal</th><th className="text-right">Asking</th><th className="text-right">Most to pay</th><th /><th className="text-right">Cash left in</th><th className="text-right">Profit a month</th><th className="text-right">Return on that cash</th><th><span className="sr-only">Use it</span></th></tr></thead>
          <tbody>{rows.map(({ d, spec, h, most, over, back }) => (
            <tr key={d.id}>
              <td><a href={`#/deal/${d.id}`} className="font-medium hover:underline">{d.name}</a><span className="block text-xs text-muted">{[d.beds && `${d.beds} bed`, d.area, d.stage].filter(Boolean).join(' · ')}</span></td>
              {!h ? <td colSpan={7} className="text-sm text-muted">{d.price ? `Not enough to go on. Add its value after works and rent${d.area ? `, or add ${d.area} to your areas` : ''}.` : 'No asking price yet.'}</td> : <>
                <td className="text-right tabular-nums">{pounds(d.price)}</td><td className="text-right tabular-nums">{pounds(most)}</td><td><Tag tone={over <= 0 ? 'success' : over < 10000 ? 'warning' : 'danger'}>{over <= 0 ? 'Within' : `${about(over)} over`}</Tag></td>
                <td className="text-right tabular-nums">{about(Math.max(0, h.left))}</td><td className="text-right tabular-nums">{monthly(h.profit)}</td><td className="text-right tabular-nums">{h.left < 1000 ? 'All cash back' : percent(back)}</td>
                <td className="text-right">{plan.steps[0]?.deal === d.id ? <Tag>House 1</Tag> : <Button disabled={!R.buys.length} onClick={() => { const { month, locked } = plan.steps[0] || {}; setStep(0, { ...spec, month, locked }, `${d.name} is now house 1`, true); }}>Use as house 1</Button>}</td>
              </>}
            </tr>
          ))}</tbody>
        </DataTable>
      )}
    </section>
  );
}

export default function CompareView({ s }) {
  const { A, R } = s; const [cell, setCell] = useState(null); const [level, setLevel] = useState('std');
  const route = R.route === 'save' ? 'save' : 'buy';
  const list = useMemo(() => options(A, route), [A, route]); const best = list[0]; const picked = list.find((o) => same(o.spec, cell)) || best;
  const byLevel = (l) => { setLevel(l); setCell(list.find((o) => o.spec.level === l)?.spec || null); };
  return <>
    {best ? <BestHouse s={s} list={list} best={best} picked={picked} setCell={(c) => { setCell(c); if (!c) setLevel(best.spec.level); }} /> : <Answer label="Best kind of house" title="Nothing can be bought yet" body={`There isn’t enough above the ${about(A.reserve)} you keep back in this time. Add more each month, or look further ahead.`} actions={<Button onClick={() => s.open('set')}>Change assumptions</Button>} />}
    <Grid s={s} list={list} best={best} picked={picked} level={level} setLevel={byLevel} setCell={setCell} /><Homes s={s} /><Deals s={s} />
  </>;
}
