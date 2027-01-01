import { useState } from 'react';
import { Input, Button, Card, Notice, Tag, TextButton } from '../../components/ui.jsx';
import { EntityChip, ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { api, useLoad } from '../api.js';
import { dayMonth, todayIso } from '../format.js';
import { BankLineModal } from './BankLine.jsx';

const money = n => n == null ? '—' : Number(n).toLocaleString('en-GB',{style:'currency',currency:'GBP'});
const monthNow = () => todayIso().slice(0,7);

export function usePosition(entityId, propertyId, month=monthNow()) {
  const session=useSession();
  return useLoad(()=>session.can('properties') && session.can('finance') ?
    api.get('/api/reports/rent-position',{entity_id:entityId||undefined,property_id:propertyId||undefined,month}) : null,
    'reports-rent-'+JSON.stringify([entityId,propertyId,month]));
}

function Collection({data}) {
  const percent=data.expected>0 ? Math.round(data.received/data.expected*100) : null;
  const warning=data.accounts.some(a=>a.warning);
  return <div className="space-y-2">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong className="tabular-nums">{warning && !data.received ? 'Unconfirmed' : money(data.received)} / {money(data.expected)}</strong>
      {percent!=null && !warning && <Tag tone={percent>=100?'success':'neutral'}>{percent}%</Tag>}
    </div>
    <div className="h-2 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-brand" style={{width:Math.min(100,Math.max(0,percent||0))+'%'}}/></div>
    <p className="text-xs text-muted">FreeAgent rent net of refunds / monthly tenancy rent · {data.month}</p>
    {data.accounts.filter(a=>a.warning).map(a=><Notice key={a.id} tone="warning">{a.name} · {a.warning}. <a className="underline" href="#/finance/transactions">Check sync</a></Notice>)}
  </div>;
}

export function RentMonitor({data,reload,month,setMonth}) {
  const session=useSession();
  const [open,setOpen]=useState(null);
  const [review,filter]=useState(false);
  const rows=data.rows.filter(r=>!review || r.review);
  return <Card title="Rent" actions={<Input type="month" aria-label="Rent month" className="max-w-full" value={month} max={monthNow()} onChange={e=>{if(e.target.value && e.target.value<=monthNow()) setMonth(e.target.value);}}/>}>
    <Collection data={data}/>
    <div className="my-3 flex flex-wrap gap-2">
      <Button variant={review?'secondary':'primary'} onClick={()=>filter(false)}>All properties</Button>
      <Button variant={review?'primary':'secondary'} onClick={()=>filter(true)}>Needs review · {data.rows.filter(r=>r.review).length}</Button>
    </div>
    <p className="mb-2 text-xs text-muted">Compared by posting month. Check early or late payments and agent deductions before chasing a tenant.</p>
    {rows.length===0 && <p className="text-sm text-muted">No matching properties.</p>}
    {rows.map(r=><details key={r.entity_id+':'+r.property_id} className="border-t border-line py-3">
      <summary className="cursor-pointer text-sm">
        <span className="inline-flex max-w-full flex-wrap items-center gap-2">
          <strong>{r.property_name}</strong><EntityChip id={r.entity_id}/>
          <span className="tabular-nums">{r.status==='Check data' && !r.received ? 'Unconfirmed' : money(r.received)} / {money(r.expected)}</span>
          <Tag tone={r.review?'warning':r.status==='Received'?'success':'neutral'}>{r.status}</Tag>
        </span>
      </summary>
      <div className="mt-2 space-y-2 text-sm">
        {r.reason && <Notice tone="warning">{r.reason}</Notice>}
        {r.due && <p>Due {dayMonth(r.due)} · Difference {money(r.received-r.expected)}</p>}
        {r.lines.map(l=><div key={l.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>{dayMonth(l.date)} · {l.description || l.category} · {money(l.amount)}</span>
          {l.bank_id && session.isOwner && <TextButton onClick={()=>setOpen(l.bank_id)}>Review in FreeAgent editor</TextButton>}
        </div>)}
        {r.statements.map(s=><div key={s.id}><TextButton href={'#/statement/'+s.id}>Statement rent · {money(s.amount)}</TextButton></div>)}
        <div className="flex flex-wrap gap-3">
          {r.property_id && <TextButton href={'#/property/'+r.property_id+'/tenancy'}>Check tenancy</TextButton>}
          <TextButton href={'#/finance/transactions?dir=in&from='+month+'-01&to='+new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10)}>Check receipts</TextButton>
          {!r.property_id && session.isOwner && <TextButton href="#/settings/freeagent">Link properties</TextButton>}
        </div>
      </div>
    </details>)}
    {open && <BankLineModal id={open} onClose={()=>setOpen(null)} onSaved={reload}/>}
  </Card>;
}

export function PositionSummary({books,position,filter}) {
  const data=position.data;
  const issues=data?.rows.filter(r=>r.review) || [];
  const forecast=useLoad(()=>api.get('/api/reports/cashflow',{...filter,months:3}),'reports-outlook-'+JSON.stringify([filter,books.connected.map(c=>c.last_sync_at)]));
  return <div className="grid items-start gap-3 xl:grid-cols-3">
    <Card title="Rent this month" actions={<TextButton href="#/finance/rent-ledger">View rent</TextButton>}>
      <ErrorNotice error={position.error} onRetry={position.reload}/>
      {data?.accounts.length ? <Collection data={data}/> : position.loading && <Loading/>}
    </Card>
    <Card title="Needs attention">
      <div className="space-y-2 text-sm">
        {books.unexplained.count>0 && <div><TextButton href="#/finance/transactions?review=1">Explain {books.unexplained.count} bank lines · {money(books.unexplained.total)}</TextButton></div>}
        {issues.slice(0,3).map(r=><div key={r.entity_id+':'+r.property_id}><TextButton href="#/finance/rent-ledger">{r.property_name} · {r.reason || r.status}</TextButton></div>)}
        {issues.length>3 && <TextButton href="#/finance/rent-ledger">All {issues.length} rent checks</TextButton>}
        {!books.unexplained.count && data && !data.accounts.some(a=>a.warning) && !issues.length && <p>No outstanding bank explanations or rent checks.</p>}
      </div>
    </Card>
    <Card title="Cash by entity" actions={<TextButton href="#/finance/cashflow">Forecast</TextButton>}>
      <ErrorNotice error={forecast.error} onRetry={forecast.reload}/>
      {books.connected.map(a=>{
        const bank=books.bank.filter(b=>b.entity_id===a.entity_id);
        const available=bank.length && bank.every(b=>b.current_balance!=null) ? bank.reduce((s,b)=>s+b.current_balance,0) : null;
        const projection=forecast.data?.find(f=>f.entity_id===a.entity_id);
        return <details key={a.entity_id} className="py-1 text-sm">
          <summary className="cursor-pointer"><EntityChip id={a.entity_id}/> <strong>{money(available)}</strong>
            {projection?.cashKnown && <span className="block text-xs text-muted">Projected low over three months · {money(projection.base.lowestCash)}</span>}
          </summary>
          {bank.map((b,i)=><p key={i}>{b.name} · {money(b.current_balance)}</p>)}

        </details>;
      })}
    </Card>
  </div>;
}
