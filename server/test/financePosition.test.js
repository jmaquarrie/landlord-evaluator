import {booksReport} from "../src/domain/books.js";
import { exactExpense, applyExpenseRules } from "../src/domain/expenseRules.js";
import { beforeAll, afterAll, it, expect } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { createRecord } from '../src/domain/records.js';
import { rentPosition, compareRent } from '../src/domain/financePosition.js';
import { saveMapping } from '../src/domain/freeagentBooks.js';
let db,entity,home,vacant;
const day='2027-01-20';
beforeAll(async()=>{
  db=await connectMemory();
  await migrate(db);
  entity=await createRecord(db,'entities',{name:'Test owner',kind:'sole'});
  home=await createRecord(db,'properties',{entity_id:entity.id,name:'Test house',status:'let'});
  vacant=await createRecord(db,'properties',{entity_id:entity.id,name:'Empty',status:'vacant'});
  await createRecord(db,'tenancies',{property_id:home.id,rent:1400,rent_frequency:'monthly',start_on:'2026-10-01',rent_due_day:1});
  await createRecord(db,'tenancies',{property_id:vacant.id,rent:990,status:'ended',start_on:'2025-01-01',ended_on:'2026-12-20'});
  await db.query("INSERT INTO freeagent_connections(entity_id,environment,access_token,refresh_token,expires_at,last_sync_at) VALUES($1,'sandbox','x','y',now(),$2)",[entity.id,day]);
  await saveMapping(db,entity.id,'Rent','cat-url');
  for(const [id,amount,category,url,flow,source] of [
    ['rent',1450,'Lettings','cat-url','income','freeagent'],['refund',-50,'Lettings','cat-url','income','freeagent'],
    ['cost',-140,'Fee','fee-url','cost','freeagent'],['extra',1180,'Rent','other-url','income','freeagent'],
    ['local',1400,'Rent',null,'income','rent_ledger']])
    await db.query(`INSERT INTO ledger_lines(id,entity_id,property_id,date,amount,category,fa_category_url,flow,source,external_ref,capital_or_revenue)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$1,'revenue')`,[id,entity.id,home.id,day,amount,category,url,flow,source]);
});
afterAll(async()=>db.close());
it('counts signed gross rent once, ignoring local copies, net payouts and costs',async()=>{
  const result=await rentPosition(db,{ids:[entity.id],day});
  expect(result).toMatchObject({expected:1400,received:1400});
  expect(result.rows.find(r=>r.property_id===home.id)).toMatchObject({status:'Received',review:false});
  expect(result.rows.find(r=>r.property_id===vacant.id)).toMatchObject({status:'Vacant',expected:0});
  expect((await rentPosition(db,{ids:[],day})).rows).toEqual([]);
  expect((await rentPosition(db,{ids:[entity.id],day,propertyId:vacant.id})).received).toBe(0);
});
it('distinguishes uncertain data, grace, part payments and genuine shortfalls',()=>{
  const base={day,due:'2027-01-01',expected:100,received:0,tolerance:1,grace:5};
  expect(compareRent(base)).toBe('Overdue');
  expect(compareRent({...base,uncertain:true})).toBe('Check data');
  expect(compareRent({...base,received:30})).toBe('Part paid');
  expect(compareRent({...base,received:200})).toBe('Check period');
  expect(compareRent({...base,day:'2027-01-06'})).toBe('Due');
});

it('only permits unchanged, whole non-VAT expenses',()=>{
  const local={external_url:'url',dated_on:day,amount:-10,description:'Cleaner'};
  const remote={...local,url:'url',unexplained_amount:-10};
  const test=(changes={},parts=[],vat='Not Registered')=>exactExpense(local,{...remote,...changes},parts,
    {sales_tax_registration_status:vat},{kind:'expense',description:'Cleaning'});
  expect(test()).toBe(true);
  for(const change of [{amount:-20},{is_locked:true},{description:'Other'},{unexplained_amount:-5}]) expect(test(change)).toBe(false);
  expect(test({},[{}])).toBe(false);
  expect(test({},[],'Registered')).toBe(false);
});

it('skips duplicates and never retries a failed automatic write',async()=>{
  await db.query("INSERT INTO bank_accounts(id,entity_id,name) VALUES('bank-rule',$1,'Bank')",[entity.id]);
  await db.query("INSERT INTO freeagent_expense_rules(id,entity_id,bank_account_id,description,amount,category_url) VALUES('rule',$1,'bank-rule','Cleaner',-10,'cat-url')",[entity.id]);
  const ids=['one','two','three'];
  for(const id of ids) await db.query("INSERT INTO bank_transactions(id,entity_id,bank_account_id,description,amount,unexplained_amount,dated_on) VALUES($1,$2,'bank-rule','Cleaner',-10,-10,current_date+$3::int)",[id,entity.id,id==='one'?1:2]);
  const offline=async()=>{throw new Error('offline')};
  for(let i=0;i<2;i++) await applyExpenseRules(db,{},entity.id,ids,offline);
  expect((await db.query('SELECT transaction_id,result FROM freeagent_rule_attempts')).rows).toEqual([{transaction_id:'one',result:'review'}]);
});

it('separates operating expenses from refunds and only shows confirmed balance history',async()=>{
 const query={entityIds:[entity.id],from:'2027-01-01',to:day,detail:'overview'};
 await db.query("INSERT INTO bank_accounts(id,entity_id,name) VALUES('bank-history',$1,'History')",[entity.id]);
 const overview=await booksReport(db,query);
 expect((await booksReport(db,{...query,propertyId:vacant.id})).spend).toEqual([]);
 expect(overview.spend).toEqual([{category:'Fee',value:140}]);
 expect(overview.history).toEqual([]);
 await db.query("UPDATE bank_accounts SET currency='GBP',current_balance=CASE WHEN id='bank-history' THEN 2000 ELSE 0 END WHERE entity_id=$1",[entity.id]);
 await db.query("UPDATE freeagent_connections SET books_from=current_date-365 WHERE entity_id=$1",[entity.id]);
 expect((await booksReport(db,query)).history.at(-1)?.actual).toBe(2000);
});

it('stages feedback only once and preserves owner decisions',async()=>{
 const {recordReleases}=await import('../src/domain/feedbackReleases.js');
 await db.query("INSERT INTO feedback(id,number,page,body,status) VALUES ('first',333,'#/','first','open'),('second',334,'#/','second','done')");
 const releases=[{number:42,mergedAt:'2099-01-01',feedback:[333,334]}];
 const states=async()=>(await db.query("SELECT status FROM feedback WHERE number IN(333,334) ORDER BY number")).rows.map(r=>r.status);
 await recordReleases(db,releases);
 expect(await states()).toEqual(['uat','done']);
 await db.query("UPDATE feedback SET status='open' WHERE number=333");
 await recordReleases(db,releases);
 expect(await states()).toEqual(['open','done']);
});
