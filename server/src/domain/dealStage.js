import { audit } from './audit.js';

// Await the event on the same connection as the edit. A later rollback also removes the run.
// The audit id identifies a transition, including a genuine return to a previously visited stage.
export async function recordDealEdit(db, actor, before, after, { importing = false } = {}) {
  const revision = await audit(db, {actor, action:'update', recordType:'deals', recordId:after.id, before, after});
  if (importing || before.stage === after.stage) return;
  const { emitRecipeEvent } = await import('./recipes/engine.js');
  await emitRecipeEvent(db, 'deal.stage_changed', {
    recordType: 'deal', recordId: after.id, stage: after.stage, previousStage: before.stage,
    title: after.data?.address || after.address || after.title || after.id,
    propertyId: after.property_id || after.data?.propertyId || null,
  }, { dedupeKey: 'deal-stage:' + revision });
}
