import {setting} from './settings.js';
import {audit} from './audit.js';

// Explicit per-column opt-in. Never infer a deletion date from the last edit.
export function filesExpired(deal,meta,now) {
  const rule=meta?.[deal.stage];
  if(rule?.closed!==true || rule?.deleteFilesAfter14Days!==true) return false;
  const changes=deal.data?.decisions;
  const last=Array.isArray(changes) ? changes.at(-1) : null;
  if(last && last.to!==deal.stage) return false;
  const since=Date.parse(last ? last.at : deal.data?.createdAt);
  return Number.isFinite(since) && now-since>=14*86400000;
}

export async function cleanClosedFiles(db,storage,now=Date.now()) {
  const meta=await setting(db,'deal_stage_meta');
  const stages=Object.keys(meta || {}).filter(s=>meta[s]?.closed && meta[s]?.deleteFilesAfter14Days);
  if(!stages.length) return;
  const {rows}=await db.query(`SELECT DISTINCT d.id FROM deals d JOIN attachments a
    ON a.record_type='deal' AND a.record_id=d.id WHERE d.stage=ANY($1::text[])`,[stages]);
  for(const {id} of rows) {
    const removed=await db.transaction(async tx=>{
      const deal=(await tx.query('SELECT stage,data FROM deals WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!deal || !filesExpired(deal,meta,now)) return [];
      const {rows:files}=await tx.query("DELETE FROM attachments WHERE record_type='deal' AND record_id=$1 RETURNING *",[id]);
      for(const file of files) await audit(tx,{actor:'scheduler',action:'detach',recordType:'deal',recordId:id,
        before:{id:file.id,filename:file.filename},after:{reason:'Closed stage retention'}});
      return files;
    });
    for(const file of removed) await storage.remove(file);
  }
}
