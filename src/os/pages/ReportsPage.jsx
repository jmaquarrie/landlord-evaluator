// Finance > Profit and loss: per property, per entity, per person (Self Assessment share) and
// the MTD quarterly figures. Server: server/src/domain/reports.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag, cx, Segmented, Stat, DataTable, Input, CornerBar } from '../../components/ui.jsx';
import { api, openFile, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityDot, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { fullDate, todayIso } from '../format.js';
import { shortDate } from '../../lib/format.js';
import ExportPdf from '../components/ExportPdf.jsx';
import { FreeAgentPnl } from './Invoices.jsx';

const gbp = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);

export function ProfitAndLoss({ filter,period }) {
  const session = useSession();
  const {from,to,key} = period;
  const year = key.length===4 ? key : null;
  const query = { from,to,...filter };
  const [split,setSplit] = useState('month');
  const pnl = useLoad(() => api.get('/api/reports/pnl', query), JSON.stringify(query));
  const mtd = useLoad(() => (year && session.isOwner && !filter.entity_id ? api.get('/api/reports/mtd', { tax_year: year }) : Promise.resolve(null)), `mtd${year}${filter.entity_id || ''}`);
  const [error, setError] = useState(null);
  const csv = () => openFile(`/api/reports/pnl.csv?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`).catch(setError);

  return (
    <CornerBar actions={<><Button size="sm" onClick={csv}>Download CSV</Button><ExportPdf title="Profit and loss" about={period.label} disabled={!pnl.data} /></>}
      bar={<Segmented label="Profit breakdown" value={split} onChange={setSplit}
        options={[{value:'month',label:'Monthly'},{value:'quarter',label:'Quarterly'}]}/>}>
      <ErrorNotice error={error} />
      {session.isOwner && (
        <FreeAgentPnl key={filter.entity_id || 'all'} entityId={filter.entity_id || null} from={from} to={to} report={pnl.data} onSynced={() => { pnl.reload(); mtd.reload(); }} />
      )}
      {pnl.loading ? <Loading /> : pnl.error ? <ErrorNotice error={pnl.error} onRetry={pnl.reload} /> : <Report r={pnl.data} split={split} label={period.label} />}
      {mtd.data && <Mtd m={mtd.data} />}
      <p className="text-xs text-muted">Working figures, not tax advice. Tax year 6 April to 5 April.</p>
    </CornerBar>
  );
}

function Report({ r, split, label }) {
  const empty = r.entities.every((e) => !e.properties.length);
  const fin = r.financeCategories.join(', ');
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Big detail={'Revenue received · '+r.entities.map(e=>e.name+' '+gbp(e.totals.income)).join(' + ')} dark label="Income" value={gbp(r.household.income)} />
        <Big detail={'Revenue spending '+gbp(r.household.expenses+r.household.financeCosts)+' less finance '+gbp(r.household.financeCosts)} label="Running costs" value={gbp(r.household.expenses)} hint="Before finance costs" />
        <Big detail={'Revenue spending in '+fin} label="Finance costs" value={gbp(r.household.financeCosts)} hint={fin} />
        <Big detail={`${gbp(r.household.income)} income − ${gbp(r.household.expenses)} running costs − ${gbp(r.household.financeCosts)} finance`} label="Profit" value={gbp(r.household.profit)} hint={`Capital spend ${gbp(r.household.capital)} kept out`} />
      </div>
      {!empty && <Card padded={false}>
        <TableHeader title={split==='month'?'Monthly breakdown':'Tax quarter breakdown'} subtitle="Only dates inside the selected period are included"/>
        <Table rows={r.breakdown[split]} rowKey={p=>p.label} columns={[
          {key:'label',label:'Period',render:p=>/^\d{4}-\d{2}$/.test(p.label)?shortDate(p.label+'-01'):p.label},
          ...Object.entries({income:'Income',expenses:'Running costs',financeCosts:'Finance',profit:'Profit'}).map(([key,label])=>({key,label,align:'right',render:p=>gbp(p[key])}))
        ]}/>
      </Card>}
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
      {empty && <Card><p className="text-sm text-muted">Nothing in the books for {label} yet. Money comes from FreeAgent, once it is explained there.</p></Card>}
      {r.persons.length > 0 && (
        <Card padded={false}>
          <TableHeader title="Per person" info="Self Assessment property pages, per person" />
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
      <TableHeader title={`Making Tax Digital, ${m.taxYear}`} subtitle="Each person's share, added up from 6 April to the end of each quarter" info="From your FreeAgent figures and each person's share. Use it to check FreeAgent's quarterly updates" />
      <div className="overflow-x-auto">
        {m.qualifying.length > 0 && <DataTable>
          <thead>
            <tr>
              <th>Person</th>
              {m.quarters.map((q) => <th key={q.q} className="text-right">Q{q.q} to {q.to.slice(8)}/{q.to.slice(5, 7)}</th>)}
              <th>MTD from {m.qualifying[0]?.appliesFromTaxYear || ''}</th>
            </tr>
          </thead>
          <tbody>
            {m.qualifying.map((p) => (
              <tr key={p.person_id}>
                <td><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.shares.map((s) => `${s.name} ${Math.round(s.share * 1000) / 10}%`).join(' · ')}</div></td>
                {m.quarters.map((q) => {
                  const x = q.persons.find((y) => y.person_id === p.person_id);
                  return <td key={q.q} className="text-right tabular-nums">{!q.started ? <span className="text-muted">Not yet</span> : <>{gbp(x?.income ?? 0)}<div className="text-xs text-muted">costs {gbp((x?.expenses || 0) + (x?.financeCosts || 0))}</div></>}</td>;
                })}
                <td>
                  <Tag tone={p.overThreshold ? 'warning' : 'neutral'}>{p.overThreshold ? 'Over' : 'Under'} {gbp(p.threshold)}</Tag>
                  <div className="mt-1 text-xs text-muted">Property income only</div>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>}
        {!m.qualifying.length && <p className="px-3 sm:px-4 py-5 text-sm text-muted">Nobody to show: no personally held property has ownership shares.</p>}
      </div>
      {(m.noShares.length > 0 || m.sharesFrom.length > 0 || m.companies.length > 0) && (
        <div className="space-y-1 border-t border-line px-3 py-3 text-xs text-muted sm:px-4">
          {m.noShares.length > 0 && <p>Left out: {m.noShares.join(', ')} has no ownership shares. <a className="text-brand hover:underline" href="#/owners">Add them</a></p>}
          {m.sharesFrom.map((s) => <p key={s.name}>{s.name}: shares are recorded from {shortDate(s.from)}, so those are used for earlier quarters.</p>)}
          {m.companies.length > 0 && <p>{m.companies.join(', ')}: taxed as a company, so not part of this.</p>}
        </div>
      )}
    </Card>
  );
}

/** Same look as Stat on every page. */
function Big({detail,...props}) {
  if (!detail) return <Stat {...props} />;
  return <div tabIndex={0} className="group relative min-w-0">
    <Stat {...props} />
    <div role="tooltip" className="absolute inset-x-0 top-full z-20 hidden rounded-lg bg-solid p-3 text-xs text-white shadow-lg group-hover:block group-focus:block">{detail}</div>
  </div>;
}

/** Finance > Net worth: value, borrowing, cash and equity per entity and per person. */
export function NetWorth({ filter }) {
  const [at, setAt] = useState(todayIso());
  const q = { ...filter, at };
  const nw = useLoad(() => api.get('/api/reports/net-worth', q), JSON.stringify(q));
  if (nw.loading && !nw.data) return <Loading />;
  if (nw.error) return <ErrorNotice error={nw.error} onRetry={nw.reload} />;
  const r = nw.data;
  const unvalued = r.entities.flatMap((e) => e.unvalued);
  const missingCash = r.entities.filter(e => !e.cashKnown).map(e => e.name);
  return (
    <CornerBar actions={<ExportPdf title="Net worth" about={`As at ${fullDate(at)}`} />} bar={<label className="flex items-center gap-2 text-sm text-muted">As at
      <Input type="date" value={at} onChange={(e) => e.target.value && setAt(e.target.value)} />
    </label>}>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Big dark label="Equity" value={gbp(r.household.equity)} hint="Value − borrowing + cash" />
        <Big label="Property value" value={gbp(r.household.value)} />
        <Big label="Borrowing" value={gbp(r.household.debt)} hint={r.household.ltv != null ? `${r.household.ltv}% loan to value` : undefined} />
        <Big label={missingCash.length ? "Known cash" : "Cash"} value={gbp(r.household.cash)} />
      </div>
      {missingCash.length>0 && <Notice tone="warning">Equity and cash totals exclude unknown balances for {missingCash.join(', ')}.</Notice>}
      {unvalued.length > 0 && <Notice tone="warning">No value for {unvalued.join(', ')}. Add a valuation or the purchase price on the property's Value tab.</Notice>}
      <Card padded={false}>
        <TableHeader title="By property" info="Latest valuation, else price paid" />
        <Table rows={r.entities.flatMap((e) => e.properties.map((p) => ({ ...p, entity: e })))} rowKey={(p) => p.property_id}
          empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No properties.</p>}
          columns={[
            { key: 'name', label: 'Property', render: (p) => <a className="flex items-center gap-2 hover:underline" href={`#/property/${p.property_id}/value`}><EntityDot entity={p.entity} />{p.name}</a> },
            { key: 'value', label: 'Value', align: 'right', render: (p) => gbp(p.value) },
            { key: 'debt', label: 'Borrowing', align: 'right', render: (p) => gbp(p.debt) },
            { key: 'ltv', label: 'LTV', align: 'right', render: (p) => (p.ltv != null ? <span className={cx(p.ltv > 75 && 'font-medium text-amber-700')}>{p.ltv}%</span> : '—') },
            { key: 'equity', label: 'Equity', align: 'right', render: (p) => <strong>{gbp(p.equity)}</strong> },
            { key: 'gain', label: 'Gain over base cost', align: 'right', render: (p) => <span className="text-muted">{gbp(p.gain)}</span> },
          ]} />
      </Card>
      <Card padded={false}>
        <TableHeader title="By owner" info="Including cash and loans" />
        <Table rows={r.entities} rowKey={(e) => e.entity_id}
          columns={[
            { key: 'name', label: 'Entity', render: (e) => <span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span> },
            { key: 'value', label: 'Value', align: 'right', render: (e) => gbp(e.value) },
            { key: 'debt', label: 'Borrowing', align: 'right', render: (e) => gbp(e.debt) },
            { key: 'cash', label: 'Cash', align: 'right', render: (e) => e.cashKnown ? gbp(e.cash) : 'Unknown' },
            { key: 'equity', label: 'Equity', align: 'right', render: (e) => <strong>{gbp(e.equity)}</strong> },
          ]} />
      </Card>
      {r.persons.length > 0 && (
        <Card padded={false}>
          <TableHeader title="By person" info="Company equity before extraction tax" />
          <Table rows={r.persons} rowKey={(p) => p.person_id}
            columns={[
              { key: 'name', label: 'Person', render: (p) => <div><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.parts.map((x) => `${x.name} ${Math.round(x.share * 1000) / 10}%`).join(' · ')}</div></div> },
              { key: 'equity', label: 'Equity', align: 'right', render: (p) => <strong>{gbp(p.equity)}</strong> },
            ]} />
        </Card>
      )}
    </CornerBar>
  );
}
