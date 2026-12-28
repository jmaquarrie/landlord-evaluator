// The Plan tab: what to do next, the routes side by side, the roadmap, the cash, and what the plan rests on.
import { useState } from 'react';
import { Answer, Button, DataTable, Heading, Stat, Tag } from '../../components/ui.jsx';
import { CHART, SERIES } from '../../lib/chartColours.js';
import { ROUTES } from '../../lib/finance/planner.js';
import { GOALS, about, monthly, percent, when } from '../../lib/strategyPlan.js';
import { api } from '../api.js';
import { showToast } from '../toast.js';
import { BarLine, PartHead } from './parts.jsx';
import Roadmap from './Roadmap.jsx';

function NextStep({ s }) {
  const { A, R, B, at, move, started, setStarted, canStart } = s; const m = Math.min(at ?? R.end.m, R.end.m); const now = R.out[m]; const first = R.out[0];
  const [busy, setBusy] = useState(false);
  const project = started[move.title];
  const start = async () => {
    setBusy(true);
    try {
      const home = A.homes.find((h) => h.id === move.home);
      const made = await api.post('/api/projects', { name: move.title.slice(0, 120), entity_id: home?.ownerId || A.buyer, ...(home && { property_id: home.id }) });
      for (const name of move.tasks) await api.post('/api/tasks', { project_id: made.id, name });
      setStarted({ ...started, [move.title]: made.id });
      showToast('Project made, with its tasks', { tone: 'success', duration: 8000, action: { label: 'Open', onClick: () => { window.location.hash = `#/project/${made.id}`; } } });
    } catch (e) { showToast(`That didn’t work: ${e.message}`, { tone: 'danger', duration: 8000 }); } finally { setBusy(false); }
  };
  return (
    <Answer label="Do this next" title={move.title} body={<><p>{move.body}</p>{move.cost && <p className="mt-1 text-muted">{move.cost}</p>}</>}
      actions={<><Button onClick={() => s.ask('Why this route?')}>Why this?</Button>{canStart && move.tasks.length > 0 && (project ? <Button href={`#/project/${project}`}>Open the project</Button> : <Button variant="primary" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start this step'}</Button>)}</>}
      figures={<>
        <Stat label={`Net worth, ${when(A.start, m)}`} value={about(now.net)} hint={`${about(B.worst.out[m].net)} to ${about(B.best.out[m].net)}. Now ${about(first.net)}`} />
        <Stat label="Income a month" value={monthly(now.income)} hint={`After mortgages, ${A.taxOn ? 'after' : 'before'} tax`} />
        <Stat label="Cash and funds" value={about(now.ready)} hint={now.funds > 500 ? `${about(now.funds)} of it in funds` : `Keeping ${about(A.reserve)} back`} />
        <Stat label="Borrowed" value={about(now.debt)} hint={now.value ? `${percent(now.debt / now.value, 0)} of value, ${now.homes} ${now.homes === 1 ? 'home' : 'homes'}` : 'No homes'} />
      </>} />
  );
}

const riskOf = (r) => (r.ltv > 0.62 ? ['Higher', 'danger'] : r.buys.length ? ['Medium', 'warning'] : ['Low', 'success']);
function Routes({ s }) {
  const { A, C, R, key } = s; const top = Object.values(C.all).map((x) => x.end[key]).sort((a, b) => b - a); const close = top.length > 1 && top[0] - top[1] < Math.abs(top[0]) * 0.02;
  const strong = (g) => (A.goal === g ? 'font-semibold' : '');
  return (
    <section>
      <PartHead title={`${Object.keys(C.all).length === 4 ? 'Four' : 'Three'} ways to get there`} hint={`By the end of ${A.until}`} />
      <DataTable label="Routes">
        <thead><tr><th>Route</th><th className="text-right">Net worth</th><th className="text-right">Income a month</th><th className="text-right">Cash and funds</th><th className="text-right">Borrowed</th><th className="text-right">Homes</th><th>Risk</th></tr></thead>
        <tbody>{Object.values(C.all).map((r) => {
          const on = r.route === R.route; const [word, tone] = riskOf(r);
          return (
            <tr key={r.route} className={on ? 'bg-paper' : undefined}>
              <td><label className="flex cursor-pointer items-center gap-2 font-medium"><input type="radio" name="route" checked={on} onChange={() => s.setRoute(r.route)} className="accent-ink" />{ROUTES[r.route].name}{r.route === C.best && <Tag tone="success">{close ? 'Just ahead' : 'Best'}</Tag>}</label></td>
              <td className={`text-right tabular-nums ${strong('net')}`}>{about(r.end.net)}</td><td className={`text-right tabular-nums ${strong('income')}`}>{monthly(r.end.income)}</td><td className={`text-right tabular-nums ${strong('cash')}`}>{about(r.end.ready)}</td>
              <td className="text-right tabular-nums">{about(r.end.debt)}</td><td className="text-right tabular-nums">{r.end.homes}</td><td><Tag tone={tone}>{word}</Tag></td>
            </tr>
          );
        })}</tbody>
      </DataTable>
    </section>
  );
}

/** How the money to hand just after the next refinance (or now) is best split. */
function split({ A, R }) {
  const refi = R.events.find((e) => e.id?.startsWith('refi-') && e.m <= 24 && e.amount > 500); const m = refi ? refi.m : 0;
  const have = Math.max(0, R.out[m].cash); const keep = Math.min(A.reserve, have); let left = have - keep; const [b, b2] = R.buys.filter((x) => x.m >= m);
  const parts = [{ label: 'Keep back', value: keep, note: 'Untouched, in easy-access savings', colour: CHART.axis }];
  const put = (label, value, note, i) => { if (value > 0) parts.push({ label, value, note, colour: SERIES[i] }); left -= value; };
  if (R.route === 'pay') put('Pay off your dearest loan', left, 'Up to 10% a year, which most lenders allow without a charge', 0);
  else if (R.route === 'fund') put('Invest in funds', left, 'Then whatever is left over each month', 2);
  else {
    if (b) put(b.need <= left ? `House 1, ${when(A.start, b.m)}`.replace('House 1', `House ${b.i + 1}`) : `Save for house ${b.i + 1}, ${when(A.start, b.m)}`, Math.min(left, b.need), `You need ${about(b.need)} above what you keep back`, 0);
    if (b2 && left > 500) put(`Towards house ${b2.i + 1}, ${when(A.start, b2.m)}`, Math.min(left, b2.need), 'In savings until you need it', 1);
    if (left > 500) put('Free to invest in funds', left, b ? 'More than the next houses need' : 'Nothing to buy in this plan', 2);
  }
  return { m, have, parts };
}
function Cash({ s }) {
  const { m, have, parts } = split(s); if (have < 1) return null;
  return (
    <section>
      <PartHead title={`What to do with your ${about(have)}`} hint={m ? `What you would have in ${when(s.A.start, m)}` : 'The cash you have now'} />
      <div className="panel p-3 sm:p-4">
        <div className="mb-3 flex h-9 gap-0.5" aria-hidden="true">{parts.map((p) => <div key={p.label} className="min-w-1.5 rounded-md" style={{ flex: p.value / have, background: p.colour }} />)}</div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">{parts.map((p) => <div key={p.label} className="flex gap-2 text-sm"><i className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.colour }} /><div><div>{p.label}</div><div className="text-base font-semibold tabular-nums">{about(p.value)}</div><div className="text-xs text-muted">{p.note}</div></div></div>)}</div>
      </div>
    </section>
  );
}

function Rests({ s }) {
  const { A, R, why, key } = s; const p = R.parts; const gain = Math.max(1, R.end.net - p.start); const risen = p.growth / gain;
  const list = [['Today', p.start, true], ['Money you add', p.saved], ['House prices rising', p.growth], ['Value added by works', p.uplift], ['Rent and returns', p.profit], ['Buying, works, fees', p.costs], [`End of ${A.until}`, R.end.net, true]].filter((x) => Math.abs(x[1]) > 1);
  let run = 0; const bars = list.map(([label, v, whole]) => { const from = whole ? 0 : Math.min(run, run + v); const to = whole ? v : Math.max(run, run + v); run = whole ? v : run + v; return { label, v, whole, from, to }; });
  const lo = Math.min(0, ...bars.map((b) => b.from)); const top = Math.max(...bars.map((b) => b.to), 1) - lo; const worst = Math.max(1, ...why.map((r) => Math.abs(r.d)));
  return (
    <section className="grid grid-cols-2 gap-8">
      <div><Heading as="h2" size="title">Where the growth comes from</Heading><p className="mb-2 text-sm text-muted">{risen > 0.4 ? 'A lot of this relies on house prices rising.' : `House prices rising make up ${percent(risen, 0)} of the gain.`}</p>
        {bars.map((b) => <BarLine key={b.label} label={b.label} value={`${!b.whole && b.v > 0 ? '+' : ''}${about(b.v)}`} from={(b.from - lo) / top} to={(b.to - lo) / top} colour={b.whole ? CHART.ink : b.v < 0 ? CHART.out : CHART.in} />)}
      </div>
      <div><Heading as="h2" size="title">What could break it</Heading><p className="mb-2 text-sm text-muted">Change to {GOALS[A.goal].word} by {A.until}, worst first.</p>
        {why.length ? why.map((r) => <BarLine key={r.name} label={r.name} value={key === 'income' ? monthly(r.d) : about(r.d)} to={Math.abs(r.d) / worst} colour={CHART.out} />) : <p className="text-sm">None of the things tested makes much difference.</p>}
      </div>
    </section>
  );
}

export default function PlanView({ s }) {
  return <><NextStep s={s} /><Routes s={s} /><Roadmap s={s} /><Cash s={s} /><Rests s={s} /></>;
}
