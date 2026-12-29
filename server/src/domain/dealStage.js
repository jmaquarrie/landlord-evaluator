import { isStageProgression } from '../../../src/lib/recipeEnrolment.js';
import { audit } from './audit.js';
import { loadDealStages } from './settings.js';

// Await the event on the same connection as the edit. A later rollback also removes the run.
// The audit id identifies a transition, including a genuine return to a previously visited stage.
export async function recordDealEdit(db, actor, before, after, { importing = false, sourceRecipeId = null } = {}) {
  const revision = await audit(db, {actor, action:'update', recordType:'deals', recordId:after.id, before, after});
  if (importing || before.stage === after.stage) return;
  const stages = await loadDealStages(db).catch(() => null);
  const progressed = isStageProgression(before.stage, after.stage, stages);
  const payload = {
    recordType: 'deal',
    recordId: after.id,
    stage: after.stage,
    previousStage: before.stage,
    progressed,
    record: after,
    before,
    sourceRecipeId,
    title: after.data?.address || after.address || after.title || after.id,
    propertyId: after.property_id || after.data?.propertyId || null,
  };
  const { emitRecipeEvent } = await import('./recipes/engine.js');
  await emitRecipeEvent(db, 'deal.stage_changed', payload, { dedupeKey: 'deal-stage:' + revision });
  if (progressed) {
    await emitRecipeEvent(db, 'deal.stage_progressed', payload, { dedupeKey: 'deal-progressed:' + revision });
  }
}

// A new deal has no previous stage. Only column attachments should fire here.
export async function enterFirstStage(db, deal, sourceRecipeId=null) {
  const { emitRecipeEvent } = await import('./recipes/engine.js');
  await emitRecipeEvent(db,'deal.stage_entered',{
    sourceRecipeId,recordType:'deal',recordId:deal.id,stage:deal.stage,record:deal,
    title:deal.data?.address || deal.id,propertyId:deal.property_id || deal.data?.propertyId || null,
  },{dedupeKey:'deal-first:'+deal.id});
}
