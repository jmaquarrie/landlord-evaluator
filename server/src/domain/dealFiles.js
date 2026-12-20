import {setting} from './settings.js';
import {audit} from './audit.js';

import {isLossStage, lossStages} from '../../../src/lib/dealRetention.js';

export function filesExpired(deal, meta, now) {
  const rule = meta?.[deal.stage];
  if (!isLossStage(deal.stage) || rule?.won || rule?.closed === false) return false;
  if (deal.property_id || deal.data?.propertyId || deal.purchased) return false;
  const changes = deal.data?.decisions ?? [];
  if (!Array.isArray(changes)) return false;
  const won = stage => stage === 'Refinanced' || meta?.[stage]?.won;
  if (changes.some(change => !change || won(change.from) || won(change.to))) return false;
  const last = changes.at(-1);
  if (last && last.to !== deal.stage) return false;
  // For legacy deals without history, allow a full grace period after the last edit.
  const since = Date.parse(last ? last.at : deal.updated_at);
  return Number.isFinite(since) && now - since >= 14 * 86400000;
}

export async function cleanClosedFiles(db,storage,now=Date.now()) {
  const {rows}=await db.query(`SELECT DISTINCT d.id FROM deals d JOIN attachments a
    ON a.record_type='deal' AND a.record_id=d.id WHERE lower(trim(d.stage))=ANY($1::text[])`,[lossStages]);
  for(const {id} of rows) {
    const removed=await db.transaction(async tx=>{
      const deal = (await tx.query(`SELECT stage,data,property_id,updated_at,
        EXISTS(SELECT 1 FROM projects WHERE (deal_id=deals.id OR id=deals.data->>'projectId')
          AND property_id IS NOT NULL) AS purchased
        FROM deals WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      const meta = await setting(tx, 'deal_stage_meta');
      if(!deal || !filesExpired(deal,meta,now)) return [];
      const {rows:files}=await tx.query("DELETE FROM attachments WHERE record_type='deal' AND record_id=$1 RETURNING *",[id]);
      for(const file of files) await audit(tx,{actor:'scheduler',action:'detach',recordType:'deal',recordId:id,
        before:{id:file.id,filename:file.filename},after:{reason:'Lost or dropped for 14 days'}});
      return files;
    });
    for(const file of removed) await storage.remove(file);
  }
}
