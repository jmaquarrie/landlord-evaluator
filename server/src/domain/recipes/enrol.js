// Many records into one recipe at once. Each record gets its own run with its own approvals, so
// enrolling ten contacts never means ten emails go out on one decision.
import { activityType } from '../../../../src/lib/activityTypes.js';
import { ENROL_RECORD_BY_KEY, evaluateEnrolment } from '../../../../src/lib/recipeEnrolment.js';
import { recordOptionLabel } from '../../../../src/lib/recordLabel.js';
import { sequenceProblem } from '../../../../src/lib/sequence.js';
import { badRequest, conflict } from '../errors.js';
import { resource } from '../records.js';
import { loadDealStages } from '../settings.js';
import { sendsWithoutAsking } from './askFirst.js';
import { getRecipe, recordStart, startRun, allowsTarget, targetWarning } from './engine.js';
import { writeRecipeAudit } from './safety.js';
import { canonicalStepType, getByPath } from './validation.js';

export const MAX_ENROL = 100;
const FINISHED = ['completed', 'failed', 'cancelled', 'expired'];
const SHAREABLE = ['text', 'number', 'date', 'url', 'email', 'phone', 'textarea', 'select', undefined, null, ''];
const blank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const REACH = { 'email.send': 'an email address', 'sms.send': 'a phone number', 'call.place': 'a phone number' };

/** What a step would be sent to, when that comes only from the record or its answers. */
function noAddress(recipe, context) {
  const wants = new Set();
  for (const s of recipe.steps || []) {
    const need = REACH[canonicalStepType(s.type)];
    const to = String(s.config?.to || '').trim();
    const path = need && !s.forEach && !s.config?.forEach && to.match(/^\{\{\s*([^}]+?)\s*\}\}$/)?.[1];
    // Earlier steps and "one of several" are only known once the recipe is running.
    if (!path || /^(steps|item|lastCall)\b/.test(path)) continue;
    if (blank(getByPath(context, path))) wants.add(need);
  }
  return [...wants];
}

async function enrolTarget(db, recipeId, recordType, recordIds) {
  const recipe = await getRecipe(db, recipeId);
  if (recipe.is_one_shot && !(recipe.attached_record_ids?.length > 1)) throw badRequest('A one shot runs on one record. Copy it to a recipe to enrol several.');
  if (recipe.agent_key_id) throw conflict('An outside agent built this recipe. Open it, check the steps and save it before enrolling anything.');
  if (recipe.is_example) throw badRequest('This is a sample with made-up contacts. Copy it to My recipes first.');
  if (recipe.enabled === false) throw badRequest('Turn this recipe on before enrolling records.');
  // One press must not become many calls. Emails stop for the owner by themselves, unless a mail address is set to send at once.
  if (sendsWithoutAsking(recipe)) throw badRequest('This recipe contacts someone without asking you first. Add an approval step before it, then enrol records.');
  const type = activityType(recordType);
  if (!type) throw badRequest('Choose what kind of record to enrol.');
  if (!Array.isArray(recordIds) || recordIds.some((id) => typeof id !== 'string' || !id)) throw badRequest('record_ids must be a list of records');
  const ids = [...new Set(recordIds)];
  if (!ids.length) throw badRequest('Choose at least one record.');
  if (ids.length > MAX_ENROL) throw badRequest(`Enrol up to ${MAX_ENROL} records at a time.`);
  if (ids.some((id) => !allowsTarget(recipe, type, id))) throw conflict(targetWarning);
  return { recipe, type, ids };
}

/**
 * Says, for each record, whether it can be enrolled. Nothing is started.
 * status: ready | running (already in this recipe) | missing (needs a detail) | gone
 */
export async function checkEnrol(db, recipeId, { recordType, recordIds, inputs = {} }) {
  const { recipe, type, ids } = await enrolTarget(db, recipeId, recordType, recordIds);
  const { rows } = await db.query(
    `SELECT DISTINCT record_id FROM recipe_runs WHERE recipe_id = $1 AND record_type = $2 AND record_id = ANY($3)
       AND NOT dry_run AND NOT (status = ANY($4))`, [recipe.id, type, ids, FINISHED]);
  const already = new Set(rows.map((r) => r.record_id));
  const questions = (recipe.inputs || []).filter((q) => q?.key);
  const ask = new Map();
  const records = [];
  const { isRecordSuppressed, checkEnrolmentCap } = await import('./hubspotFeatures.js');
  for (const id of ids) {
    const start = await recordStart(db, recipe, { recordType: type, recordId: id, inputs });
    if (!start) { records.push({ id, name: 'No longer there', status: 'gone' }); continue; }
    const row = { id, name: String(recordOptionLabel(type, start.record) || id).slice(0, 200) };
    if (already.has(id)) { records.push({ ...row, status: 'running' }); continue; }
    if (await isRecordSuppressed(db, recipe, type, id)) {
      records.push({ ...row, status: 'missing', reason: 'On a suppression list for this recipe.' });
      continue;
    }
    const cap = await checkEnrolmentCap(db, recipe, type, id);
    if (!cap.allowed) {
      records.push({ ...row, status: 'missing', reason: cap.reason });
      continue;
    }
    const missing = questions.filter((q) => q.required && blank(start.inputs[q.key]));
    for (const q of missing) if (SHAREABLE.includes(q.type)) ask.set(q.key, { key: q.key, label: q.label || q.key, type: q.type || 'text', options: q.options });
    const wants = [...missing.map((q) => q.label || q.key), ...noAddress(recipe, start.context)];
    const problem = !wants.length && sequenceProblem(recipe, start.inputs);
    records.push(wants.length || problem ? { ...row, status: 'missing', reason: problem || `Needs ${[...new Set(wants)].join(', ')}` } : { ...row, status: 'ready' });
  }
  const contacts = recipe.steps.some((s) => ['email.send', 'sms.send', 'call.place'].includes(canonicalStepType(s.type)));
  return { recipe: { id: recipe.id, name: recipe.name, contacts }, record_type: type, records, ask: [...ask.values()], ready: records.filter((r) => r.status === 'ready').length };
}

/** Starts a run for every record that is ready, and says what happened to each one. */
export async function enrolRecords(db, recipeId, { recordType, recordIds, inputs = {} }, { actor = 'owner', now = new Date(), link = null, outside = false } = {}) {
  const checked = await checkEnrol(db, recipeId, { recordType, recordIds, inputs });
  const records = [];
  for (const r of checked.records) {
    if (r.status !== 'ready') { records.push(r); continue; }
    try {
      const run = await db.transaction(async (tx) => {
        // Two people pressing Enrol together must not put a record in twice.
        const recipe = (await tx.query('SELECT * FROM recipes WHERE id = $1 FOR UPDATE', [checked.recipe.id])).rows[0];
        const going = (await tx.query(
          `SELECT 1 FROM recipe_runs WHERE recipe_id = $1 AND record_type = $2 AND record_id = $3 AND NOT dry_run AND NOT (status = ANY($4)) LIMIT 1`,
          [checked.recipe.id, checked.record_type, r.id, FINISHED])).rows[0];
        const start = !going && recipe && await recordStart(tx, recipe, { recordType: checked.record_type, recordId: r.id, inputs });
        return start ? startRun(tx, recipe.id, { inputs: start.inputs, propertyId: start.propertyId, recordType: checked.record_type, recordId: r.id, actor, now, link, outside }) : null;
      });
      records.push(run ? { ...r, status: 'started', run_id: run.id } : { ...r, status: 'running' });
    } catch (err) {
      records.push({ ...r, status: 'failed', reason: err?.message || 'It could not start.' });
    }
  }
  const started = records.filter((r) => r.status === 'started').length;
  await writeRecipeAudit(db, {
    actor, type: 'recipe.enrolled',
    detail: { recipeId: checked.recipe.id, recordType: checked.record_type, chosen: records.length, started },
  });
  return { ...checked, records, started, ready: 0 };
}

/** Preview which existing records match (or are excluded by) HubSpot-style enrolment rules. Starts nothing. */
export async function previewEnrolment(db, { recordType, enrolment = null, filter = null, limit = 100 } = {}) {
  const type = activityType(recordType);
  const meta = type ? ENROL_RECORD_BY_KEY[type] : null;
  if (!type || !meta) throw badRequest('Choose a supported record type to preview.');
  const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const r = resource(meta.path);
  const where = r.softDelete ? 'WHERE deleted_at IS NULL' : '';
  const [{ rows }, stages] = await Promise.all([
    db.query(`SELECT * FROM ${r.table} ${where} LIMIT $1`, [max]),
    loadDealStages(db).catch(() => null),
  ]);

  let matched = 0;
  let excluded = 0;
  const matchedIds = [];
  const sample = [];
  for (const rec of rows) {
    if (filter?.stage && String(rec.stage || '').toLowerCase() !== String(filter.stage).toLowerCase()) continue;
    if (filter?.propertyId && (type === 'property' ? rec.id : rec.property_id) !== filter.propertyId) continue;
    const decision = evaluateEnrolment(enrolment, { record: rec, before: null, stages });
    const label = String(recordOptionLabel(type, rec) || rec.name || rec.title || rec.id).slice(0, 160);
    if (decision.matched) {
      matched += 1;
      matchedIds.push(rec.id);
      if (sample.length < 30) sample.push({ id: rec.id, label, status: 'matched', reason: decision.reason });
    } else if (decision.excluded) {
      excluded += 1;
      if (sample.length < 30) sample.push({ id: rec.id, label, status: 'excluded', reason: decision.reason });
    }
  }
  return {
    record_type: type,
    total: rows.length,
    matched,
    excluded,
    matched_ids: matchedIds.slice(0, MAX_ENROL),
    sample,
    truncated: rows.length >= max,
  };
}
