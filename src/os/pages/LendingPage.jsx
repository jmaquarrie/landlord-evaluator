// Lender pack figures (printable, #/lender-pack/print?entity=...; the checklist is LenderPackPage.jsx) and Finance > Capital planner.
// Server: server/src/domain/lending.js.
import { useState } from 'react';
import { Button, Card, NumberInput, Tag, cx, Stat, BackLink, Input, FigureRow } from '../../components/ui.jsx';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { EntityDot, ErrorNotice, Loading, RequireServer, Table, TableHeader } from '../components.jsx';
import { kindLabel, todayIso } from '../format.js';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);
const ukDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const pct = (n) => (n == null ? '—' : `${n}%`);

/** Stand-alone printable page: one section per entity. */
export default function LenderPackPage() {
  return (
    <RequireServer title="Lender pack">
      <LenderPack />
    </RequireServer>
  );
}

function LenderPack() {
  const q = hashQuery();
  const [at, setAt] = useState(q.at || todayIso());
  const params = { at, ...(q.entity ? { entity_id: q.entity } : {}) };
  const r = useLoad(() => api.get('/api/reports/lender-pack', params), JSON.stringify(params));
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const pack = r.data;
  const many = pack.entities.length > 1;
  return (
    <div className="min-h-screen bg-paper py-6 print:bg-surface print:py-0">
      <div className="mx-auto mb-4 flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 no-print">
        <BackLink href={`#/lender-pack${q.entity ? `?entity=${encodeURIComponent(q.entity)}` : ''}`}>Lender pack</BackLink>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted">As at
            <Input type="date"  value={at} onChange={(e) => e.target.value && setAt(e.target.value)} />
          </label>
          <Button variant="primary" onClick={() => window.print()}>Print or save as PDF</Button>
        </div>
      </div>
      <article className="mx-auto max-w-5xl space-y-4 bg-surface p-8 text-sm text-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="border-b border-line pb-4">
          <p className="text-xs text-muted">Portfolio schedule · as at {ukDate(pack.at)}</p>
          <h1 className="mt-1 font-display text-2xl font-bold">{many ? 'Property portfolio' : pack.entities[0]?.name || 'Property portfolio'}</h1>
          {many && (
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Fig label="Total value" value={gbp(pack.household.value)} />
              <Fig label="Total borrowing" value={gbp(pack.household.debt)} />
              <Fig label="Loan to value" value={pct(pack.household.ltv)} />
              <Fig label="Net worth" value={gbp(pack.household.equity)} />
            </dl>
          )}
        </header>
        {pack.entities.length === 0 && <p className="text-muted">No properties to show.</p>}
        {pack.entities.map((e) => <EntitySection key={e.entity_id} e={e} />)}
        <footer className="border-t border-line pt-3 text-xs text-muted">
          Latest valuation, else price paid. Rent from current tenancies.
          Payments are this month's contractual payment. Rental cover = monthly rent ÷ monthly interest at the pay rate.
        </footer>
      </article>
    </div>
  );
}

function Fig({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-display text-lg font-bold tabular-nums">{value}</dd>
    </div>
  );
}

function EntitySection({ e }) {
  const t = e.totals;
  return (
    <section className="space-y-4 break-inside-avoid-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold">{e.name}</h2>
        <p className="text-xs text-muted">{kindLabel(e.kind)} · owners: {e.owners.map((o) => `${o.name} ${Math.round(o.share * 1000) / 10}%`).join(', ') || 'not recorded'}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-paper p-4 sm:grid-cols-6 print:bg-transparent print:p-0">
        <Fig label="Properties" value={t.properties} />
        <Fig label="Value" value={gbp(t.value)} />
        <Fig label="Borrowing" value={gbp(t.debt)} />
        <Fig label="LTV" value={pct(t.ltv)} />
        <Fig label="Rent a month" value={gbp(t.rentMonthly)} />
        <Fig label="Mortgage a month" value={gbp(t.paymentMonthly)} />
      </dl>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-line text-left text-muted">
            <th className="py-2 pr-2 font-medium">Property</th>
            <th className="py-2 pr-2 font-medium">Bought</th>
            <th className="py-2 pr-2 text-right font-medium">Value</th>
            <th className="py-2 pr-2 font-medium">Lender</th>
            <th className="py-2 pr-2 text-right font-medium">Balance</th>
            <th className="py-2 pr-2 text-right font-medium">Rate</th>
            <th className="py-2 pr-2 font-medium">Fixed until</th>
            <th className="py-2 pr-2 text-right font-medium">LTV</th>
            <th className="py-2 pr-2 text-right font-medium">Rent pm</th>
            <th className="py-2 pr-2 text-right font-medium">Payment pm</th>
            <th className="py-2 text-right font-medium">Cover</th>
          </tr>
        </thead>
        <tbody>
          {e.schedule.map((p) => {
            const l = p.loans[0];
            return (
              <tr key={p.property_id} className="border-b border-line align-top">
                <td className="py-2 pr-2"><div className="font-medium">{p.name}</div><div className="text-muted">{[p.address, p.postcode].filter(Boolean).join(', ')}</div></td>
                <td className="py-2 pr-2">{ukDate(p.acquired_on)}<div className="text-muted">{gbp(p.purchase_price)}</div></td>
                <td className="py-2 pr-2 text-right tabular-nums">{gbp(p.value)}<div className="text-muted">{p.valueSource}</div></td>
                <td className="py-2 pr-2">{p.loans.map((x) => x.lender).join(', ') || 'Unencumbered'}{l && <div className="text-muted">{l.repayment_type === 'repayment' ? 'Repayment' : 'Interest only'}</div>}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{gbp(p.debt)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{l?.rate != null ? `${l.rate}%` : '—'}</td>
                <td className="py-2 pr-2">{ukDate(l?.fixed_until)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{pct(p.ltv)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{gbp(p.rent)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{gbp(p.payment)}</td>
                <td className="py-2 text-right tabular-nums">{pct(p.icr)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 font-semibold">Assets and liabilities</h3>
          <table className="w-full text-xs">
            <tbody>
              <Row label="Property at value" value={gbp(t.value)} />
              <Row label="Cash" value={t.cashKnown ? gbp(t.cash) : 'Not recorded'} />
              <Row label="Mortgages and loans" value={gbp(-t.debt)} />
              <Row label={t.cashKnown ? 'Net assets' : 'Net assets, without cash'} value={gbp(t.equity)} strong />
            </tbody>
          </table>
          {e.otherLoans.length > 0 && <p className="mt-2 text-xs text-muted">Includes loans not secured on a listed property: {e.otherLoans.map((l) => `${l.lender} ${gbp(l.balance)}`).join(', ')}.</p>}
        </div>
        <div>
          <h3 className="mb-1 font-semibold">Personal guarantees</h3>
          {e.guarantees.length ? (
            <table className="w-full text-xs"><tbody>{e.guarantees.map((g, i) => <Row key={i} label={`${g.person} to ${g.lender}`} value={gbp(g.balance)} />)}</tbody></table>
          ) : <p className="text-xs text-muted">None recorded.</p>}
        </div>
      </div>
      {e.unvalued.length > 0 && <p className="text-xs text-amber-700 no-print">No value for {e.unvalued.join(', ')}.</p>}
    </section>
  );
}

function Row({ label, value, strong }) {
  return (
    <tr className={cx('border-b border-line', strong && 'font-semibold')}>
      <td className="py-1.5">{label}</td>
      <td className="py-1.5 text-right tabular-nums">{value}</td>
    </tr>
  );
}

const PLAN_FIELDS = [
  { key: 'targetLtvPercent', label: 'Refinance to LTV', suffix: '%' },
  { key: 'stressRatePercent', label: 'Lender stress rate', suffix: '%' },
  { key: 'refinanceCostGbp', label: 'Cost to refinance', money: true },
  { key: 'dealCashNeededGbp', label: 'Cash a deal needs', money: true },
];

/** Finance > Capital planner: what could be put to work, with what-if inputs. */
export function CapitalPlanner({ filter }) {
  const [what, setWhat] = useState({});
  const q = { ...filter, ...what };
  const r = useLoad(() => api.get('/api/reports/capital-plan', q), JSON.stringify(q));
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const plan = r.data;
  const t = plan.totals;
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card
        title="Assumptions"
        info={`Rental cover needed: ${plan.cfg.icrCompanyPercent}% for companies, ${plan.cfg.icrPersonalPercent}% for personal names. Releases under ${gbp(plan.cfg.minReleaseGbp)} are not counted.`}
      >
        <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap sm:gap-4">
          {PLAN_FIELDS.map((f) => (
            <NumberInput key={f.key} className="w-full sm:w-40" label={f.label} kind={f.money ? 'money' : 'number'} suffix={f.suffix}
              value={Number(what[f.key] ?? plan.cfg[f.key])} min={0} max={f.key === 'targetLtvPercent' ? 100 : undefined}
              onChange={(v) => setWhat((w) => ({ ...w, [f.key]: v }))} />
          ))}
          {Object.keys(what).length > 0 && <Button onClick={() => setWhat({})}>Back to settings</Button>}
          <a className="col-span-2 text-sm font-medium text-ink hover:underline sm:ml-auto" href={`#/lender-pack${filter.entity_id ? `?entity=${filter.entity_id}` : ''}`}>Open lender pack</a>
        </div>
        <p className="mt-3 text-xs text-muted">
          Model future purchases in <a className="text-ink underline decoration-edge underline-offset-2" href="#/strategy">Strategy</a>.
        </p>
      </Card>
      <FigureRow label="Borrowing in figures">
        {(() => {
          const totalCash = plan.entities.reduce((s, e) => s + (e.cash != null ? Number(e.cash) : 0), 0);
          const totalReserve = plan.entities.reduce((s, e) => s + (Number(e.reserve) || 0), 0);
          const formula = `Cash (${gbp(totalCash)}) − reserves (${gbp(totalReserve)}) − project commitments (${gbp(t.committed)}) = ${gbp(t.availableToday)}`;
          return (
            <BigStat
              dark
              label="Available today"
              value={gbp(t.availableToday)}
              hint={`${gbp(totalCash)} cash − ${gbp(totalReserve)} reserve − ${gbp(t.committed)} projects`}
              info={formula}
            />
          );
        })()}
        <BigStat label="Project commitments" value={gbp(t.committed)} />
        <BigStat label="Potential release" value={gbp(t.release)} hint="After estimated refinancing costs" />
        <BigStat label="After refinancing" value={gbp(t.available)} hint={t.deals != null ? `About ${t.deals} deal${t.deals === 1 ? '' : 's'} at ${gbp(t.dealCashNeeded)} each` : undefined} />

      </FigureRow>
      {plan.entities.map((e) => (
        <Card key={e.entity_id} padded={false}>
          <TableHeader title={<span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span>}
            subtitle={`Cash ${gbp(e.cash)} · reserve ${gbp(e.reserve)} · committed ${gbp(e.committed)} · available today ${gbp(e.availableToday)} · after refinancing ${gbp(e.available)}`} />
          <div className="px-4 pb-3 text-xs text-muted">{e.cashSource}
            {e.cashMissing.map(m => <p className="text-amber-800" key={m}>{m}</p>)}
            {e.incomplete.map(name => <p className="text-amber-800" key={name}>Check costs for {name}</p>)}
            <a className="ml-2 text-ink underline decoration-edge underline-offset-2" href={'#/growth?buyer=' + encodeURIComponent(e.entity_id)}>Model purchases</a>
          </div>
          <Table rows={e.properties} rowKey={(p) => p.property_id}
            empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No properties.</p>}
            columns={[
              { key: 'name', label: 'Property', render: (p) => <a className="hover:underline" href={`#/property/${p.property_id}/value`}>{p.name}</a> },
              { key: 'value', label: 'Value', align: 'right', render: (p) => gbp(p.value) },
              { key: 'debt', label: 'Borrowing now', align: 'right', render: (p) => gbp(p.debt) },
              { key: 'rent', label: 'Rent pm', align: 'right', render: (p) => gbp(p.rent) },
              { key: 'maxLoan', label: 'New loan up to', align: 'right', render: (p) => <span>{gbp(p.maxLoan)}{p.maxLoan != null && <span className="block text-xs text-muted">{p.limitedBy === 'rent' ? 'capped by rent' : 'capped by LTV'}</span>}</span> },
              { key: 'release', label: 'Release', align: 'right', render: (p) => <strong className={cx(!p.worthIt && 'font-normal text-muted')}>{gbp(p.release)}</strong> },
              { key: 'worthIt', label: '', render: (p) => (p.worthIt ? <Tag tone="success">Worth it</Tag> : null) },
              { wrap: true, className: 'min-w-[200px]', key: 'notes', label: 'Watch out', render: (p) => <span className="text-xs text-muted">{p.notes.join('. ')}</span> },
            ]} />
        </Card>
      ))}
      <p className="text-xs text-muted">A planning aid, not advice. Check with your broker and accountant.</p>
    </div>
  );
}

/** Same look as Stat on every page. */
function BigStat(props) {
  return <Stat {...props} />;
}
