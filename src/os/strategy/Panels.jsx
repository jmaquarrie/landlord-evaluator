// The planner's side panel: ask, assumptions, areas, scenarios, a home you own, and a house to buy.
import { useMemo, useState } from 'react';
import { Advanced, Button, IconButton, Input, Notice, Picker, Tag, TextButton, Toggle, cx } from '../../components/ui.jsx';
import { LEVELS, RISK, monthIndex, options } from '../../lib/finance/planner.js';
import { GOALS, LABELS, MOST_AREAS, about, areaCode, addArea, bedWords, describe, difference, longWhen, monthly, percent, pounds, removeArea, setSpec, targetYears, when, worthChecking } from '../../lib/strategyPlan.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { showToast } from '../toast.js';
import { Amount, Line, PanelAmount, PanelFrame, PanelGroup, PanelPick, readAmount } from './parts.jsx';

const same = (a, b) => ['area', 'beds0', 'beds', 'level'].every((k) => String(a?.[k]) === String(b?.[k]));

// ----- Ask -----
export function AskPanel({ s, onClose }) {
  const [text, setText] = useState('');
  const { chat, pending, asking, records, plan } = s;
  const checks = worthChecking(records, plan);
  const starts = ['I’m getting £20,000 in June', 'What should I buy, and where?', ...(records.homes[0] ? [`What if I sell ${records.homes[0].name}?`] : []), 'What if rates rise 2 points?', 'I can save £800 a month', 'Why this route?'];
  const send = (e) => { e.preventDefault(); const q = text.trim(); if (!q || asking) return; setText(''); s.ask(q); };
  return (
    <PanelFrame title="Ask" onClose={onClose} footer={(
      <form onSubmit={send} className="flex gap-2"><Input className="min-w-0 flex-1" aria-label="Ask, or say what changed" placeholder="Say what changed, or ask" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} autoComplete="off" /><IconButton boxed type="submit" icon="up" label="Send" disabled={asking} /></form>
    )}>
      {chat.length === 0 && checks.length > 0 && (
        <PanelGroup title="Check these first">
          <ul className="space-y-1.5 text-sm">{checks.map((c) => <li key={c.text} className="flex items-start justify-between gap-2"><span>{c.text}</span><TextButton className="shrink-0" onClick={() => (c.home ? s.open('home', c.home) : s.open(c.panel))}>Change</TextButton></li>)}</ul>
        </PanelGroup>
      )}
      {chat.length === 0 && <PanelGroup title="Try saying"><div className="flex flex-col items-start gap-1.5">{starts.map((t) => <Button key={t} onClick={() => s.ask(t)}>{t}</Button>)}</div>{!s.ai && <p className="mt-3 text-xs text-muted">No AI is set up, so I only follow sentences like these. Choose an agent for Strategy planner in Settings › AI.</p>}</PanelGroup>}
      <div className="space-y-3" aria-live="polite">
        {chat.map((c, i) => (c.from === 'me'
          ? <p key={i} className="ml-8 rounded-lg bg-paper px-3 py-2 text-sm">{c.text}</p>
          : <div key={i} className="text-sm"><p>{c.text}</p>{c.done && <p className="mt-1 text-xs text-muted">{c.done}</p>}</div>))}
        {asking && <p className="text-sm text-muted">Working it through…</p>}
      </div>
      {pending && (
        <div className="panel p-3 sm:p-4">
          <ul className="text-sm text-muted">{pending.done.map((d) => <li key={d}>{d}</li>)}</ul>
          <p className="mb-3 mt-1 text-base font-semibold">{pending.effect}</p>
          <div className="flex gap-2"><Button variant="primary" onClick={s.accept}>Change my plan</Button><Button onClick={s.leave}>Leave it</Button></div>
        </div>
      )}
    </PanelFrame>
  );
}

// ----- Assumptions -----
export function SettingsPanel({ s, onClose }) {
  const { A, plan, records, setOwn, resetOwn } = s;
  const row = (key, from, kind = 'money', value = A[key]) => <PanelAmount key={key} label={LABELS[key]} from={from} mine={plan.own[key] != null} onReset={() => resetOwn(key)} kind={kind} value={value} onCommit={(v) => setOwn(key, v)} />;
  const { cash } = records;
  return (
    <PanelFrame title="Assumptions" onClose={onClose}>
      <PanelGroup title="Money">
        {row('cash', cash.known.length ? `Bank balances of ${cash.known.map((c) => c.name).join(' and ')}` : 'No balance on record')}
        {cash.missing.length > 0 && plan.own.cash == null && <p className="py-1.5 text-xs text-muted">No balance on record for {cash.missing.join(' or ')}.</p>}
        {row('monthly', 'Nothing yet')}{row('reserve', 'Your homes’ reserves in Settings')}
      </PanelGroup>
      <PanelGroup title="Who and how">
        {records.owners.length > 0 && <PanelPick label={LABELS.buyer} from="First company on record" mine={plan.own.buyer != null} onReset={() => resetOwn('buyer')} value={A.buyer} onPick={(v) => setOwn('buyer', v)} options={records.owners.map((o) => [o.id, o.name])} />}
        {row('gap', `Usual when ${RISK[A.risk].label}`, 'number', A.gap || RISK[A.risk].gap)}{row('maxBuys', 'No limit', 'number')}
      </PanelGroup>
      <PanelGroup title={`A typical house: 2 bed${A.typicalArea ? ` in ${A.typicalArea}` : ''}`}>
        {row('price', 'Worth after works, less twice the works')}{row('refurb', 'Assumed')}{row('after', 'Just above the area average')}{row('rent', A.rentFrom ? `What ${A.rentFrom} earns` : 'Just under the area average')}{row('legal', 'From Buy box')}{row('extraRoom', 'Assumed')}
        <p className="pt-2 text-xs text-muted">Every other area and size is scaled from these.</p>
      </PanelGroup>
      <PanelGroup title="The wider world">
        {row('rate', 'From Buy box', 'percent')}{row('growth', 'Your Sell or hold rule', 'percent')}{row('rentGrowth', 'Your Sell or hold rule', 'percent')}{row('funds', 'From Buy box', 'percent')}{row('savings', 'Assumed', 'percent')}{row('costs', 'From Buy box', 'percent')}{row('overheads', 'The last year’s books')}{row('shock', 'To test the plan', 'percent')}
      </PanelGroup>
      <PanelGroup title="Tax">
        <Toggle checked={A.taxOn} onChange={(v) => setOwn('taxOn', v)} label="Take tax off" hint="A guide: it ignores losses carried forward and taking money out of a company" />
        {A.taxOn && <div className="mt-2">{row('taxCompany', 'Small profits rate', 'percent')}{row('taxPersonal', 'Basic rate on property from April 2027', 'percent')}</div>}
      </PanelGroup>
    </PanelFrame>
  );
}

// ----- Areas -----
export function AreasPanel({ s, onClose }) {
  const { A, records, change } = s; const known = records.knownAreas; const codes = Object.keys(A.areas);
  const [text, setText] = useState(''); const [blank, setBlank] = useState(null); const [form, setForm] = useState({ name: '', price: '', rent: '' });
  const put = (code, area) => { change(`${area.name} added to your areas`, (p) => addArea(p, records, code, area), { quiet: true }); setText(''); setBlank(null); setForm({ name: '', price: '', rent: '' }); };
  const tryCode = (raw) => {
    const code = areaCode(raw);
    if (!code) return showToast('Type the first half of a postcode, such as PR1 or FY7', { tone: 'warning' });
    if (A.areas[code]) return showToast(`${code} is already in your areas`);
    if (codes.length >= MOST_AREAS) return showToast(`${MOST_AREAS} areas is the most this can compare. Remove one first`, { tone: 'warning' });
    return known[code] ? put(code, known[code]) : setBlank(code);
  };
  const addBlank = (e) => {
    e.preventDefault(); const price = readAmount(form.price); const rent = readAmount(form.rent);
    if (!(price > 0 && rent > 0)) return showToast('Add a sale price and a rent, so it can be compared', { tone: 'warning' });
    return put(blank, { name: `${blank} ${form.name.trim()}`.trim(), price: Math.round(price), rent: Math.round(rent) });
  };
  const remove = (code) => {
    const { name } = A.areas[code]; let moved;
    change(`${name} removed`, (p) => { moved = removeArea(p, records, code); }, { quiet: true, after: () => (moved?.moved ? `Houses planned there are now in ${A.areas[moved.to].name}` : '') });
  };
  const from = (code, key) => (known[code]?.[key] === A.areas[code][key] ? (key === 'rent' && known[code].council ? 'Council average' : 'Area average') : 'Yours');
  const more = Object.keys(known).filter((k) => !A.areas[k]);
  return (
    <PanelFrame title="Areas you would buy in" onClose={onClose}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); tryCode(text); }}><Input className="min-w-0 flex-1" aria-label="Postcode area to add" placeholder="Postcode, such as PR1" value={text} onChange={(e) => setText(e.target.value)} maxLength={9} autoComplete="off" autoCapitalize="characters" /><Button type="submit">Add</Button></form>
      {blank && (
        <form onSubmit={addBlank} className="panel p-3 sm:p-4">
          <p className="font-semibold">{blank}</p><p className="mb-2 text-sm text-muted">There are no figures for this one yet. Type what you know and it joins the comparison.</p>
          <div className="space-y-2">
            <Input className="w-full" aria-label="Place name" placeholder="Place name" value={form.name} maxLength={40} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input className="w-full" aria-label="What a typical terrace sells for" placeholder="Typical terrace sells for, £" inputMode="numeric" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            <Input className="w-full" aria-label="Average rent a month" placeholder="Average rent a month, £" inputMode="numeric" value={form.rent} onChange={(e) => setForm({ ...form, rent: e.target.value })} />
            <div className="flex gap-2"><Button type="submit">Add {blank}</Button><Button onClick={() => setBlank(null)}>Cancel</Button></div>
          </div>
        </form>
      )}
      {more.length > 0 && <PanelGroup title="With figures ready"><div className="flex flex-wrap gap-1.5">{more.map((k) => <Button key={k} title={known[k].name} aria-label={`Add ${known[k].name}`} onClick={() => tryCode(k)}>{k}</Button>)}</div></PanelGroup>}
      {Object.entries(A.areas).map(([code, a]) => (
        <section key={code} aria-label={a.name}>
          <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{a.name}</span><IconButton icon="bin" label={`Remove ${a.name}`} disabled={codes.length < 2} onClick={() => remove(code)} /></div>
          {[['price', 'Typical terrace sells for'], ['rent', 'Average rent a month']].map(([k, label]) => <PanelAmount key={k} label={label} from={from(code, k)} value={a[k]} onCommit={(v) => (v > 0 ? change(`${a.name} updated`, (p) => addArea(p, records, code, { ...a, [k]: Math.round(v) })) : null)} />)}
        </section>
      ))}
      <p className="text-xs text-muted">Sale prices are the middle terrace sold over three years to autumn 2026 (HM Land Registry). Rents are autumn 2026 averages. Your changes are saved with the scenario.</p>
    </PanelFrame>
  );
}

// ----- Scenarios -----
export function PlansPanel({ s, onClose }) {
  const { plans, scenario, dirty, outcomeOf } = s; const [name, setName] = useState('');
  const save = async (e) => { e.preventDefault(); if (name.trim() && await s.saveAs(name.trim())) setName(''); };
  const load = async (p) => { if (dirty && !(await confirmDialog({ title: `Open ${p.name}?`, message: `Your changes to ${scenario?.name || 'the plan on screen'} haven’t been saved as a scenario.`, confirmLabel: 'Open' }))) return; s.load(p); };
  const bin = async (p) => { if (await confirmDialog({ title: `Delete ${p.name}?`, message: 'It is removed from your account. What is on screen stays.', confirmLabel: 'Delete', danger: true })) s.removePlan(p); };
  return (
    <PanelFrame title="Scenarios" onClose={onClose}>
      {scenario && dirty && <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={s.savePlan}>Save changes</Button><Button onClick={() => s.load(scenario)}>Undo changes</Button></div>}
      <form className="flex gap-2" onSubmit={save}><Input className="min-w-0 flex-1" aria-label="Name for a new scenario" placeholder="Name this scenario" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" /><Button type="submit" disabled={!name.trim()}>Save as new</Button></form>
      {plans.length === 0 && <p className="text-sm text-muted">Nothing saved yet. Save this one, try something bolder, then switch between them here.</p>}
      <ul className="space-y-2">{plans.map((p) => {
        const open = scenario?.id === p.id;
        return (
          <li key={p.id} className={cx('panel p-3 sm:p-4', open && 'border-ink')}>
            <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate text-sm font-semibold">{p.name}</span>{open && <Tag>{dirty ? 'Open, with changes' : 'Open'}</Tag>}</div>
            <p className="mb-2 text-xs text-muted">{outcomeOf(p)}</p>
            <div className="flex gap-2">{!open && <Button onClick={() => load(p)}>Open</Button>}<Button onClick={() => bin(p)}>Delete</Button></div>
          </li>
        );
      })}</ul>
      <Button onClick={s.fresh}>Start again from my records</Button>
      <p className="text-xs text-muted">Saved to your account. Whatever is on screen comes back next time you open Strategy.</p>
    </PanelFrame>
  );
}

// ----- How one home does -----
export const HomeFigures = ({ h }) => (
  <dl className="grid grid-cols-3 gap-2 text-sm">{[['Profit a month', monthly(h.profit)], ['Return a year', percent(h.roe)], h.left == null ? ['Your equity', about(h.equity)] : ['Cash left in', about(Math.max(0, h.left))]].map(([l, v]) => <div key={l}><dt className="text-xs text-muted">{l}</dt><dd className="text-base font-semibold tabular-nums">{v}</dd></div>)}</dl>
);
const Months = ({ label, value, low, high, onMove, note }) => (
  <div className="flex items-center gap-2 rounded-lg bg-paper p-2"><IconButton boxed icon="minus" label={`${label}: a month earlier`} disabled={value.m <= low} onClick={() => onMove(value.m - 1)} /><div className="flex-1 text-center"><div className="text-base font-semibold">{value.words}</div><div className="text-xs text-muted">{note}</div></div><IconButton boxed icon="add" label={`${label}: a month later`} disabled={value.m >= high} onClick={() => onMove(value.m + 1)} /></div>
);

// ----- A home you own -----
export function HomePanel({ s, id, onClose }) {
  const { A, R, plan, records, setHome, resetHome } = s; const { start } = A;
  const h = A.homes.find((x) => x.id === id); const was = records.homes.find((x) => x.id === id); const own = plan.homes[id] || {};
  if (!h || !was) return <PanelFrame title="Home" onClose={onClose}><p className="text-sm">This home is no longer on record.</p></PanelFrame>;
  const shown = R.homes.find((x) => x.id === id); const refi = R.events.find((e) => e.type === 'refi' && e.row === id); const sale = R.events.find((e) => e.type === 'sell' && e.row === id); const last = R.end.m;
  const row = (key, label, from, value = h[key], kind = 'money') => <PanelAmount label={label} from={from} kind={kind} mine={own[key] != null} onReset={() => resetHome(id, key)} value={value} onCommit={(v) => setHome(id, key, v)} />;
  const list = (first, span) => Array.from({ length: Math.min(span, last) + 1 }, (_, m) => m).filter((m) => m >= first).map((m) => [String(m), when(start, m)]);
  const buyer = records.owners.find((o) => o.id === A.buyer);
  return (
    <PanelFrame title={h.name} onClose={onClose}>
      {shown && <HomeFigures h={shown} />}
      <PanelGroup title="The home">
        {row('value', 'Value', was.value ? `${was.valueSource === 'purchase price' ? 'Price paid' : 'Your valuation'}${was.valuedOn ? `, ${when(was.valuedOn.slice(0, 7), 0)}` : ''}` : 'None on record')}
        {row('rent', 'Rent a month', was.rent ? (was.empty ? 'Its last rent' : 'From the tenancy') : 'None on record')}
        <PanelPick label="Let from" from={was.empty ? 'Empty now, so assumed' : 'Let now'} mine={own.letFrom != null} onReset={() => resetHome(id, 'letFrom')} value={String(h.letFrom)} onPick={(v) => setHome(id, 'letFrom', Number(v))} options={[['0', 'Now'], ...list(1, 24)]} />
      </PanelGroup>
      <PanelGroup title="The loan">
        {row('loan', 'Owed', was.loan ? was.lender || 'From Borrowing' : 'None on record')}
        {h.loan > 0 && row('rate', 'Rate', was.rate == null ? 'None on record' : 'From Borrowing', h.rate ?? A.rate, 'percent')}
        {was.fixedUntil && <Line label="Fixed until" value={when(start, monthIndex(start, was.fixedUntil))} />}
        <PanelPick label={R.route === 'buy' ? 'Refinance' : 'Get a new rate'} from={h.fix != null ? 'When the fix ends' : 'Not planned'} mine={own.refi != null} onReset={() => resetHome(id, 'refi')} value={String(h.refi ?? -1)} onPick={(v) => setHome(id, 'refi', Number(v))} options={[['-1', 'Not planned'], ...list(0, 120)]} />
        {refi && refi.most != null && R.route === 'buy' && row('newLoan', 'New loan', `Up to ${pounds(Math.max(refi.most, refi.was))} on this rent`, refi.loan)}
      </PanelGroup>
      {refi && refi.was != null && (
        <section>
          {R.route === 'buy' && <><Line label="New loan" value={pounds(refi.loan)} /><Line label="Pays off the old one" value={pounds(-refi.was)} /></>}<Line label="Fees" value={pounds(-refi.fee)} />{R.route === 'buy' && <Line total label="Cash to you" value={pounds(refi.amount)} />}
          {R.route === 'buy' && own.newLoan == null && refi.loan < refi.most && <p className="text-xs text-muted">A lender may go to {pounds(refi.most)}. This is the amount that does most for your goal: any more would leave too little rent to back the next house if rates rose {percent(RISK[A.risk].stress, 0)}.</p>}
          {R.route === 'buy' && refi.amount > 500 && buyer && buyer.id !== h.ownerId && <p className="mt-2 text-xs text-muted">This money belongs to {h.owner}. Putting it into {buyer.name} is a loan between them, so check the paperwork with your accountant.</p>}
        </section>
      )}
      <PanelGroup title="Selling">
        <PanelPick label="Sell" from="Not planned" mine={own.sell != null} onReset={() => resetHome(id, 'sell')} value={String(h.sell ?? '')} onPick={(v) => setHome(id, 'sell', v === '' ? null : Number(v))} options={[['', 'Not planned'], ...list(1, 240)]} />
        {sale && <><Line label="Tax on the gain" value={sale.taxKnown ? pounds(-sale.tax) : 'No price on record'} /><Line total label="Cash to you" value={pounds(sale.amount)} />{!h.company && sale.taxKnown && <p className="mt-1 text-xs text-muted">Tax is at {percent(A.gainsPersonal, 0)} on the gain since you bought it{sale.exempt > 0 ? `, after ${pounds(sale.exempt)} that is exempt because it was your home` : '. If you ever lived there, add the dates under Value on the property'}.</p>}</>}
      </PanelGroup>
      <Button href={`#/property/${id}`}>Open the property</Button>
    </PanelFrame>
  );
}

// ----- A house to buy -----
const NUMBERS = { price: 'Price', refurb: 'Cost of works', after: 'Worth after works', rent: 'Rent a month', ltv: 'Mortgage, share of price', rate: 'Mortgage rate', costs: 'Rent lost to running costs', months: 'Months of works', legal: 'Legal and survey fees' };
export function HousePanel({ s, id, onClose }) {
  const { A, R, plan, records, key, change, setStep } = s; const b = R.buys.find((x) => x.id === id);
  const list = useMemo(() => (b ? options(A, R.route, b.i) : []), [A, R.route, b?.i]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return <PanelFrame title="House" onClose={onClose}><p className="text-sm">This house is no longer in the plan. Pick another route, or a later end date, to bring it back.</p></PanelFrame>;
  const { spec } = b; const step = plan.steps[b.i] || {}; const h = R.homes.find((x) => x.id === id); const best = list[0]; const isBest = best && same(best.spec, spec) && step.price == null;
  const deal = (records.deals || []).find((d) => d.id === step.deal); const area = A.areas[spec.area];
  const pickSpec = (k, v) => {
    const next = { ...spec, [k]: k.startsWith('beds') ? Number(v) : v }; if (next.beds < next.beds0 || (k === 'beds0' && spec.beds === spec.beds0)) next.beds = next.beds0;
    change(`House ${b.i + 1} updated`, (p) => setSpec(p, b.i, next));
  };
  const pick = (k, label, opts, v) => <PanelPick label={label} value={String(v)} onPick={(x) => (x === '+' ? s.open('areas') : pickSpec(k, x))} options={opts} />;
  const row = (k, v, kind) => <PanelAmount key={k} label={NUMBERS[k]} from={deal && step[k] == null ? 'Suggested' : step[k] != null && deal ? 'From the deal, or yours' : 'Suggested'} mine={step[k] != null && !deal} kind={kind} value={kind ? v : step[k] != null ? Math.round(v) : k === 'rent' ? Math.round(v / 5) * 5 : Math.round(v / 100) * 100} onCommit={(n) => setStep(b.i, { [k]: n }, `House ${b.i + 1} updated`)} onReset={() => setStep(b.i, { [k]: undefined }, `House ${b.i + 1} updated`)} />;
  const beds = [1, 2, 3, 4].map((n) => [String(n), `${n} ${n === 1 ? 'bedroom' : 'bedrooms'}`]);
  const everyFrom = () => change(`Every house from house ${b.i + 1} on is now a ${bedWords(spec)}`, (p) => {
    for (const x of R.buys.slice(0, b.i)) p.steps[x.i] = { area: x.spec.area, beds0: x.spec.beds0, beds: x.spec.beds, level: x.spec.level, ...p.steps[x.i] };
    for (const i of Object.keys(p.steps)) if (Number(i) > b.i) delete p.steps[i];
    p.house = { area: spec.area, beds0: spec.beds0, beds: spec.beds, level: spec.level };
  });
  return (
    <PanelFrame title={deal ? `House ${b.i + 1}: ${deal.name}` : `House ${b.i + 1}`} onClose={onClose}>
      <Months label="Buy" value={{ m: b.m, words: longWhen(A.start, b.m) }} low={b.i ? R.buys[b.i - 1].m + 1 : 1} high={R.end.m - 6} note={b.locked ? 'Locked. The rest plans around it' : b.pinned ? 'You chose this date' : 'Earliest safe date at your pace'} onMove={(m) => setStep(b.i, { month: m }, `House ${b.i + 1} moved to ${when(A.start, m)}`)} />
      {b.shortBy > 1 && <Notice tone="danger">Uses {about(b.shortBy)} of the cash you keep back.</Notice>}
      {h && <HomeFigures h={h} />}
      {best && !isBest && best.safe && best.d > Math.abs(R.end[key]) * 0.002
        ? <div className="panel p-3 sm:p-4"><p className="text-xs text-muted">A better fit for your goal</p><p className="text-base font-semibold">{describe(A, best.spec)}</p><p className="mb-3 text-sm">{difference(best.d, key)} by {A.until}. Needs {about(best.need)} in cash.</p><div className="flex gap-2"><Button onClick={() => change(`House ${b.i + 1} is now a ${bedWords(best.spec)} in ${best.spec.area}`, (p) => setSpec(p, b.i, best.spec))}>Use this</Button><Button onClick={() => s.setTab('compare')}>Compare all</Button></div></div>
        : <p className="text-xs text-muted">{isBest ? `The best fit for your goal of the ${list.length} kinds of house tried.` : `None of the ${list.length} kinds of house tried does clearly better.`}</p>}
      <PanelGroup title="The house">
        {pick('area', 'Location', [...Object.entries(A.areas).map(([k, a]) => [k, a.name]), ...(area ? [] : [[spec.area || '', spec.area || 'Not known']]), ['+', 'Change areas…']], spec.area)}
        {pick('beds0', 'Size when you buy', beds, spec.beds0)}{pick('beds', 'Size after works', beds.filter(([n]) => Number(n) >= spec.beds0), spec.beds)}{pick('level', 'Works', Object.entries(LEVELS).map(([k, l]) => [k, l.name]), spec.level)}
        {area?.note && <p className="pt-2 text-xs text-muted">{area.note}</p>}
      </PanelGroup>
      <PanelGroup title="The numbers">
        {row('price', b.price)}{row('refurb', b.refurb)}{row('after', b.after)}{row('rent', b.rent)}
        <div className="mt-2"><Advanced name="strategy-house" label="Mortgage and running costs">{row('ltv', b.ltv, 'percent')}{row('rate', b.rate, 'percent')}{row('costs', b.costs, 'percent')}{row('months', b.months, 'number')}{row('legal', b.legal)}</Advanced></div>
      </PanelGroup>
      <PanelGroup title="Cash you need"><Line label="Deposit" value={pounds(b.price - b.loan)} /><Line label="Stamp duty" value={pounds(b.duty)} /><Line label="Legal and survey" value={pounds(b.legal)} /><Line label="Works" value={pounds(b.refurb)} /><Line total label="Total" value={pounds(b.need)} /></PanelGroup>
      <PanelGroup>
        <div className="space-y-2">
          <Toggle checked={b.locked} onChange={(on) => setStep(b.i, on ? { locked: true, month: b.m } : { locked: undefined }, `House ${b.i + 1} ${on ? 'locked' : 'unlocked'}`)} label="Lock this step" />
          <Toggle checked={A.maxBuys === b.i + 1} onChange={(on) => change(on ? `Stopping after house ${b.i + 1}` : 'Buying carries on', (p) => { if (on) p.own.maxBuys = b.i + 1; else delete p.own.maxBuys; })} label="Stop buying after this house" />
          <div className="flex flex-wrap gap-2 pt-1">{!deal && <Button onClick={everyFrom}>Use this kind from now on</Button>}{plan.steps[b.i] && <Button onClick={() => change(`House ${b.i + 1} is back to the plan’s choice`, (p) => { delete p.steps[b.i]; })}>Let the plan choose</Button>}{deal && <Button href={`#/deal/${deal.id}`}>Open the deal</Button>}</div>
        </div>
      </PanelGroup>
    </PanelFrame>
  );
}

/** The plan as one sentence, each part of it a box to change. */
export function Sentence({ s }) {
  const { A, plan, setOwn, change } = s; const years = [...new Set([...targetYears(A.start), A.until])].sort();
  const pick = (key, opts, label) => <Picker size="title" className={key === 'until' ? 'ml-1' : 'mx-1'} aria-label={label} value={A[key]} onChange={(e) => setOwn(key, e.target.value)}>{opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Picker>;
  const box = (key, label) => <Amount fit size="title" className="mx-1" value={A[key]} label={label} onCommit={(v) => setOwn(key, v)} />;
  return (
    <div className="flex flex-wrap items-center gap-y-2 text-base text-muted">
      I have {box('cash', 'Cash I have')} and add {box('monthly', 'Added each month')} a month. Get me the most {pick('goal', Object.entries(GOALS).map(([k, g]) => [k, g.word]), 'Goal')} by the end of {pick('until', years.map((y) => [y, String(y)]), 'Target year')}, always keep {box('reserve', 'Cash to keep back')} back and be {pick('risk', Object.entries(RISK).map(([k, r]) => [k, r.label]), 'How cautious')}
      {plan.extras.map((x, i) => <span key={i} className="ml-2 inline-flex items-center rounded-lg bg-paper pl-2.5 text-sm text-ink">{x.amount < 0 ? 'Less ' : 'Plus '}{pounds(Math.abs(x.amount))} in {when(A.start, x.month)}<IconButton label={`Remove ${pounds(Math.abs(x.amount))} in ${when(A.start, x.month)}`} onClick={() => change('Extra money removed', (p) => { p.extras.splice(i, 1); })} /></span>)}
    </div>
  );
}
