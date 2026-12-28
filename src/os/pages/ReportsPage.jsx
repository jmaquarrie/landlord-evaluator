// Finance > Profit and loss: per property, per entity, per person (Self Assessment share) and
// the MTD quarterly figures. Server: server/src/domain/reports.js.
import { useState } from 'react';
import { Button, Card, Notice, Tag, cx, Segmented, Stat, DataTable, FigureRow } from '../../components/ui.jsx';
import { api, openFile, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityDot, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { shortDate } from '../../lib/format.js';
import ReportPart, { ReportFrame, WholeOnly } from '../components/ReportPart.jsx';
import ReportMenu from '../components/ReportMenu.jsx';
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
    <ReportFrame menu={<ReportMenu card="finance:pnl/figures" title="Profit and loss" about={period.label} disabled={!pnl.data} items={[{ label: 'Export CSV', onClick: csv }]} />}
      filters={<Segmented label="Profit breakdown" value={split} onChange={setSplit}
        options={[{value:'month',label:'Monthly'},{value:'quarter',label:'Quarterly'}]}/>}>
      <ErrorNotice error={error} />
      {session.isOwner && (
        <ReportPart id="freeagent"><FreeAgentPnl key={filter.entity_id || 'all'} entityId={filter.entity_id || null} from={from} to={to} report={pnl.data} onSynced={() => { pnl.reload(); mtd.reload(); }} /></ReportPart>
      )}
      {pnl.loading ? <Loading /> : pnl.error ? <ErrorNotice error={pnl.error} onRetry={pnl.reload} /> : <Report r={pnl.data} split={split} label={period.label} />}
      {mtd.data && <ReportPart id="mtd"><Mtd m={mtd.data} /></ReportPart>}
      <WholeOnly><p className="text-xs text-muted">Working figures, not tax advice. Tax year 6 April to 5 April.</p></WholeOnly>
    </ReportFrame>
  );
}

function Report({ r, split, label }) {
  const empty = r.entities.every((e) => !e.properties.length);
  const fin = r.financeCategories.join(', ');
  return (
    <>
      <ReportPart id="figures"><FigureRow label="Profit in figures">
        <Stat info={'Revenue received · '+r.entities.map(e=>e.name+' '+gbp(e.totals.income)).join(' + ')} dark label="Income" value={gbp(r.household.income)} />
        <Stat info={'Revenue spending '+gbp(r.household.expenses+r.household.financeCosts)+' less finance '+gbp(r.household.financeCosts)} label="Running costs" value={gbp(r.household.expenses)} hint="Before finance costs" />
        <Stat info={'Revenue spending in '+fin} label="Finance costs" value={gbp(r.household.financeCosts)} hint={fin} />
        <Stat info={`${gbp(r.household.income)} income − ${gbp(r.household.expenses)} running costs − ${gbp(r.household.financeCosts)} finance`} label="Profit" value={gbp(r.household.profit)} hint={`Capital spend ${gbp(r.household.capital)} kept out`} />
      </FigureRow></ReportPart>
      {!empty && <ReportPart id="breakdown"><Card padded={false}>
        <TableHeader title={split==='month'?'Monthly breakdown':'Tax quarter breakdown'} subtitle="Only dates inside the selected period are included"/>
        <Table rows={r.breakdown[split]} rowKey={p=>p.label} columns={[
          {key:'label',label:'Period',render:p=>/^\d{4}-\d{2}$/.test(p.label)?shortDate(p.label+'-01'):p.label},
          ...Object.entries({income:'Income',expenses:'Running costs',financeCosts:'Finance',profit:'Profit'}).map(([key,label])=>({key,label,align:'right',render:p=>gbp(p[key])}))
        ]}/>
      </Card></ReportPart>}
      <WholeOnly>{r.unattributed.length > 0 && <Notice tone="warning">No shares recorded for {r.unattributed.join(', ')}, so their profit isn't split between people yet. Add shares on the entity page.</Notice>}</WholeOnly>
      {r.entities.filter((e) => e.properties.length).map((e) => (
        <ReportPart key={e.entity_id} id={`entity/${e.entity_id}`}><Card padded={false}>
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
        </Card></ReportPart>
      ))}
      {empty && <WholeOnly><Card><p className="text-sm text-muted">Nothing in the books for {label} yet. Money comes from FreeAgent, once it is explained there.</p></Card></WholeOnly>}
      {r.persons.length > 0 && (
        <ReportPart id="people"><Card padded={false}>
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
        </Card></ReportPart>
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
          {m.noShares.length > 0 && <p>Left out: {m.noShares.join(', ')} has no ownership shares. <a className="text-ink hover:underline" href="#/owners">Add them</a></p>}
          {m.sharesFrom.map((s) => <p key={s.name}>{s.name}: shares are recorded from {shortDate(s.from)}, so those are used for earlier quarters.</p>)}
          {m.companies.length > 0 && <p>{m.companies.join(', ')}: taxed as a company, so not part of this.</p>}
        </div>
      )}
    </Card>
  );
}
