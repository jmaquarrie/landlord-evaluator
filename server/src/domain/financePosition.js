// Project FreeAgent postings onto the tenancy schedule. Never write a second receipt.
import { bookLines } from './books.js';
import { isRentPosting } from './ledgerPolicy.js';
import { monthlyRent } from './tenancies.js';
import { setting } from './settings.js';
import { today } from './ids.js';
import { round2 } from '../../../src/lib/finance/payments.js';
import { addMonthsYm } from '../../../src/lib/ukDate.js';

export function compareRent({expected, received, due, day, grace, tolerance, uncertain, count}) {
  if (uncertain) return 'Check data';
  if (!expected) return count ? 'Check period' : 'Vacant';
  const short = round2(expected-received);
  if (short < -tolerance || received < 0) return 'Check period';
  if (received > 0 && short <= tolerance) return 'Received';
  if (received > 0) return 'Part paid';
  if (day < due) return 'Upcoming';
  return Date.parse(day)-Date.parse(due) > grace*86400000 ? 'Overdue' : 'Due';
}

export async function rentPosition(db,{ids, day=today(), month=day.slice(0,7), propertyId=null, postings}) {
  const start=month+'-01';
  const end=new Date(Date.parse(addMonthsYm(month,1)+'-01')-86400000).toISOString().slice(0,10);
  const through=day<end ? day : end;
  const accounts=(await db.query(`SELECT e.id,e.name,c.last_sync_at,c.books_from,c.last_error,c.books_note
    FROM entities e JOIN freeagent_connections c ON c.entity_id=e.id WHERE e.id=ANY($1)`,[ids])).rows;
  const byId=new Map(accounts.map(a=>[a.id,a]));
  const connected=[...byId.keys()];
  if (!connected.length) return {accounts:[],rows:[],month};
  const [homes,tenants,lines,statements,settings]=await Promise.all([
    db.query("SELECT id,name,entity_id FROM properties WHERE entity_id=ANY($1) AND status<>'sold' ORDER BY name",[connected]),
    db.query(`SELECT t.property_id,t.rent,t.rent_frequency,t.rent_due_day,t.start_on,t.status,
      (SELECT tr.data->>'from' FROM tenancy_requests tr WHERE tr.tenancy_id=t.id AND tr.kind='rent' AND tr.status='done'
        AND tr.data->>'starts_on'>$2 ORDER BY tr.data->>'starts_on' LIMIT 1) AS old_rent
      FROM tenancies t JOIN properties p ON p.id=t.property_id WHERE p.entity_id=ANY($1)
      AND (t.status IN ('current','periodic') OR (t.status='ended' AND t.ended_on IS NOT NULL) OR (t.status='upcoming' AND t.start_on IS NOT NULL))
      AND (t.start_on IS NULL OR t.start_on <= $2::date) AND (t.ended_on IS NULL OR t.ended_on >= $2::date)`,[connected,through]),
    postings || bookLines(db,{ids:connected,from:start,to:through,connected:new Set(connected)}),
    db.query(`SELECT l.property_id,s.id,sum(l.amount) AS amount FROM statements s JOIN statement_lines l ON l.statement_id=s.id
      JOIN properties p ON p.id=l.property_id WHERE p.entity_id=ANY($1) AND s.status='posted' AND NOT l.skip AND l.category='Rent'
      AND s.period_end BETWEEN $2 AND $3 GROUP BY l.property_id,s.id`,[connected,start,through]),
    setting(db,'rent_ledger'),
  ]);
  const tolerance=Number(settings?.toleranceGbp ?? 1);
  const grace=Number(settings?.graceDays ?? 5);
  const buckets=new Map();
  function bucket(entity_id,property_id,property_name) {
    const key=entity_id+':'+(property_id||'');
    if (!buckets.has(key)) buckets.set(key,{entity_id,property_id,property_name,expected:0,received:0,due:null,lines:[],statements:[]});
    return buckets.get(key);
  }
  for(const account of accounts) {
    account.warning=account.last_error ? 'Sync failed' : !account.last_sync_at ? 'Awaiting first sync'
      : Date.parse(day)-Date.parse(account.last_sync_at)>48*3600000 ? 'Sync overdue'
      : account.books_note ? 'Partial books' : account.books_from && account.books_from>start ? 'Incomplete history' : null;
    delete account.last_error;
    delete account.books_note;
  }
  const indexed=new Map(homes.rows.map(p=>[p.id,bucket(p.entity_id,p.id,p.name)]));
  for(const t of tenants.rows) {
    const row=indexed.get(t.property_id);
    if (!row) continue;
    const rent=monthlyRent({...t,rent:t.old_rent ?? t.rent});
    if (!(rent>0) || t.rent_frequency && t.rent_frequency!=='monthly') row.checkTerms=true;
    row.expected=round2(row.expected+(rent||0));
    const due=month+'-'+String(Math.min(Number(end.slice(-2)),Math.max(1,Number(t.rent_due_day)||1, t.start_on?.startsWith(month) ? Number(t.start_on.slice(-2)) : 1))).padStart(2,'0');
    if (!row.due || row.due<due) row.due=due;
  }
  for(const l of lines) {
    if (!byId.has(l.entity_id) || l.source!=='freeagent' || !isRentPosting(l) || l.date<start || l.date>through) continue;
    const row=bucket(l.entity_id,l.property_id,l.property_name || 'Property not assigned');
    row.received=round2(row.received+Number(l.amount));
    row.lines.push({id:l.id,date:l.date,amount:Number(l.amount),description:l.description,category:l.category,bank_id:l.bank_id});
  }
  for (const s of statements.rows) indexed.get(s.property_id)?.statements.push({id:s.id,amount:Number(s.amount)});
  const rows=[...buckets.values()].filter(r=>!propertyId || r.property_id===propertyId);
  for(const r of rows) {
    const unassigned=buckets.get(r.entity_id+':');
    r.reason=byId.get(r.entity_id).warning || (!r.property_id ? 'Assign the FreeAgent property or project' :
      r.checkTerms ? 'Check tenancy terms and payment frequency' :
      r.received<r.expected && unassigned?.lines.length ? 'Unassigned rent in this account' : null);
    r.status=compareRent({...r,count:r.lines.length,day,grace,tolerance,uncertain:r.reason});
    const gross=round2(r.statements.reduce((a,s)=>a+s.amount,0));
    if (r.statements.length && Math.abs(gross-r.received)>tolerance) r.reason ||= 'Statement gross rent differs from FreeAgent';
    if (byId.get(r.entity_id).warning) { r.review=false; continue; }
    r.review=Boolean(r.reason) || ['Check period','Overdue'].includes(r.status) ||
      (r.status==='Part paid' && Date.parse(day)-Date.parse(r.due)>grace*86400000);
  }
  return {month,accounts,rows,expected:round2(rows.reduce((s,r)=>s+r.expected,0)),received:round2(rows.reduce((s,r)=>s+r.received,0))};
}
