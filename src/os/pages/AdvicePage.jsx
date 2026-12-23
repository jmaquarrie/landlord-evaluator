// What to do with a property: the answer, the options and what would change it (property, under
// Money), and the short answer in the Properties list. Server: server/src/domain/advice.js.
import { useState } from 'react';
import { Button, Card, Chip, Input, Metric, Notice, Row, Tag, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';
import { SellOrHold } from './PlanningPage.jsx';

const g = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`);
const signed = (n) => (Math.round(n) > 0 ? `+${g(n)}` : g(n));
const TONES = { keep: 'success', rent: 'accent', refinance: 'accent', sell: 'warning', company: 'accent' };
const link = 'text-brand underline';

/** Property > What to do. */
export function WhatToDo({ p }) {
  const [years, setYears] = useState(null);
  const [rate, setRate] = useState('');
  const [tried, setTried] = useState(null);
  const r = useLoad(() => api.get(`/api/properties/${p.id}/advice`, { ...(years && { years }), ...(tried && { newRate: tried }) }), `${p.id}-${years}-${tried}`);
  if (r.loading && !r.data) return <Loading />;
  if (r.error && !r.data) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const x = r.data;
  if (x.sold) return <Notice>This property is sold.</Notice>;
  if (!x.pick) {
    return (
      <Card title="What to do" actions={<Button variant="primary" onClick={() => navigate(x.action.href.slice(1))}>{x.action.label}</Button>}>
        <p className="text-sm text-ink">To compare the options, add:</p>
        <ul className="mt-1 list-disc pl-5 text-sm text-ink">{x.missing.map((m) => <li key={m}>{m}</li>)}</ul>
      </Card>
    );
  }
  const f = x.figures;
  const c = f.costs;
  return (
    <div className="space-y-3 sm:space-y-4">
      <ErrorNotice error={r.error} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Compare over</span>
        {[5, 10, 15, 20].map((y) => <Chip active={x.years === y} key={y} onClick={() => setYears(y)}>{y} years</Chip>)}
      </div>

      <Card title="What to do" info="Worked out by fixed rules from your own figures, after tax. A guide, not tax or financial advice."
        actions={x.action && <Button variant="primary" onClick={() => navigate(x.action.href.slice(1))}>{x.action.label}</Button>}>
        <div className="font-display text-2xl font-bold text-ink">{x.label}</div>
        <p className="mt-1 text-sm text-ink">{x.why}</p>
        {x.also.map((a) => <p key={a.key} className="mt-2 text-sm text-ink"><span className="font-semibold">Also {a.label.toLowerCase()}.</span> {a.why} <a className={link} href={a.action.href}>{a.action.label}</a></p>)}
        {x.close && <p className="mt-2 text-sm text-muted">{x.close}</p>}
        {x.fixEnds && x.pick !== 'refinance' && !x.also.some((a) => a.key === 'refinance') && <p className="mt-2 text-sm text-ink">Your fixed rate ends on {dayMonth(x.fixEnds)}, so ask for new mortgage rates either way.</p>}
      </Card>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Card title="Your options" info={`Better or worse than keeping it as it is, after ${x.years} years. Selling is compared with the property run as well as it could be.`}>
          {x.options.map((o) => (
            <div key={o.key} className="border-t border-line py-2 first:border-t-0 first:pt-0">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="flex items-center gap-1.5 font-semibold text-ink">{o.label}{o.picked && <Tag tone={TONES[o.key]}>Best</Tag>}</span>
                <span className={cx('font-semibold tabular-nums', o.gain > 0 ? 'text-emerald-700' : 'text-ink')}>{o.figure !== undefined ? g(o.figure) : o.gain !== undefined ? signed(o.gain) : '—'}</span>
              </div>
              <p className="text-xs text-muted">{o.note} {o.link && <a className={link} href={o.link}>Open</a>}</p>
            </div>
          ))}
          {f.newRate != null && (
            <form className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm" onSubmit={(e) => { e.preventDefault(); setTried(rate || null); }}>
              <label className="text-muted" htmlFor="try-rate">Try a mortgage rate (%)</label>
              <Input id="try-rate" className="w-20" inputMode="decimal" placeholder={String(f.newRate)} value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
              <Button size="sm" type="submit">Try it</Button>
            </form>
          )}
        </Card>

        <div className="space-y-3 sm:space-y-4">
          <Card title="What would change the answer">
            {x.changes.length ? <ul className="list-disc space-y-1 pl-5 text-sm text-ink">{x.changes.map((t) => <li key={t.text}>{t.text}</li>)}</ul>
              : <p className="text-sm text-muted">Nothing within a sensible range. This is a clear one.</p>}
          </Card>
          {x.checks.length > 0 && (
            <Card title="Check first">
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink">{x.checks.map((t) => <li key={t.text}>{t.text} {t.href && <a className={link} href={t.href}>Open</a>}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>

      <Card title="The figures" info={c.basis === 'books' ? `Costs from ${c.source} since ${dayMonth(c.from)}${c.scaled ? `: ${c.months} months, scaled up to a year` : ''}. Money you spend on improvements is left out.` : 'Costs are estimated from Settings › Rules until the books cover enough months.'}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Value" value={g(f.value)} hint={f.valuedOn ? dayMonth(f.valuedOn) : null} />
          <Metric label="Your equity" value={g(f.equity)} hint={`${g(f.debt)} owed`} />
          <Metric label="Left each year" value={g(f.net)} hint="after tax" />
          <Metric label="Return on equity" value={f.returnPercent == null ? '—' : `${String(f.returnPercent).replace('-', '−')}%`} hint="before any growth" />
        </div>
        <div className="mt-3">
          <Row label="Rent a year" value={g(f.rent * 12)} />
          {c.basis === 'books' ? c.categories.map((k) => <Row key={k.category} label={k.category} hint={k.estimated ? 'estimated' : null} value={g(-k.amount)} />)
            : <Row label="Running costs" hint="estimated" value={g(-c.total)} />}
          <Row label="Mortgage interest" value={g(-f.interest)} />
          <Row label="Tax" value={g(-f.tax)} />
          <Row strong label="Left each year" value={g(f.net)} />
        </div>
      </Card>

      <SellOrHold p={p} years={years} />
    </div>
  );
}

/** The answer for one property, in the Properties list. */
export function AdviceTag({ advice: x, loading }) {
  if (!x) return <span className="text-muted">{loading ? '…' : '—'}</span>;
  return (
    <a href={`#/property/${x.property_id}/sell`} title={x.why || `Add ${x.missing.join(', ')}`} onClick={(e) => e.stopPropagation()} className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 hover:underline">
      <Tag tone={TONES[x.pick] || 'neutral'}>{x.label || 'Needs figures'}</Tag>
      {x.gain > 0 && <span className="text-xs tabular-nums text-muted">{signed(x.gain)} over {x.years} years</span>}
    </a>
  );
}
