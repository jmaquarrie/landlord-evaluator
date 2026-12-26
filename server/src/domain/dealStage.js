import { dealStages } from '../../../src/lib/defaults.js';
import { isStageProgression } from '../../../src/lib/recipeEnrolment.js';
import { audit } from './audit.js';
import { setting } from './settings.js';

// Await the event on the same connection as the edit. A later rollback also removes the run.
// The audit id identifies a transition, including a genuine return to a previously visited stage.
export async function recordDealEdit(db, actor, before, after, { importing = false, sourceRecipeId = null } = {}) {
  const revision = await audit(db, {actor, action:'update', recordType:'deals', recordId:after.id, before, after});
  if (importing || before.stage === after.stage) return;
  const appSettings = (await setting(db, 'assumptions').catch(() => null)) || (await setting(db, 'app').catch(() => null)) || {};
  const progressed = isStageProgression(before.stage, after.stage, dealStages(appSettings));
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
