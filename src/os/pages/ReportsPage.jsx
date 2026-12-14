// Finance > Profit and loss: per property, per entity, per person (Self Assessment share) and
// the MTD quarterly figures. Server: server/src/domain/reports.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { api, openFile, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityDot, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { todayIso } from '../format.js';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);
const currentStart = () => {
  const t = todayIso();
  return t.slice(5) >= '04-06' ? Number(t.slice(0, 4)) : Number(t.slice(0, 4)) - 1;
};
const label = (y) => `${y}/${String(y + 1).slice(2)}`;

export function ProfitAndLoss({ filter }) {
  const session = useSession();
  const [year, setYear] = useState(currentStart());
  const query = { tax_year: year, ...filter };
  const pnl = useLoad(() => api.get('/api/reports/pnl', query), JSON.stringify(query));
  const mtd = useLoad(() => (session.isOwner && !filter.entity_id ? api.get('/api/reports/mtd', { tax_year: year }) : Promise.resolve(null)), `mtd${year}${filter.entity_id || ''}`);
  const [error, setError] = useState(null);
  const years = [currentStart() + 1, currentStart(), currentStart() - 1, currentStart() - 2, currentStart() - 3];

  const csv = () => openFile(`/api/reports/pnl.csv?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`).catch(setError);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Tax year">
          {years.map((y) => (
            <button key={y} type="button" aria-pressed={y === year} onClick={() => setYear(y)}
              className={cx('rounded-full border px-3 py-1 text-sm', y === year ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted hover:text-ink')}>
              {label(y)}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={csv}>Download CSV</Button>
      </div>
      <ErrorNotice error={error} />
      {pnl.loading ? <Loading /> : pnl.error ? <ErrorNotice error={pnl.error} onRetry={pnl.reload} /> : <Report r={pnl.data} />}
      {mtd.data && <Mtd m={mtd.data} />}
      <p className="text-xs text-muted">Working figures from your ledger for you and your accountant, not tax advice. Tax years run 6 April to 5 April; company accounts may use a different year end.</p>
    </div>
  );
}

function Report({ r }) {
  const fin = r.financeCategories.join(', ');
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Big dark label={`Income ${r.label}`} value={gbp(r.household.income)} />
        <Big label="Running costs" value={gbp(r.household.expenses)} hint="Revenue costs, before finance" />
        <Big label="Finance costs" value={gbp(r.household.financeCosts)} hint={fin} />
        <Big label="Profit" value={gbp(r.household.profit)} hint={`Capital spend ${gbp(r.household.capital)} kept out`} />
      </div>
      {r.unattributed.length > 0 && <Notice tone="warning">No shares recorded for {r.unattributed.join(', ')}, so their profit isn't split between people yet. Add shares on the entity page.</Notice>}
      {r.entities.filter((e) => e.properties.length).map((e) => (
        <Card key={e.entity_id} padded={false}>
          <TableHeader title={<span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span>}
            subtitle={e.company ? 'Company: finance costs are deducted; profit is taxed in the company (Corporation Tax).' : 'Personal: finance costs are not deducted. They get a 20% tax credit instead (Section 24).'} />
          <Table rows={[...e.properties, { ...e.totals, name: 'Total', property_id: '__total' }]} rowKey={(p) => p.property_id || 'none'}
            columns={[
              { key: 'name', label: 'Property', render: (p) => (p.property_id === '__total' ? <strong>Total</strong> : p.property_id ? <a className="hover:underline" href={`#/property/${p.property_id}/money`}>{p.name}</a> : <span className="text-muted">{p.name}</span>) },
              { key: 'income', label: 'Income', align: 'right', render: (p) => gbp(p.income) },
              { key: 'expenses', label: 'Running costs', align: 'right', render: (p) => gbp(p.expenses) },
              { key: 'profitBeforeFinance', label: 'Before finance', align: 'right', render: (p) => gbp(p.profitBeforeFinance) },
              { key: 'financeCosts', label: 'Finance costs', align: 'right', render: (p) => gbp(p.financeCosts) },
              { key: 'profit', label: 'Profit', align: 'right', render: (p) => <span className={cx(p.profit < 0 && 'text-rose-700', p.property_id === '__total' && 'font-semibold')}>{gbp(p.profit)}</span> },
              { key: 'capital', label: 'Capital spend', align: 'right', render: (p) => <span className="text-muted">{gbp(p.capital)}</span> },
            ]} />
        </Card>
      ))}
      {r.entities.every((e) => !e.properties.length) && <Card><p className="text-sm text-muted">No money recorded in {r.label}. Post agent statements or add lines in Money in and out.</p></Card>}
      {r.persons.length > 0 && (
        <Card padded={false}>
          <TableHeader title="Per person" subtitle="Each person's share of personally held property for Self Assessment (UK property pages), using the income tax split on each entity. Company profit is shown for information: it is taxed in the company." />
          <Table rows={r.persons} rowKey={(p) => p.person_id}
            columns={[
              { key: 'name', label: 'Person', render: (p) => <div><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.entities.map((x) => `${x.name} ${Math.round(x.share * 1000) / 10}%`).join(' · ')}</div></div> },
              { key: 'income', label: 'Property income', align: 'right', render: (p) => gbp(p.income) },
              { key: 'expenses', label: 'Allowable costs', align: 'right', render: (p) => gbp(p.expenses) },
              { key: 'profitBeforeFinance', label: 'Profit', align: 'right', render: (p) => <strong>{gbp(p.profitBeforeFinance)}</strong> },
              { key: 'financeCosts', label: 'Finance costs', align: 'right', render: (p) => <div>{gbp(p.financeCosts)}<div className="text-xs text-muted">credit {gbp(p.financeCostCredit)}</div></div> },
              { key: 'company', label: 'Company profit share', align: 'right', render: (p) => <span className="text-muted">{gbp(p.companyProfitShare)}</span> },
            ]} />
        </Card>
      )}
    </>
  );
}

function Mtd({ m }) {
  return (
    <Card padded={false}>
      <TableHeader title={`Making Tax Digital, ${m.taxYear}`} subtitle="Cumulative property figures per person at each quarterly update. Your MTD software (FreeAgent) sends them; use these to check." />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-paper/60 text-left text-xs text-muted">
              <th className="px-4 py-2.5 font-medium">Person</th>
              {m.quarters.map((q) => <th key={q.q} className="px-4 py-2.5 text-right font-medium">Q{q.q} to {q.to.slice(8)}/{q.to.slice(5, 7)}</th>)}
              <th className="px-4 py-2.5 font-medium">MTD from {m.qualifying[0]?.appliesFromTaxYear || ''}</th>
            </tr>
          </thead>
          <tbody>
            {m.qualifying.map((p) => (
              <tr key={p.person_id} className="border-b border-line last:border-b-0">
                <td className="px-4 py-3 font-medium">{p.name}</td>
                {m.quarters.map((q) => {
                  const x = q.persons.find((y) => y.person_id === p.person_id);
                  return <td key={q.q} className="px-4 py-3 text-right tabular-nums">{gbp(x?.income)}<div className="text-xs text-muted">costs {gbp((x?.expenses || 0) + (x?.financeCosts || 0))}</div></td>;
                })}
                <td className="px-4 py-3">
                  <Tag tone={p.overThreshold ? 'warning' : 'neutral'}>{p.overThreshold ? 'Over' : 'Under'} {gbp(p.threshold)}</Tag>
                  <div className="mt-1 text-xs text-muted">Property income only</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!m.qualifying.length && <p className="px-5 py-5 text-sm text-muted">No personally held property income this year.</p>}
      </div>
    </Card>
  );
}

function Big({ label: l, value, hint, dark }) {
  return (
    <div className={cx('rounded-2xl p-5', dark ? 'bg-ink text-white' : 'border border-line bg-white')}>
      <div className={cx('text-xs font-medium', dark ? 'text-white/70' : 'text-muted')}>{l}</div>
      <div className={cx('mt-1 font-display text-3xl font-bold tabular-nums', dark && 'text-lime')}>{value}</div>
      {hint && <div className={cx('mt-1 text-xs', dark ? 'text-white/60' : 'text-muted')}>{hint}</div>}
    </div>
  );
}
