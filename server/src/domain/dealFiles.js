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
  const failures = [];
  for(const {id} of rows) {
    try {
      await db.transaction(async tx=>{
        const deal = (await tx.query(`SELECT stage,data,property_id,updated_at,
          EXISTS(SELECT 1 FROM projects WHERE (deal_id=deals.id OR id=deals.data->>'projectId')
            AND property_id IS NOT NULL) AS purchased
          FROM deals WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        const meta = await setting(tx, 'deal_stage_meta');
        if(!deal || !filesExpired(deal,meta,now)) return [];
        const {rows:files}=await tx.query(`DELETE FROM attachments a WHERE a.record_type='deal' AND a.record_id=$1
          AND NOT EXISTS (SELECT 1 FROM signing_requests s
            WHERE s.attachment_id=a.id OR s.certificate_attachment_id=a.id) RETURNING a.*`,[id]);
        for (const file of files) {
          await tx.query(`INSERT INTO pending_file_removals(id,storage_key,storage,drive_file_id)
            VALUES ($1,$2,$3,$4)`, [file.id,file.storage_key,file.storage,file.drive_file_id]);
          await audit(tx,{actor:'scheduler',action:'detach',recordType:'deal',recordId:id,
            before:{id:file.id,filename:file.filename},after:{reason:'Lost or dropped for 14 days'}});
        }
      });
    } catch (error) { failures.push(error); }
  }
  // Retry physical deletion even if the last attachment for the deal has been detached.
  const pending = await db.query('SELECT * FROM pending_file_removals ORDER BY attempts,requested_at');
  for (const file of pending.rows) {
    try {
      await storage.remove(file, { strict: true });
      await db.query('DELETE FROM pending_file_removals WHERE id=$1', [file.id]);
    } catch (error) {
      await db.query('UPDATE pending_file_removals SET attempts=attempts+1 WHERE id=$1', [file.id]);
      failures.push(error);
    }
  }
  if (failures.length) throw new globalThis.AggregateError(failures, 'Some lost-deal files need another cleanup attempt');
}
