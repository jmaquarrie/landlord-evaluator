// The owner's Hermes connector can inspect this catalogue and propose changes.
// SQL names come only from the registry. Never expose arbitrary routes or raw JSON writes.
import { linkEmail } from './recordEmails.js';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {FULL_ACCESS} from './access.js';
import {badRequest, conflict} from './errors.js';
import {getRecord, resource, createRecord, updateRecord} from './records.js';
import {updateProjectTask} from './purchases.js';
import {newDeal} from '../../../src/lib/newDeal.js';
import {newId} from './ids.js';

// [label, editable fields, additional creation fields, safe data keys, additional required fields]
const catalogue = {
  contacts: ['contact','name kind company company_id email phone trades tags notes preferred_channel follow_up_days next_follow_up_on'],
  companies: ['company','name kind website email phone address notes tags'],
  projects: ['project','name stage','entity_id property_id','description startOn','entity_id'],
  tasks: ['task','name stage description owner_contact_id due_on priority work_state tags parent_id depends_on checklist done_at','project_id'],
  properties: ['property','name address postcode uprn nation tenure strategy letting_agent_id property_type beds bathrooms receptions floor_area furnishing parking outside_space council_tax_band','entity_id acquired_on'],
  entities: ['entity','name notes company_number accounts_due confirmation_due','kind'],
  people: ['person','name email phone notes'],
  deals: ['deal','','','address postcode askingPrice beds baths notes agent agentName agentPhone agentEmail agentAddress','address'],
  viewings: ['viewing','title address postcode scheduled_for end_at notes contact_id company_id','deal_id property_id'],
  compliance: ['compliance check','last_done next_due status notes','property_id rule_key'],
  tenancies: ['tenancy','tenants start_on fixed_term_end rent rent_frequency rent_due_day deposit deposit_scheme agent_contact_id notes','property_id'],
  loans: ['loan','lender product balance rate rate_type fixed_until term_end notes monthly_payment','entity_id property_id','','entity_id'],
  insurance: ['insurance policy','insurer policy_number renews_on sum_insured rebuild_cost premium notes','entity_id property_id','','entity_id'],
  'property-visits': ['visit','visited_on notes','property_id'],
  'service-charges': ['service charge','charged_by kind reference amount period_from period_to due_on paid_on notes','property_id'],
  valuations: ['valuation','valued_on amount source notes','property_id'],
  'lived-in-periods': ['time lived there','moved_in moved_out notes','property_id person_id'],
  goals: ['goal','label target start_value start_on target_on notes','entity_id metric'],
  'project-budget': ['budget line','category description amount capital_or_revenue','project_id'],
  'rent-comparables': ['rent comparable','address postcode beds property_type rent_monthly seen_on notes'],
  'contact-activities': ['contact activity','summary happened_at','contact_id kind direction deal_id property_id'],
  feedback: ['enhancement','body','page page_title route'],
};
const links = {
  project_id:'projects', parent_id:'tasks', owner_contact_id:'contacts', company_id:'companies',
  contact_id:'contacts', agent_contact_id:'contacts', letting_agent_id:'contacts',
  entity_id:'entities', property_id:'properties', deal_id:'deals',
};
const split = s => s ? s.split(' ') : [];
const values = o => Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined));
const select = (row, keys) => values(Object.fromEntries(keys.map(k=>[k,row[k]])));
const revision = row => createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0,24);
const isObject = o => o && typeof o === 'object' && !Array.isArray(o);

function definition(type) {
  if (typeof type !== 'string' || !Object.hasOwn(catalogue,type)) throw badRequest('Choose a supported record type.');
  const [label,edit,extra,data,required] = catalogue[type];
  const r = resource(type);
  const update = [...split(edit),...split(data),...(r.custom ? ['custom'] : [])];
  if (r.columns?.includes('priority') && !update.includes('priority')) update.push('priority');
  const create = [...update,...split(extra)];
  return {type,label,r,update,create,data:split(data),required:[...new Set([...(r.required || []),...split(required)])]};
}

function pathFor(type,row) {
  const id = encodeURIComponent(row.id);
  const paths = {
    tasks:'#/tasks/'+encodeURIComponent(row.project_id)+'/'+id,
    viewings:'#/calendar/'+id, feedback:'#/settings/enhancements', goals:'#/growth',
    'project-budget':'#/project/'+encodeURIComponent(row.project_id),
    'contact-activities':'#/contact/'+encodeURIComponent(row.contact_id),
    'rent-comparables':'#/rents', people:'#/portfolio',
  };
  if (paths[type]) return paths[type];
  if (['contacts','companies','projects','entities','properties','deals'].includes(type))
    return '#/'+catalogue[type][0]+'/'+id;
  return row.property_id ? '#/property/'+encodeURIComponent(row.property_id) : '#/portfolio';
}

function describe(def,row) {
  const fields = {...select(row,def.create),...select(row.data || {},def.data)};
  const label = fields.name || fields.title || fields.address || fields.label || fields.lender ||
    fields.insurer || fields.charged_by || fields.rule_key || fields.category || fields.summary || fields.body || def.label;
  return {id:row.id,label:String(label).slice(0,160),path:pathFor(def.type,row),revision:revision(row),fields};
}

/** A record's name and page: { id, label, path }. */
export function describeRecord(type,row) {
  const {id,label,path} = describe(definition(type),row);
  return {id,label,path,kind:definition(type).label};
}

async function active(db,def,id,lock=false) {
  if (typeof id!=='string' || !id.trim() || id.length>80) throw badRequest('Provide an exact record ID.');
  if (lock) await db.query('SELECT id FROM '+def.r.table+' WHERE id=$1 FOR UPDATE',[id]);
  const row = await getRecord(db,def.type,id);
  if (row.deleted_at || row.archived_at) throw badRequest('Choose an active record.');
  return row;
}

export async function inspectRecords(db,{type,id,query,filters={},limit=8,offset=0}) {
  if (type===undefined) return {types:Object.keys(catalogue)};
  const def = definition(type);
  const {r,create,update,required} = def;
  const result = {type,create,update,required,links:select(links,create)};
  if(update.includes('priority')) result.options={priority:['urgent','high','normal','low']};
  if (type==='tasks') result.options = {priority:['urgent','high','normal','low'],work_state:['todo','active','waiting'],done_at:'ISO timestamp or null to reopen'};
  if (r.custom) result.custom = (await db.query(
    'SELECT key,label,type,options,required FROM field_definitions WHERE record_type=$1 AND NOT archived ORDER BY position',[r.custom])).rows;
  if (id!==undefined) return {...result,record:describe(def,await active(db,def,id))};
  if (!isObject(filters) || !Number.isInteger(limit) || limit<1 || limit>20 || !Number.isInteger(offset) || offset<0)
    throw badRequest('Use a filter object and a limit from 1 to 20.');
  const args = [], where = [];
  if (r.softDelete) where.push('deleted_at IS NULL');
  if (type==='entities') where.push('archived_at IS NULL');
  for (const [key,value] of Object.entries(filters)) {
    if (!create.includes(key) || !Object.hasOwn(links,key) || typeof value!=='string') throw badRequest('Filter by a listed link ID.');
    where.push(key+'=$'+args.push(value));
  }
  if (query!==undefined && query!=='') {
    if (typeof query!=='string' || query.length>200) throw badRequest('Use a short search phrase.');
    const index = args.push(query.trim());
    const columns = create.filter(k=>k!=='custom').map(k=>def.data.includes(k) ? "data->>'"+k+"'" : k+'::text');
    where.push('('+columns.map(c=>'strpos(lower('+c+'),lower($'+index+'))>0').join(' OR ')+')');
  }
  const sql = 'SELECT * FROM '+r.table+(where.length?' WHERE '+where.join(' AND '):'')+
    ' ORDER BY id LIMIT $'+args.push(limit+1)+' OFFSET $'+args.push(offset);
  const {rows} = await db.query(sql,args);
  result.matches = rows.slice(0,limit).map(row=>{
    const item = describe(def,row);
    item.fields = select(item.fields,[...Object.keys(links),'email','postcode','due_on','scheduled_for','target_on','valued_on','done_at','priority','work_state']);
    return item;
  });
  if (rows.length>limit) result.nextOffset = offset+limit;
  return result;
}

/** Record types and the word for one of them, such as contacts: 'contact'. */
export const recordLabel = type => definition(type).label;
export const recordRevision = async (db,type,id) => describe(definition(type),await getRecord(db,type,id)).revision;

/** Active records with the same name, email or phone, so asking twice doesn't add someone twice. */
export async function similarRecords(db,type,fields) {
  const {r,create,label} = definition(type);
  const where = [], args = [];
  const same = (key,sql) => { if (create.includes(key) && typeof fields[key]==='string' && fields[key].trim()) where.push(sql('$'+args.push(fields[key].trim()))); };
  const exact = key => same(key,p=>'lower(trim('+key+'))=lower('+p+')');
  exact('name'); exact('title');
  if (type==='contacts' || type==='companies') {
    exact('email');
    same('phone',p=>"length(regexp_replace("+p+",'\\D','','g'))>6 AND right(regexp_replace(phone,'\\D','','g'),10)=right(regexp_replace("+p+",'\\D','','g'),10)");
  }
  if (type==='properties') exact('address');
  if (!where.length) return [];
  const parent = ['project_id','deal_id'].find(k=>create.includes(k) && fields[k]);
  const scope = [r.softDelete ? 'deleted_at IS NULL' : '', parent ? parent+'=$'+args.push(fields[parent]) : '',
    type==='projects' && fields.entity_id ? 'entity_id=$'+args.push(fields.entity_id) : ''].filter(Boolean);
  const {rows} = await db.query('SELECT * FROM '+r.table+' WHERE ('+where.join(' OR ')+')'+(scope.length?' AND '+scope.join(' AND '):'')+' ORDER BY id LIMIT 5',args);
  return rows.map(row=>{ const d=describe(definition(type),row); return {type:label,id:d.id,label:d.label,path:d.path,email:row.email,phone:row.phone}; });
}

/** Make a change the owner asked for, through the same checks a reviewed proposal gets. */
export async function changeRecord(tx,{type,id,fields,expected,emailId},actor) {
  const a = {kind:'other',executor:'app',record_id:id,payload:{operation:id?'update':'create',type,fields,...(!id && emailId ? {emailId} : {}),
    expected:id ? expected || describe(definition(type),await active(tx,definition(type),id,true)).revision : undefined}};
  const proposal = await prepareRecordChange(tx,a);
  const payload = JSON.parse(JSON.stringify(proposal.payload));
  const saved = await prepareRecordChange(tx,{...a,payload},true,actor);
  const record = describe(definition(type),await getRecord(tx,type,saved.id));
  return {type,id:saved.id,label:record.label,path:record.path,revision:record.revision,changes:payload.changes,references:payload.references};
}

/** The proposed values the owner may correct in the Action window, and those shown for reference. */
export async function changeFields(db,a) {
  const {type,fields,operation,references,changes=[]} = a.payload;
  const def = definition(type);
  const out = [], fixed = [];
  const name = key => { const s = key.replace(/_(id|on)$/,'').replaceAll('_',' ').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase(); return s[0].toUpperCase()+s.slice(1); };
  const was = key => operation==='update' ? changes.find(c=>c.field===key)?.from : null;
  for (const [key,value] of Object.entries(fields)) {
    const from = was(key);
    const field = {key,label:name(key),value,required:def.required.includes(key),help:operation==='update' && !links[key] ? 'Now: '+(from===null || from===undefined || from==='' ? 'empty' : String(from).slice(0,200)) : ''};
    if (links[key]) {
      const r = resource(links[key]);
      if (!r.columns.includes('name')) { fixed.push([name(key),references?.[key]?.name || value]); continue; }
      const where = [r.softDelete && 'deleted_at IS NULL', links[key]==='entities' && 'archived_at IS NULL'].filter(Boolean);
      const {rows} = await db.query('SELECT id AS value, name AS label FROM '+r.table+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY name LIMIT 2000');
      out.push({...field,type:'select',value:value ?? '',options:[...(field.required ? [] : [{value:'',label:'None'}]),...rows]});
    } else if (typeof value==='number') out.push({...field,type:'number'});
    else if (typeof value==='string') out.push({...field,type:/^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : value.length>80 ? 'long' : 'text'});
    else fixed.push([name(key),Array.isArray(value) ? value.map(v=>typeof v==='object' ? v?.text || v?.name || JSON.stringify(v) : v).join(', ') : value && typeof value==='object'
      ? Object.entries(value).map(([k,v])=>name(k)+': '+v).join(', ') : value===null ? 'Cleared' : value]);
  }
  // An emptied box clears a column. The deal's own notes are text, so they stay text.
  return {fields:out,fixed,back:(f,v)=>v==='' && !def.data.includes(f.key) ? null : v};
}

async function write(tx,def,prior,fields,actor) {
  const body = {...fields};
  const data = select(fields,def.data);
  if (Object.keys(data).length) {
    for (const k of def.data) delete body[k];
    body.data = {...prior?.data,...data};
  }
  const opts = {access:{...FULL_ACCESS,actor}};
  if (!prior) {
    if (def.type==='deals') {
      body.id = newId();
      body.data = newDeal(body.id,body.data);
    }
    return createRecord(tx,def.type,body,opts);
  }
  if (def.type==='tasks') {
    if ('done_at' in fields && ['completion','refi','refi-complete'].includes(prior.data?.key))
      throw badRequest('Confirm purchase and refinance milestones on the project itself.');
    return updateProjectTask(tx,prior.id,body,opts);
  }
  return updateRecord(tx,def.type,prior.id,body,opts);
}

export async function prepareRecordChange(tx,a,apply=false,actor='preview') {
  const {type,operation,fields,expected} = a.payload;
  const def = definition(type);
  const editing = operation==='update';
  if (a.kind!=='other' || a.executor!=='app' || (!editing && operation!=='create') ||
      editing!==Boolean(a.record_id) || !isObject(fields) || !Object.keys(fields).length || JSON.stringify(fields).length>8000)
    throw badRequest('Choose create or update and supply the changed fields.');
  const keys = Object.keys(fields);
  for (const key of keys) {
    if (!def[operation].includes(key)) throw badRequest('Unsupported field: '+key);
    if (key==='startOn' && (!/^\d{4}-\d{2}-\d{2}$/.test(fields[key]) || !Number.isFinite(Date.parse(fields[key])) ||
        new Date(fields[key]).toISOString().slice(0,10)!==fields[key])) throw badRequest('Choose a valid project start date.');
    if (isObject(fields[key]) && key!=='custom') throw badRequest('Unexpected object for '+key);
    if (Array.isArray(fields[key]) && !def.r.arrays?.includes(key) && key!=='checklist') throw badRequest('Unexpected list for '+key);
    if (key==='custom' && (!isObject(fields.custom) || !Object.keys(fields.custom).length)) throw badRequest('Supply custom field keys.');
    if (def.data.includes(key) && typeof fields[key]!==(['askingPrice','beds','baths'].includes(key)?'number':'string'))
      throw badRequest('Check the value for '+key);
  }
  for (const k of def.required) {
    if ((!editing || keys.includes(k)) && (fields[k]==null || !String(fields[k]).trim())) throw badRequest(k+' is required');
  }
  const prior = editing ? await active(tx,def,a.record_id,true) : null;
  if (editing && expected!==revision(prior)) throw conflict('The record changed. Read it again and request a fresh proposal.');
  const previous = prior ? describe(def,prior) : null;
  const references = {};
  const combined = {...prior,...fields};
  for (const [key,target] of Object.entries(links)) {
    if (!def.create.includes(key) || !combined[key]) continue;
    const linked = definition(target);
    const row = await active(tx,linked,combined[key],true);
    references[key] = {id:row.id,name:describe(linked,row).label,entity:row.entity_id || null};
  }
  if (apply && !isDeepStrictEqual(references,a.payload.references)) throw conflict('A linked record changed. Request a new proposal.');
  // Validate against the same DB constraints and ownership rules as a form submission.
  // Roll back the preview, including its audit entries, before queuing the proposal.
  if (!apply) await tx.query('SAVEPOINT agent_preview');
  const saved = await write(tx,def,prior,fields,actor);
  const emailId = editing ? null : a.payload.emailId || null;
  if (emailId) await linkEmail(tx,{type,id:saved.id,emailId});
  if (!apply) {
    await tx.query('ROLLBACK TO SAVEPOINT agent_preview');
    await tx.query('RELEASE SAVEPOINT agent_preview');
  }
  const after = describe(def,saved);
  const changes = keys.flatMap(key=>key==='custom'
    ? Object.keys(fields.custom).map(k=>({field:'custom.'+k,from:previous?.fields.custom?.[k]??null,to:after.fields.custom[k]??null}))
    : [{field:key,from:previous?.fields[key]??null,to:after.fields[key]??null}]);
  if (editing && changes.every(c=>isDeepStrictEqual(c.from,c.to))) throw conflict('Those values are already in place.');
  if (apply) {
    // JSONB stores timestamps as ISO strings, while pg may return Date objects.
    const normalised = JSON.parse(JSON.stringify(changes));
    const ordered = list => [...list].sort((x,y)=>x.field.localeCompare(y.field));
    if (!isDeepStrictEqual(ordered(normalised),ordered(a.payload.changes))) throw conflict('The preview changed. Request a new proposal.');
    return {id:saved.id,path:after.path,type};
  }
  const title = (editing?'Update ':'Create ')+def.label+' · '+(previous || after).label;
  const summary = [...Object.entries(references).map(([k,ref])=>k+' · '+ref.name),
    ...changes.map(c=>c.field+' '+(editing?JSON.stringify(c.from)+' → ':'')+JSON.stringify(c.to))].join('\n');
  if (summary.length>3000) throw badRequest('Split this into smaller changes for review.');
  return {kind:'other',executor:'app',title,summary,record_type:def.label,record_id:prior?.id,
    entity_id:saved.entity_id || references.project_id?.entity || references.property_id?.entity || null,
    payload:{action:'record_change',operation,type,fields,expected,changes,references,path:previous?.path,...(emailId ? {emailId} : {})}};
}
