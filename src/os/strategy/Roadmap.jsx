// The roadmap: net worth, cash and every step on one time axis, so a line up the page is always one date.
import { useEffect, useRef, useState } from 'react';
import { Button, Glyph, Segmented, cx } from '../../components/ui.jsx';
import { CHART } from '../../lib/chartColours.js';
import { ROUTES } from '../../lib/finance/planner.js';
import { about, monthly, pounds, when } from '../../lib/strategyPlan.js';
import { PartHead } from './parts.jsx';

const LEFT = 150; const RIGHT = 112;
const METRICS = { net: 'Net worth', income: 'Income a month', ready: 'Cash and funds' };
const LANE = { empty: 'bg-rose-50 text-rose-700', works: 'bg-amber-100 text-amber-800', let: 'bg-emerald-100 text-emerald-800' };

const tidyStep = (span) => { const p = 10 ** Math.floor(Math.log10(span || 1)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => span / s <= 4) || p; };
const axisWords = (v, metric) => (metric === 'income' ? pounds(v) : Math.abs(v) >= 1e6 ? `£${+(v / 1e6).toFixed(2)}m` : v === 0 ? '£0' : `${v < 0 ? '−' : ''}£${Math.round(Math.abs(v) / 1e3)}k`);

function RouteLines({ C, R, B, metric, n, width, x }) {
  const H = 240; const top = 14; const bottom = 6;
  const sets = Object.values(C.all);
  const of = (r) => r.out.slice(0, n + 1).map((o) => o[metric]);
  const all = [...sets.flatMap(of), ...of(B.best), ...of(B.worst)];
  const least = Math.min(...all); const hi = Math.max(...all, 1); const step = tidyStep(hi - Math.min(0, least));
  const lo = metric === 'net' && least > 0 ? Math.floor((least * 0.9) / step) * step : Math.min(0, least);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);
  const path = (values) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) if (y(v) > 10) ticks.push(v);
  const names = sets.map((s) => ({ route: s.route, y: y(s.out[n][metric]) + 4 })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < names.length; i++) names[i].y = Math.max(names[i].y, names[i - 1].y + 15);
  for (let i = names.length - 1, floor = H - 2; i >= 0; i--, floor -= 15) names[i].y = Math.min(names[i].y, floor);
  const worst = of(B.worst);
  const area = `${path(of(B.best))}${worst.map((v, i) => `L${x(n - i).toFixed(1)} ${y(worst[n - i]).toFixed(1)}`).join('')}Z`;
  return (
    <svg width={width} height={H} role="img" aria-label={`${METRICS[metric]}. ${sets.map((s) => `${ROUTES[s.route].name}: ${metric === 'income' ? monthly(s.out[n].income) : about(s.out[n][metric])}`).join('. ')}`} className="block text-xs">
      {ticks.map((v) => <g key={v}><line x1={LEFT} x2={width - RIGHT} y1={y(v)} y2={y(v)} stroke={CHART.grid} /><text x={LEFT - 8} y={y(v) + 4} textAnchor="end" fill={CHART.axis}>{axisWords(v, metric)}</text></g>)}
      <path d={area} fill={CHART.in} opacity=".12" />
      {sets.filter((s) => s.route !== R.route).map((s) => <path key={s.route} d={path(of(s))} fill="none" stroke={CHART.axis} strokeOpacity=".55" strokeWidth="1.5" />)}
      <path d={path(of(R))} fill="none" stroke={CHART.in} strokeWidth="2.5" strokeLinejoin="round" />
      {names.map((l) => <text key={l.route} x={width - RIGHT + 8} y={l.y} fill={l.route === R.route ? CHART.ink : CHART.axis} fontWeight={l.route === R.route ? 600 : 400}>{ROUTES[l.route].short}</text>)}
    </svg>
  );
}

function CashLine({ R, A, n, width, x }) {
  const H = 96; const cash = R.out.slice(0, n + 1).map((o) => o.cash);
  const hi = Math.max(...cash, A.reserve * 1.4, 1); const lo = Math.min(0, ...cash);
  const y = (v) => 12 + (1 - (v - lo) / (hi - lo)) * (H - 16);
  const d = cash.map((v, i) => (i ? `H${x(i).toFixed(1)}V${y(v).toFixed(1)}` : `M${x(0)} ${y(v).toFixed(1)}`)).join('');
  return (
    <svg width={width} height={H} role="img" aria-label={`Cash in the bank. Lowest after the first three months: ${about(Math.min(...cash.slice(3)))}`} className="block text-xs">
      <path d={`${d}V${y(lo)}H${x(0)}Z`} fill={CHART.in} opacity=".12" />
      <path d={d} fill="none" stroke={CHART.in} strokeWidth="1.75" />
      {cash.map((v, i) => (v < A.reserve - 1 && i > 2 ? <rect key={i} x={x(i) - 1} y={y(A.reserve)} width={Math.max(3, x(1) - x(0) + 1)} height={y(v) - y(A.reserve)} fill={CHART.badText} opacity=".45" /> : null))}
      <line x1={LEFT} x2={width - RIGHT} y1={y(A.reserve)} y2={y(A.reserve)} stroke={CHART.out} strokeDasharray="4 4" />
      <text x={LEFT - 8} y={y(hi) + 4} textAnchor="end" fill={CHART.axis}>{axisWords(hi, 'ready')}</text>
      <text x={width - RIGHT + 8} y={y(A.reserve) + 4} fill={CHART.axis}>Keep back</text>
    </svg>
  );
}

function Bar({ kind, from, to, n, x, children, after }) {
  if (from >= n || to <= 0) return null;
  const a = Math.max(0, from); const w = Math.max(3, x(Math.min(to, n)) - x(a) - 2); const skip = after != null && after >= a ? x(after) - x(a) + 18 : 0;
  return <div className={cx('absolute top-1.5 h-[22px] overflow-hidden whitespace-nowrap rounded-md px-1.5 text-xs leading-[22px]', LANE[kind])} style={{ left: x(a), width: w, ...(skip && { paddingLeft: skip }) }} title={children}>{w - skip > (children.length > 8 ? 130 : 44) ? children : ''}</div>;
}
const MARK = 'absolute z-[3] grid h-[26px] w-[26px] -translate-x-1/2 place-items-center';
/** A refinance or a sale: press it to change it. */
const Mark = ({ m, n, x, icon, label, on, onClick }) => (m > n ? null : <button type="button" aria-label={label} title={label} onClick={onClick} className={cx(MARK, 'top-1 rounded-full border border-ink bg-surface hover:bg-paper', on && 'ring-2 ring-brand')} style={{ left: x(m) }}><Glyph name={icon} /></button>);

/** Buying a house: drag it, or use the arrow keys, to move it. Press it to change the house. */
function BuyMark({ b, start, n, x, width, low, on, onOpen, onMove }) {
  const [to, setTo] = useState(null);
  const press = useRef(null);
  const at = (e) => { const p = press.current; return Math.max(low, Math.min(n, Math.round(b.m + ((e.clientX - p.x) / (width - LEFT - RIGHT)) * n))); };
  return (
    <button type="button" aria-label={`Buy house ${b.i + 1}, ${when(start, b.m)}. Arrow keys move it a month`} title="Drag to move, press to change"
      className={cx(MARK, 'top-1 cursor-grab touch-none rounded-lg bg-solid text-white hover:brightness-125', on && 'ring-2 ring-brand', to != null && 'cursor-grabbing')} style={{ left: x(to ?? b.m) }}
      onPointerDown={(e) => { if (e.button) return; press.current = { x: e.clientX, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { const p = press.current; if (!p) return; if (Math.abs(e.clientX - p.x) > 4) p.moved = true; if (p.moved) setTo(at(e)); }}
      onPointerUp={(e) => { const p = press.current; if (!p) return; const m = at(e); press.current = null; setTo(null); if (!p.moved) return; e.currentTarget.dataset.dragged = '1'; if (m !== b.m) onMove(m); }}
      onPointerCancel={() => { press.current = null; setTo(null); }}
      onClick={(e) => { if (e.currentTarget.dataset.dragged) { delete e.currentTarget.dataset.dragged; return; } onOpen(); }}
      onKeyDown={(e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); onMove(Math.max(low, b.m + (e.key === 'ArrowRight' ? 1 : -1))); }}>
      <Glyph name={b.locked ? 'shield' : 'home'} />
      {to != null && <span className="absolute bottom-[calc(100%+4px)] whitespace-nowrap rounded-md bg-solid px-2 py-0.5 text-xs">{when(start, to)}</span>}
    </button>
  );
}

function Lanes({ s, n, x, width, all }) {
  const { A, R, sel } = s; const { start } = A;
  const buys = R.buys.filter((b) => b.m <= n);
  const lane = 'relative h-[34px] border-b border-line last:border-b-0';
  const name = 'absolute left-3 top-1.5 max-w-[8rem] truncate text-left text-sm';
  return (
    <div>
      {A.homes.map((h) => {
        const refi = R.events.find((e) => e.type === 'refi' && e.row === h.id); const sale = R.events.find((e) => e.type === 'sell' && e.row === h.id); const end = sale ? sale.m : n; const mark = sale || refi;
        const open = () => s.open('home', h.id);
        return (
          <div key={h.id} className={lane}>
            <button type="button" className={cx(name, 'font-medium hover:underline', sel === h.id && 'underline')} onClick={open}><span>{h.name}</span></button>
            {h.letFrom > 0 && <Bar kind="empty" from={0} to={Math.min(h.letFrom, end)} n={n} x={x}>Empty</Bar>}
            <Bar kind="let" from={h.letFrom} to={end} n={n} x={x} after={refi?.m}>{h.rent ? `Let, ${pounds(h.rent)} a month` : 'No rent on record'}</Bar>
            {refi && <Mark m={refi.m} n={n} x={x} icon="money" label={`${refi.title}, ${when(start, refi.m)}`} on={sel === h.id && !sale} onClick={open} />}
            {sale && <Mark m={sale.m} n={n} x={x} icon="tag" label={`${sale.title}, ${when(start, sale.m)}`} on={sel === h.id && mark === sale} onClick={open} />}
          </div>
        );
      })}
      {(all ? buys : buys.slice(0, 5)).map((b, i) => {
        const refi = R.events.find((e) => e.type === 'refi' && e.row === b.id); const far = b.i > 2;
        return (
          <div key={b.id} className={lane}>
            <span className={cx(name, far ? 'text-muted' : 'font-medium')}>House {b.i + 1}</span>
            <Bar kind="works" from={b.m} to={b.m + b.months} n={n} x={x} after={b.m}>Works</Bar>
            <Bar kind="let" from={b.m + b.months} to={n} n={n} x={x} after={refi?.m}>{`Let, about ${monthly(b.rent)} a month`}</Bar>
            {refi && <Mark m={refi.m} n={n} x={x} icon="money" label={`${refi.title}, ${when(start, refi.m)}`} onClick={() => s.open('house', b.id)} />}
            <BuyMark b={b} start={start} n={n} x={x} width={width} low={i ? buys[i - 1].m + 1 : 1} on={sel === b.id} onOpen={() => s.open('house', b.id)} onMove={(m) => s.setStep(b.i, { month: m }, `House ${b.i + 1} moved to ${when(start, m)}`)} />
          </div>
        );
      })}
    </div>
  );
}

export default function Roadmap({ s }) {
  const { A, C, R, B, metric, setMetric, zoom, setZoom, at, setAt } = s; const { start } = A;
  const box = useRef(null);
  const [width, setWidth] = useState(1000);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.max(600, Math.floor(e.contentRect.width))));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const n = Math.min(zoom === 'all' ? Infinity : Number(zoom), R.end.m);
  const x = (m) => LEFT + (m / n) * (width - LEFT - RIGHT);
  const here = Math.min(at ?? n, n);
  const years = []; const first = (12 - Number(start.slice(5, 7)) + 1) % 12; const every = n > 130 ? 24 : 12;
  for (let m = first; m <= n; m += every) years.push(m);
  const seen = R.buys.filter((b) => b.m <= n).length;
  const slide = (e) => {
    if (e.button || e.target.closest('button')) return;
    const area = box.current.getBoundingClientRect(); if (e.clientX - area.left < LEFT - 12) return;
    const go = (q) => setAt(Math.max(0, Math.min(n, Math.round(((q.clientX - area.left - LEFT) / (width - LEFT - RIGHT)) * n))));
    const stop = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
    go(e); window.addEventListener('pointermove', go); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
  };
  return (
    <section>
      <PartHead title="Your roadmap">
        <Segmented label="Show" value={metric} onChange={setMetric} options={[{ value: 'net', label: 'Net worth' }, { value: 'income', label: 'Income' }, { value: 'ready', label: 'Cash' }]} />
        <Segmented label="How far ahead" value={zoom} onChange={(z) => { setZoom(z); setAt(null); }} options={[{ value: '24', label: '2 years' }, { value: '60', label: '5 years' }, { value: 'all', label: 'All' }]} />
      </PartHead>
      <div className="panel overflow-hidden">
        <div ref={box} className="relative select-none pb-1 pt-3" onPointerDown={slide}>
          <p className="px-3 text-sm text-muted"><span className="font-medium text-ink">{METRICS[metric]}</span>{metric === 'net' && ', what you own less what you owe'}</p>
          <RouteLines C={C} R={R} B={B} metric={metric} n={n} width={width} x={x} />
          <p className="px-3 pt-2 text-sm font-medium">Cash in the bank</p>
          <CashLine R={R} A={A} n={n} width={width} x={x} />
          <div className="relative my-1 h-8 cursor-ew-resize touch-none border-y border-line bg-paper">
            {years.map((m) => <span key={m} className="absolute top-1.5 -translate-x-1/2 text-xs text-muted" style={{ left: x(m) }}>{Number(when(start, m).slice(-4))}</span>)}
            <input type="range" min="0" max={n} value={here} onChange={(e) => setAt(Number(e.target.value))} aria-label="Date to look at" aria-valuetext={when(start, here)} className="peer absolute top-0 h-8 cursor-ew-resize opacity-0" style={{ left: LEFT - 8, width: width - LEFT - RIGHT + 16 }} />
            <span className="pointer-events-none absolute top-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-solid px-2 py-0.5 text-xs font-medium text-white peer-focus-visible:ring-2 peer-focus-visible:ring-brand" style={{ left: x(here) }}>{when(start, here)}</span>
          </div>
          <Lanes s={s} n={n} x={x} width={width} all={all} />
          <div className="pointer-events-none absolute inset-y-0 z-[2] border-l border-ink/50" style={{ left: x(here) }} />
        </div>
        {seen > 5 && <div className="border-t border-line p-2"><Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${seen - 5} more`}</Button></div>}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><i className="h-3 w-3.5 rounded-sm" style={{ background: CHART.in, opacity: 0.2 }} />Best to worst case</span>
        <span className="inline-flex items-center gap-1.5"><Glyph name="home" />Buy: drag to move</span><span className="inline-flex items-center gap-1.5"><Glyph name="money" />Refinance</span>
        {R.buys.length > 3 && <span>From house 4 on this shows a direction, not dates to plan around.</span>}
      </div>
    </section>
  );
}
