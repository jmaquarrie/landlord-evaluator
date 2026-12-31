import {historyType,historyTypes,activityTypes} from '../../../src/lib/activityTypes.js';
import {RESOURCES} from './resources.js';
import {audit} from './audit.js';
import {badRequest,notFound} from './errors.js';
import {isDeepStrictEqual} from 'node:util';

// All callers are owner-only. Never include recordings, transcripts, raw configurations or credentials.
export async function activityTarget(db,value,id) {
  const type = historyType(value) || (typeof value==='string' && Object.hasOwn(RESOURCES,value) ? value : null);
  if (!type || typeof id!=='string' || !id.trim()) throw badRequest('Select a supported record and ID.');
  const path = activityTypes[type] || historyTypes[type] || type;
  if (type === 'whatsapp') {
    const { rows } = await db.query('SELECT id FROM whatsapp_messages WHERE thread_phone=$1 LIMIT 1', [id]);
    if (!rows.length) throw notFound('Thread not found.');
    return {type,path:'whatsapp_threads',id};
  }
  const table = {sms:'vapi_sms',email:'emails',call:'call_records',recipe_run:'recipe_runs',recipe:'recipes',
    candidate:'deal_candidates',statement:'statements',attachment:'attachments',approval:'approvals'}[type] || RESOURCES[path].table;
  const {rows} = await db.query('SELECT id FROM '+table+' WHERE id=$1',[id]);
  if (!rows.length) throw notFound('Record not found.');
  return {type,path,id};
}

export async function appendActivity(db,{type,id,text},actor) {
  const target=await activityTarget(db,type,id);
  if (typeof text!=='string' || !text.trim() || text.length>4000) throw badRequest('Enter a note of up to 4,000 characters.');
  await audit(db,{actor,action:'note',recordType:target.path,recordId:id,after:{text:text.trim()}});
  return {status:'logged',type:target.type,id};
}

export async function recordCalls(db,type,id,limit=10,completedOnly=false) {
  const {rows}=await db.query(`
    SELECT c.id,c.started_at AS at,c.direction,c.duration_sec,c.status,c.summary,c.action_items,
           c.provider,c.run_id,c.contact_id,c.property_id,(c.recording_url IS NOT NULL) AS recorded
    FROM call_records c LEFT JOIN recipe_runs r ON r.id=c.run_id
    WHERE NOT coalesce(r.dry_run,false) AND c.provider<>'mock' AND (NOT $4::boolean OR c.status='completed')
      AND ((r.record_type=$1 AND r.record_id=$2)
        OR ($1='contact' AND c.contact_id=$2) OR ($1='property' AND c.property_id=$2) OR ($1='deal' AND c.deal_id=$2)
        OR ($1='call' AND c.id=$2)
        OR ($1='recipe' AND r.recipe_id=$2) OR ($1='recipe_run' AND r.id=$2)
        OR ($1='deal' AND EXISTS (SELECT 1 FROM recipe_audit_events a WHERE a.type='call.one_shot_placed'
            AND a.detail->>'dealId'=$2 AND a.detail->>'callId'=c.id)))
    ORDER BY c.started_at DESC,c.id DESC LIMIT $3`,[type,id,limit,completedOnly]);
  return rows;
}

function changedFields(before,after) {
  if (!before || !after) return [];
  return Object.keys(after).filter(k=>!['updated_at','created_at'].includes(k) && !isDeepStrictEqual(before[k],after[k]))
    .flatMap(k=>['custom','data'].includes(k) && before[k] && after[k]
      ? [...new Set([...Object.keys(before[k]),...Object.keys(after[k])])].filter(x=>!isDeepStrictEqual(before[k][x],after[k][x])).map(x=>k+'.'+x)
      : [k]).slice(0,25);
}

export async function recordActivity(db,{type:value,id,limit=20}) {
  const {type,path}=await activityTarget(db,value,id);
  if (!Number.isInteger(limit) || limit<1 || limit>100) throw badRequest('Use a limit between 1 and 100.');
  const args=[type,id,limit];
  const [edits,calls,recipes,runs,logs,manual]=await Promise.all([
    db.query('SELECT at,actor,action,before,after FROM audit_log WHERE record_type=ANY($1::text[]) AND record_id=$2 ORDER BY id DESC LIMIT $3',[[path,type],id,limit]),
    recordCalls(db,type,id,limit),
    db.query(`SELECT at,actor,type,detail FROM recipe_audit_events
      WHERE type IN ('recipe.created','recipe.updated','recipe.deleted')
        AND ((detail->>'recordType'=$1 AND detail->>'recordId'=$2) OR ($1='recipe' AND detail->>'recipeId'=$2)) ORDER BY at DESC LIMIT $3`,args),
    db.query(`SELECT r.id,r.started_at,r.created_by,r.one_shot,r.status,r.recipe_version,v.snapshot->>'name' AS name
      FROM recipe_runs r LEFT JOIN recipe_versions v ON v.recipe_id=r.recipe_id AND v.version=r.recipe_version
      WHERE ((r.record_type=$1 AND r.record_id=$2) OR ($1='recipe' AND r.recipe_id=$2)) AND NOT r.dry_run ORDER BY r.started_at DESC LIMIT $3`,args),
    db.query(`SELECT a.at,a.actor,a.detail,a.run_id FROM recipe_audit_events a JOIN recipe_runs r ON r.id=a.run_id
      WHERE r.record_type=$1 AND r.record_id=$2 AND NOT r.dry_run AND a.type IN ('property.logged','record.logged')
      ORDER BY a.at DESC LIMIT $3`,args),
    ['contact','deal','property'].includes(type) ? db.query(`SELECT happened_at AS at,created_by AS actor,
      kind,summary FROM contact_activities WHERE ${type}_id=$1 ORDER BY happened_at DESC LIMIT $2`,[id,limit]) : {rows:[]},
  ]);
  return [
    ...manual.rows.map(m=>({kind:'Logged '+m.kind,at:m.at,actor:m.actor,text:m.summary})),
    ...edits.rows.map(e=>({at:e.at,actor:e.actor,kind:e.action,fields:changedFields(e.before,e.after),
      ...(e.action==='note' ? {text:e.after?.text} : {})})),
    ...calls.map(c=>({kind:'call',...c})),
    ...recipes.rows.map(e=>({at:e.at,actor:e.actor,kind:e.type,name:e.detail.name,version:e.detail.version,
      recipe_id:e.detail.recipeId,one_shot:e.detail.oneShot})),
    ...runs.rows.map(r=>({kind:'run',at:r.started_at,actor:r.created_by,run_id:r.id,name:r.name,one_shot:r.one_shot,
      status:r.status,version:r.recipe_version})),
    ...logs.rows.map(l=>({kind:'recipe note',at:l.at,actor:l.actor,run_id:l.run_id,text:l.detail.text})),
  ].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,limit);
}
