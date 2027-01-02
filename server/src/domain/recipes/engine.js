import { stageRecipe, searchRecipe } from '../../../../src/lib/recipeStarts.js';
import { calendarDay } from '../../../../src/lib/calendar.js';
import { ENROL_RECORD_BY_KEY } from '../../../../src/lib/recipeEnrolment.js';
import { recordDelivery, replyKind } from '../emailThreads.js';
import { isSequence, sequenceFields, sequenceProblem } from '../../../../src/lib/sequence.js';
import { recordTagFields } from '../../../../src/lib/recipeTags.js';
import { inputsFromRecord, useRecordTags } from '../../../../src/lib/recordInputs.js';
// Recipe CRUD, durable step execution engine, scheduler tick,
// signed approval tokens, inbound event matching, forEach fan-out, and dry-run runner.

import { createHash, randomBytes } from 'node:crypto';
import { chatJson } from '../ai.js';
import { complete, createApproval, decide } from '../approvals.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { researchAgent, resolveAiForFunction } from '../hermes.js';
import { newId } from '../ids.js';
import { certificateCounts } from '../certificates.js';
import { loadDealStages, setting } from '../settings.js';
import {activityType,activityTypes} from '../../../../src/lib/activityTypes.js';
import {recordCalls} from '../activity.js';
import {getRecord} from '../records.js';
import { sendsWithoutAsking } from './askFirst.js';
import { addToTable, readRows, saveWaitReply, stillReading, tablesForStep, writeToTable } from '../dataTables.js';
import { tablesIn } from '../../../../src/lib/dataTables.js';
import { addTask, associateRecord, changeRecord, createLinkedRecord, saveFiles, startAnother } from './recordSteps.js';
import { computeDateWake, computeScheduleWake, isBlackoutDay, nextNonBlackoutDate } from '../../../../src/lib/workflowHelpers.js';
import { checkActiveGoalsForRecord, checkEnrolmentCap, isGoalMet, isRecordSuppressed, markRunGoalMet, sendWebhookStep } from './hubspotFeatures.js';
import { resultFound, resultWanted } from './results.js';
import { evaluateEnrolment, isStageProgression } from '../../../../src/lib/recipeEnrolment.js';
import { isResultWait, RECORD_RELATIONS } from '../../../../src/lib/recipeStarts.js';
import { UNANSWERED, retriesOf, retryHours } from '../../../../src/lib/callRetries.js';
import { MAX_PASSES } from '../../../../src/lib/recipeLimits.js';
import { FINISHED, branchResults, branchesReady, listBranches, openBranches, rootId, startBranches, stopBranches } from './branches.js';
import { coveredStep, finishedDirect, letGo, permitDirect, sendWith } from './sending.js';
import { mayApproveFrom, recipeFingerprint, runOverride } from '../sendGate.js';
import { forbidden } from '../access.js';
import { lookInBackground, sampleResults } from './findOnline.js';
import { answerOf, askAboutEmail, askToChoose, remindQuestions } from './questions.js';
import { processCallEvent, queueCall } from './calls.js';
import { createProviders } from './providers.js';
import {
  buildDisclosure,
  checkPostCallCommitment,
  checkSafetyGate,
  chooseAutoChannel,
  londonLocalToUtcDate,
  londonParts,
  resolveOwnerName,
  writeRecipeAudit,
} from './safety.js';
import {
  canonicalStepType,
  DEFAULT_LIMITS,
  evaluateCondition,
  getByPath,
  resolveTemplates,
  tightenLimits,
  validateRecipe,
} from './validation.js';

const RETRY_BACKOFF_MINUTES = [5, 30, 120];

class SafetyBlockError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.isSafetyBlock = true;
  }
}

function parseDurationMs(spec, defaultMs = 86400000) {
  if (typeof spec === 'number' && Number.isFinite(spec)) return Math.max(0, spec * 1000);
  const str = String(spec || '').trim();
  if (!str) return defaultMs;
  const m = str.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i);
  if (!m) return defaultMs;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[unit] || 86400000;
  return Math.round(n * mult);
}

// --- Recipe CRUD ---

export async function listRecipes(
  db,
  {
    enabled = null,
    isExample = null,
    attachedRecordType = null,
    attachedRecordId = null,
    includeHidden = false,
    isOneShot = null,
  } = {},
) {
  const where = [];
  const params = [];
  if (enabled !== null && enabled !== undefined) {
    params.push(Boolean(enabled));
    where.push(`enabled = $${params.length}`);
  }
  if (isExample !== null && isExample !== undefined) {
    params.push(Boolean(isExample));
    where.push(`is_example = $${params.length}`);
  }
  if (isOneShot !== null && isOneShot !== undefined) {
    // Some one shots are ordinary recipes launched as one: they belong on the One Shots page too.
    where.push(isOneShot
      ? `(is_one_shot OR EXISTS (SELECT 1 FROM recipe_runs o WHERE o.recipe_id=recipes.id AND o.one_shot))`
      : 'NOT is_one_shot');
  }
  if (attachedRecordType) {
    params.push(String(attachedRecordType));
    where.push(`attached_record_type = $${params.length}`);
  }
  if (attachedRecordId) {
    params.push(String(attachedRecordId));
    where.push(`(attached_record_id = $${params.length} OR $${params.length} = ANY(attached_record_ids))`);
  }
  if (!includeHidden) {
    // One in use again is shown again, however old it is.
    where.push(`NOT (is_one_shot = true AND hidden_after IS NOT NULL AND hidden_after < now()
      AND NOT EXISTS (SELECT 1 FROM recipe_runs o WHERE o.recipe_id=recipes.id AND o.started_at > now() - interval '90 days'))`);
  }
  const { rows } = await db.query(
    `SELECT recipes.*, (SELECT jsonb_build_object('id',r.id,'dry_run',r.dry_run,'status',r.status,'started_at',r.started_at)
      FROM recipe_runs r WHERE r.recipe_id=recipes.id AND r.parent_run_id IS NULL
      ORDER BY dry_run,started_at DESC LIMIT 1) AS last_run FROM recipes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${isOneShot ? 'greatest(created_at, (SELECT max(started_at) FROM recipe_runs m WHERE m.recipe_id=recipes.id)) DESC' : 'is_example DESC, name ASC'}`,
    params,
  );
  return rows;
}

export async function getRecipe(db, idOrSlug) {
  const { rows } = await db.query(
    'SELECT * FROM recipes WHERE id = $1 OR slug = $1 LIMIT 1',
    [String(idOrSlug)],
  );
  if (!rows[0]) throw notFound(`Recipe ${idOrSlug} not found`);
  return rows[0];
}

function recipeDetail(recipe) {
  return {recipeId:recipe.id,name:recipe.name,version:recipe.version,oneShot:recipe.is_one_shot,
    recordType:activityType(recipe.attached_record_type),recordId:recipe.attached_record_id};
}

function targetIds(body, type, first) {
  const ids = body.attached_record_ids ?? [];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim()))
    throw badRequest('Choose valid records for this recipe.');
  const selected = [...new Set([first, ...ids].filter(Boolean))];
  if (selected.length > 100) throw badRequest('Choose up to 100 records.');
  if (body.restrict_enrolment && (!activityType(type) || !selected.length))
    throw badRequest('Select at least one record before restricting enrolment.');
  return selected;
}

export function allowsTarget(recipe, type, id) {
  if (!recipe.restrict_enrolment && !recipe.is_one_shot) return true;
  return !!id && activityType(recipe.attached_record_type) === activityType(type) &&
    (recipe.attached_record_ids?.length ? recipe.attached_record_ids.includes(id) : recipe.attached_record_id === id);
}

export const targetWarning = 'This recipe only accepts the records selected in its start settings. Add the record there or turn off restricted enrolment.';

/** agentKeyId marks a recipe built by an outside agent, which stays off until a person saves it. */
export async function createRecipe(db, body, { actor = 'owner', agentKeyId = null, marketplaceSource = null } = {}) {
  const check = validateRecipe(body);
  if (!check.valid) {
    throw badRequest(`Recipe validation failed: ${check.errors.map((e) => e.message).join('; ')}`, check);
  }
  const id = body.id || newId();
  const slug = body.slug || null;
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const limits = tightenLimits(body.limits || {}, {}, globalLimits);
  const isOneShot = Boolean(body.is_one_shot ?? body.isOneShot);
  const attachedRecordType = body.attached_record_type ?? body.attachedRecordType ?? null;
  const attachedRecordId = body.attached_record_id ?? body.attachedRecordId ?? null;
  const hiddenAfter = body.hidden_after ?? body.hiddenAfter ?? (isOneShot ? new Date(Date.now() + 90 * 86400000).toISOString() : null);
  const expiresAt = body.expires_at ?? body.expiresAt ?? null;
  const defaultAiAgent = (body.default_ai_agent ?? body.defaultAiAgent ?? null) || null;

  const folder = String(body.folder || '').trim().slice(0, 80) || null;
  const { rows } = await db.query(
    `INSERT INTO recipes (id, slug, name, description, version, enabled, is_example, is_one_shot, attached_record_type, attached_record_id, hidden_after, expires_at, trigger, inputs, limits, steps, tags, created_by, agent_key_id, marketplace_source, owner_user_id, default_ai_agent, attached_record_ids, restrict_enrolment, folder)
     VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, owner_user_for($17), $20, $21, $22, $23)
     RETURNING *`,
    [
      id,
      slug,
      String(body.name).trim(),
      String(body.description || ''),
      !body.is_example && !marketplaceSource && body.enabled !== false,
      Boolean(body.is_example),
      isOneShot,
      attachedRecordType,
      attachedRecordId,
      hiddenAfter,
      expiresAt,
      JSON.stringify(body.trigger || { kind: 'manual' }),
      JSON.stringify(body.inputs || []),
      JSON.stringify(limits),
      JSON.stringify(body.steps || []),
      Array.isArray(body.tags) ? body.tags : [], actor, agentKeyId, marketplaceSource,
      defaultAiAgent ? String(defaultAiAgent).trim() : null,
      targetIds(body, attachedRecordType, attachedRecordId), body.restrict_enrolment === true, folder,
    ],
  );
  const created = rows[0];
  await db.query(
    `INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ($1, $2, 1, $3)`,
    [newId(), created.id, JSON.stringify(created)],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.created',
    detail: recipeDetail(created),
  });
  return created;
}

/** takeOver: a person has saved it, so a recipe an outside agent built becomes theirs and can run. */
export async function updateRecipe(db, id, body, { actor = 'owner', takeOver = false } = {}) {
  const before = await getRecipe(db, id);
  if (before.is_example) throw conflict('Marketplace examples are read-only. Copy one to My recipes first.');
  const next = {
    ...before,
    ...body,
    id: before.id,
    version: before.version + 1,
  };
  const check = validateRecipe(next);
  if (!check.valid) {
    throw badRequest(`Recipe validation failed: ${check.errors.map((e) => e.message).join('; ')}`, check);
  }
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const limits = tightenLimits(next.limits || {}, {}, globalLimits);
  // Planned waits suspend expiry. Their combined duration does not invalidate a recipe.
  const isOneShot = Boolean(next.is_one_shot ?? next.isOneShot);
  const attachedRecordType = next.attached_record_type !== undefined
    ? next.attached_record_type
    : (next.attachedRecordType !== undefined ? next.attachedRecordType : before.attached_record_type);
  const attachedRecordId = next.attached_record_id !== undefined
    ? next.attached_record_id
    : (next.attachedRecordId !== undefined ? next.attachedRecordId : before.attached_record_id);
  const hiddenAfter = next.hidden_after !== undefined
    ? next.hidden_after
    : (next.hiddenAfter !== undefined ? next.hiddenAfter : before.hidden_after);
  const expiresAt = next.expires_at !== undefined
    ? next.expires_at
    : (next.expiresAt !== undefined ? next.expiresAt : before.expires_at);
  const rawAgent = body.default_ai_agent !== undefined
    ? body.default_ai_agent
    : (body.defaultAiAgent !== undefined ? body.defaultAiAgent : before.default_ai_agent);
  const defaultAiAgent = rawAgent ? String(rawAgent).trim() : null;
  const folder = body.folder !== undefined
    ? (String(body.folder || '').trim().slice(0, 80) || null)
    : (before.folder || null);

  const { rows } = await db.query(
    `UPDATE recipes SET
       slug = $2, name = $3, description = $4, version = $5, enabled = $6,
       is_one_shot = $7, attached_record_type = $8, attached_record_id = $9, hidden_after = $10, expires_at = $11,
       trigger = $12, inputs = $13, limits = $14, steps = $15, tags = $16, updated_at = now(),
       agent_key_id = CASE WHEN $17 THEN NULL ELSE agent_key_id END,
       send_override = CASE WHEN $18 THEN send_override END,
       default_ai_agent = $19, attached_record_ids = $20, restrict_enrolment = $21, folder = $22
     WHERE id = $1 RETURNING *`,
    [
      before.id,
      next.slug ?? null,
      String(next.name).trim(),
      String(next.description || ''),
      next.version,
      next.enabled !== false,
      isOneShot,
      attachedRecordType || null,
      attachedRecordId || null,
      hiddenAfter || null,
      expiresAt || null,
      JSON.stringify(next.trigger || { kind: 'manual' }),
      JSON.stringify(next.inputs || []),
      JSON.stringify(limits),
      JSON.stringify(next.steps || []),
      Array.isArray(next.tags) ? next.tags : [],
      takeOver,
      // "Send without asking me" was accepted for these exact steps, so any change to them cancels it.
      JSON.stringify(before.attached_record_ids) === JSON.stringify(next.attached_record_ids) &&
      before.restrict_enrolment === next.restrict_enrolment && recipeFingerprint(before) === recipeFingerprint({ steps: next.steps, trigger: next.trigger, inputs: next.inputs, attached_record_id: attachedRecordId }),
      defaultAiAgent,
      targetIds({ ...next, attached_record_ids: body.attached_record_ids ??
        (attachedRecordType === before.attached_record_type && attachedRecordId === before.attached_record_id ? before.attached_record_ids : []) },
        attachedRecordType, attachedRecordId), next.restrict_enrolment === true, folder,
    ],
  );
  const updated = rows[0];
  await db.query(
    `INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ($1, $2, $3, $4)`,
    [newId(), updated.id, updated.version, JSON.stringify(updated)],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.updated',
    detail: recipeDetail(updated),
  });
  return updated;
}

export async function deleteRecipe(db, id, { actor = 'owner' } = {}) {
  const before = await getRecipe(db, id);
  if (before.is_example) throw conflict('Marketplace examples are read-only. Copy one to My recipes first.');
  await db.query('DELETE FROM recipes WHERE id = $1', [before.id]);
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.deleted',
    detail: recipeDetail(before),
  });
  return { deleted: true, id: before.id };
}

// --- Run lifecycle ---

/** The attached record under its own name, so a step can say {{contact.name}} or {{company.phone}}. */
function recordTags(recordType, hydrated) {
  if (!hydrated?.record || !recordType) return {};
  const { contact: _nested, ...fields } = hydrated.fields || {};
  const known = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return { [String(recordType).replaceAll('-', '_')]: { ...hydrated.record, ...known } };
}

function applyInputDefaults(recipeInputs, provided) {
  const out = { ...(provided && typeof provided === 'object' ? provided : {}) };
  if (Array.isArray(recipeInputs)) {
    for (const def of recipeInputs) {
      if (def?.key && out[def.key] === undefined && def.default !== undefined) {
        out[def.key] = structuredClone(def.default);
      }
    }
  }
  return out;
}

/** What a recipe's questions can be answered from: the record, and for a property its current letting agent. */
async function answersFrom(db, type, hydrated) {
  if (!hydrated) return null;
  const { contact: _nested, ...fields } = hydrated.fields || {};
  const known = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const out = { ...hydrated.record, ...known };
  // A person's or company's own address and link are not a home's.
  if (['contact', 'company', 'email', 'call'].includes(type)) for (const k of ['url', 'link', 'address']) delete out[k];
  const propertyId = type === 'property' ? hydrated.recordId : hydrated.propertyId;
  if (propertyId) {
    const p = (await db.query('SELECT name, address, postcode, beds, bathrooms, property_type FROM properties WHERE id = $1', [propertyId])).rows[0];
    for (const k of ['address', 'postcode', 'beds', 'bathrooms', 'property_type']) out[k] ??= p?.[k] ?? (k === 'address' ? p?.name : undefined);
    // A deal is bought through its own agent, so a home's letting agent is never put in for that one.
    const agent = type !== 'deal' && (await db.query(
      `SELECT c.name, c.email, c.phone FROM tenancies t JOIN contacts c ON c.id = t.agent_contact_id AND c.deleted_at IS NULL
        WHERE t.property_id = $1 AND t.status <> 'ended' ORDER BY t.start_on DESC NULLS LAST LIMIT 1`, [propertyId])).rows[0];
    if (agent) { out.agentName ??= agent.name; out.agentEmail ??= agent.email; out.agentPhone ??= agent.phone; }
  }
  return out;
}

/** The questions a recipe would ask that this record already answers, for the Run window to fill in. */
export async function prefillInputs(db, recipeId, { recordType, recordId }) {
  const recipe = await getRecipe(db, recipeId);
  const type = activityType(recordType) || recordType || null;
  const hydrated = await hydrateRecordContext(db, type, recordId || null);
  if (!hydrated) return { found: false, inputs: {} };
  const inputs = inputsFromRecord(recipe.inputs, await answersFrom(db, type, hydrated));
  if (isSequence(recipe)) for (const k of ['name', 'email', 'phone']) if (hydrated.fields?.[k] && (recipe.inputs || []).some((i) => i.key === k)) inputs[k] = hydrated.fields[k];
  return { found: true, inputs };
}

async function hydrateRecordContext(db, recordType, recordId) {
  if (!db || !recordType || !recordId) return null;
  const type = activityType(String(recordType).toLowerCase());
  try {
    if (type==='email') {
      const row=(await db.query('SELECT id,subject,from_name,from_address,property_id,contact_id FROM emails WHERE id=$1',[recordId])).rows[0];
      if (!row) return null;
      return {record:row,propertyId:row.property_id,fields:{name:row.from_name,email:row.from_address,contactId:row.contact_id}};
    }
    if (type === 'call') {
      const row=(await db.query('SELECT id,contact_id,property_id,direction,from_number,to_number,summary,status,action_items FROM call_records WHERE id=$1',[recordId])).rows[0];
      if(!row) return null;
      return {record:row,propertyId:row.property_id,fields:{contactId:row.contact_id,phone:row.direction==='outbound'?row.to_number:row.from_number}};
    }
    if (type === 'contact') {
      const row = (await db.query('SELECT * FROM contacts WHERE id = $1 AND deleted_at IS NULL', [recordId])).rows[0];
      if (!row) return null;
      return {
        recordType: 'contact',
        recordId: row.id,
        record: row,
        fields: {
          contactId: row.id,
          name: row.name || '',
          email: row.email || '',
          phone: row.phone || '',
          company: row.company || '',
          notes: row.notes ?? row.custom?.notes ?? '',
          contact: { id: row.id, name: row.name, email: row.email, phone: row.phone, company: row.company },
        },
      };
    }
    if (type === 'property') {
      const row = (await db.query('SELECT * FROM properties WHERE id = $1', [recordId])).rows[0];
      if (!row) return null;
      return {
        recordType: 'property',
        recordId: row.id,
        propertyId: row.id,
        record: row,
        fields: {
          propertyId: row.id,
          name: row.name || '',
          address: row.address || row.name || '',
          postcode: row.postcode || '',
        },
      };
    }
    if (type === 'deal') {
      const row = (await db.query('SELECT * FROM deals WHERE id = $1', [recordId])).rows[0];
      if (!row) return null;
      const d = row.data || {};
      return {
        recordType: 'deal',
        recordId: row.id,
        propertyId: row.property_id || null,
        record: {...row,...d},
        fields: {
          ...sequenceFields(d),name:d.agentName||d.agent,email:d.agentEmail,phone:d.agentPhone,
          agentName:d.agentName||d.agent,agentEmail:d.agentEmail,agentPhone:d.agentPhone,
          dealId: row.id,
          address: d.address || d.name || row.custom?.address || '',
          postcode: d.postcode || '',
          beds: d.beds ?? null,
          listingUrl: d.listingUrl || d.url || '',
          price: d.price ?? d.askingPrice ?? d.purchasePrice ?? null,
          stage: row.stage || '',
          ...(row.property_id ? { propertyId: row.property_id } : {}),
        },
      };
    }
    if (type === 'project') {
      const row = (await db.query('SELECT * FROM projects WHERE id = $1', [recordId])).rows[0];
      if (!row) return null;
      return {
        recordType: 'project',
        recordId: row.id,
        propertyId: row.property_id || null,
        record: row,
        fields: {
          projectId: row.id,
          name: row.name || '',
          stage: row.stage || '',
          property_id: row.property_id || '',
          ...(row.property_id ? { propertyId: row.property_id } : {}),
        },
      };
    }
    if (type === 'task') {
      const row = (await db.query('SELECT * FROM tasks WHERE id = $1', [recordId])).rows[0];
      if (!row) return null;
      let projPropId = null;
      if (row.project_id) {
        const proj = (await db.query('SELECT property_id FROM projects WHERE id = $1', [row.project_id])).rows[0];
        projPropId = proj?.property_id || null;
      }
      return {
        recordType: 'task',
        recordId: row.id,
        propertyId: projPropId,
        record: row,
        fields: {
          taskId: row.id,
          name: row.name || '',
          description: row.description || row.data?.description || '',
          project_id: row.project_id || '',
          ...(projPropId ? { propertyId: projPropId } : {}),
        },
      };
    }
    if (type) {
      const row=await getRecord(db,activityTypes[type],recordId);
      return {record:row,propertyId:row.property_id,fields:{name:row.name || row.label || row.title,
        email:row.email,phone:row.phone,contactId:row.contact_id,propertyId:row.property_id}};
    }
  } catch {
    return null;
  }
  return null;
}

/** The answers given, then whatever the record itself holds. Nothing already answered is changed. */
async function answeredInputs(db, recipe, { type, id, hydrated, inputs }) {
  const merged = { ...(inputs && typeof inputs === 'object' ? inputs : {}) };
  const blank = (k) => merged[k] === undefined || merged[k] === null || merged[k] === '';
  if (!hydrated?.fields) return merged;
  for (const [k, v] of Object.entries(hydrated.fields)) {
    if (blank(k) && v !== undefined && v !== null && v !== '') merged[k] = v;
  }
  // Then the recipe's own questions, whatever they are called.
  for (const [k, v] of Object.entries(inputsFromRecord(recipe.inputs, await answersFrom(db, type, hydrated)))) {
    if (blank(k)) merged[k] = v;
  }
  if (type && !merged.recordType) merged.recordType = type;
  if (id && !merged.recordId) merged.recordId = id;
  return merged;
}

/** What a run on this record would begin with, or null when the record is gone. Starts nothing. */
export async function recordStart(db, recipe, { recordType, recordId, inputs = {} }) {
  const type = activityType(recordType) || recordType;
  const hydrated = await hydrateRecordContext(db, type, recordId);
  if (!hydrated?.record || hydrated.record.deleted_at) return null;
  // The record's own answers come first here: a detail given for everyone only fills the gaps.
  const own = await answeredInputs(db, recipe, { type, id: recordId, hydrated, inputs: {} });
  const propertyId = own.propertyId || hydrated.propertyId || null;
  for (const q of recipe.inputs || []) {
    if (!q?.key || (own[q.key] !== undefined && own[q.key] !== null && own[q.key] !== '')) continue;
    if (q.type === 'property' && propertyId) own[q.key] = propertyId;
    else if (['contact', 'contacts'].includes(q.type) && type === 'contact') {
      const { id, name, email, phone } = hydrated.record;
      own[q.key] = q.type === 'contacts' ? [{ id, name, email, phone }] : { id, name, email, phone };
    }
  }
  const filled = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const all = applyInputDefaults(recipe.inputs, { ...inputs, ...filled, recordType: type, recordId });
  const property = propertyId ? (await db.query('SELECT * FROM properties WHERE id = $1', [propertyId])).rows[0] || null : null;
  return { record: hydrated.record, inputs: all, propertyId, context: { inputs: all, property, ...recordTags(type, hydrated), record: hydrated.record } };
}

export async function startRun(
  db,
  recipeId,
  {
    inputs = {},
    limits = {},
    dryRun = false,
    mockScenario = null,
    propertyId = null,
    recordType = null,
    record_type = null,
    recordId = null,
    record_id = null,
    oneShot = false,
    one_shot = false,
    rerun = false,
    link = null,
    actor = 'owner',
    // Started by an outside program, so its messages always ask (domain/sendGate.js).
    outside = false,
    now = new Date(),
  } = {},
) {
  const recipe = await getRecipe(db, recipeId);
  if (dryRun !== true && (recipe.is_example || (recipe.marketplace_source && !recipe.enabled)))
    throw conflict('Copy this example to My recipes, review it and turn on your copy before a live run.');
  if (recipe.agent_key_id && !dryRun) throw conflict('An outside agent built this recipe. Open it, check the steps and save it before running it.');
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const finalLimits = tightenLimits(recipe.limits || {}, limits || {}, globalLimits);
  const ownerName = await resolveOwnerName(db, { recipe_limits: globalLimits });
  const ownerEmail = (await db.query("SELECT email FROM users WHERE role = 'owner' AND NOT disabled ORDER BY created_at LIMIT 1")).rows[0]?.email || null;

  const rawRecordType = recordType || record_type || inputs?.recordType || inputs?.record_type || recipe.attached_record_type || null;
  const resolvedRecordType = activityType(rawRecordType) || rawRecordType;
  const resolvedRecordId = recordId || record_id || inputs?.recordId || inputs?.record_id || recipe.attached_record_id || null;
  if (recipe.restrict_enrolment && !allowsTarget(recipe, resolvedRecordType, resolvedRecordId)) throw conflict(targetWarning);
  await requireActiveContacts(db, [resolvedRecordType==='contact' && resolvedRecordId, inputs?.contactId, inputs?.contact_id]);
  const hydrated = await hydrateRecordContext(db, resolvedRecordType, resolvedRecordId);
  if (recipe.restrict_enrolment && !hydrated) throw badRequest('The selected record no longer exists.');

  let singleUseId = null;
  if (recipe.is_one_shot && !dryRun) {
    if (!hydrated || !allowsTarget(recipe, resolvedRecordType, resolvedRecordId))
      throw badRequest('Choose one existing target in the one-shot builder.');
    const many = recipe.attached_record_ids?.length > 1;
    const earlier = (await db.query('SELECT status FROM recipe_runs WHERE recipe_id=$1 AND NOT dry_run AND (NOT $2::boolean OR record_id=$3)',[recipe.id, many, resolvedRecordId])).rows;
    if (earlier.length && !rerun) throw badRequest('This one shot has already run.');
    if (earlier.some(r => !FINISHED.includes(r.status))) throw conflict('This one shot is still running.');
    // Two clicks give the same id, so only one of them starts a run.
    const unique = many ? JSON.stringify([recipe.id, resolvedRecordId]) : recipe.id;
    singleUseId = earlier.length ? `${unique}:${earlier.length + 1}` : unique;
  }
  const mergedInputs = await answeredInputs(db, recipe, { type: resolvedRecordType, id: resolvedRecordId, hydrated, inputs });

  // Only fetch prior call evidence when an owner has included a call tag.
  const wantsCallSummary=recipe.inputs?.some(f=>f.key==='record_last_call');
  const lastCall = hydrated && (wantsCallSummary || /{{\s*lastCall\./.test(JSON.stringify(recipe.steps)))
    ? (await recordCalls(db,resolvedRecordType,resolvedRecordId,1,true))[0] : null;
  if (wantsCallSummary && lastCall && !mergedInputs.record_last_call) mergedInputs.record_last_call=lastCall.summary;
  const resolvedInputs = applyInputDefaults(recipe.inputs, mergedInputs);
  if (recipe.marketplace_source && !dryRun) {
    const required = recipe.inputs?.find(f => f.required && !String(resolvedInputs[f.key] ?? '').trim());
    if (required) throw badRequest('Complete the required input: ' + (required.label || required.key));
    if (recipe.attached_record_type && !resolvedRecordId) throw badRequest('Choose a record for this recipe.');
  }
  const problem = sequenceProblem(recipe, resolvedInputs);
  if (problem) throw badRequest(problem);
  const targetPropertyId = propertyId || resolvedInputs.propertyId || hydrated?.propertyId || (resolvedRecordType === 'property' ? resolvedRecordId : null) || null;
  let propertyRow = null;
  if (targetPropertyId) {
    propertyRow = (await db.query('SELECT * FROM properties WHERE id = $1', [targetPropertyId])).rows[0] || null;
  }

  const expiresDays = Number(finalLimits.expiresAfterDays || DEFAULT_LIMITS.expiresAfterDays);
  const expiresAt = new Date(now.getTime() + expiresDays * 86400000).toISOString();
  const firstStep = Array.isArray(recipe.steps) ? recipe.steps[0] : null;
  const runId = newId();
  const isOneShotRun = Boolean(oneShot || one_shot || recipe.is_one_shot);
  let metrics=link?.metrics;
  if (!metrics && resolvedRecordId && ENROL_RECORD_BY_KEY[resolvedRecordType] && /\bmetrics\./.test(JSON.stringify(recipe.steps))) {
    const {profiles}=await import('../dataProfiles.js');
    const {rulesOf}=await import('../dataRules.js');
    metrics=(await profiles(db,resolvedRecordType,await rulesOf(db),calendarDay(now))).get(resolvedRecordId)?.metrics;
  }
  // Hydrate any linked objects explicitly referenced by templates (e.g. {{company.name}}, {{project.name}}, {{deal.address}}, {{contact.email}}).
  const linkedTags = {};
  const stepsJson = JSON.stringify(recipe.steps || []);
  const relations = RECORD_RELATIONS[resolvedRecordType] || {};
  for (const [relType, fkCol] of Object.entries(relations)) {
    const relKey = String(relType).replaceAll('-', '_');
    if (relKey === 'property' && propertyRow) continue;
    if (relKey === resolvedRecordType) continue;
    const fkVal = hydrated?.record?.[fkCol];
    if (!fkVal) continue;
    if (!new RegExp(`\\{\\{\\s*${relKey}\\.`).test(stepsJson)) continue;
    const relHydrated = await hydrateRecordContext(db, relType, fkVal).catch(() => null);
    if (relHydrated) Object.assign(linkedTags, recordTags(relType, relHydrated));
  }

  const context = {
    ...(link || {}),
    ...(metrics ? {metrics} : {}),
    ...(lastCall ? {lastCall:{summary:lastCall.summary,at:lastCall.at,actionItems:lastCall.action_items}} : {}),
    inputs: resolvedInputs,
    property: propertyRow,
    ...linkedTags,
    ...recordTags(resolvedRecordType, hydrated),
    record: hydrated?.record || null,
    owner: { name: ownerName, email: ownerEmail },
    josh: { name: ownerName },
    run: { id: runId, dryRun: Boolean(dryRun), limits: finalLimits },
    steps: {},
  };

  const { rows } = await db.query(
    `INSERT INTO recipe_runs
       (id, recipe_id, recipe_version, dry_run, mock_scenario, inputs, limits, status, current_step_id, context, property_id, record_type, record_id, one_shot, expires_at, started_at, created_by, single_use_id, outside)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'running', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     ON CONFLICT (single_use_id) DO NOTHING RETURNING *`,
    [
      runId,
      recipe.id,
      recipe.version,
      Boolean(dryRun),
      mockScenario || null,
      JSON.stringify(resolvedInputs),
      JSON.stringify(finalLimits),
      firstStep?.id || null,
      JSON.stringify(context),
      propertyRow?.id || null,
      resolvedRecordType || null,
      resolvedRecordId || null,
      isOneShotRun,
      expiresAt,
      now.toISOString(),
      actor,
      singleUseId,
      Boolean(outside),
    ],
  );
  if (!rows.length) throw badRequest('This one shot has already run.');
  const run = rows[0];

  if (firstStep) {
    await db.query(
      `INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, idempotency_key)
       VALUES ($1, $2, $3, 'pending', 1, $4)`,
      [newId(), run.id, firstStep.id, `${run.id}:${firstStep.id}:1:root`],
    );
  } else {
    await db.query(
      `UPDATE recipe_runs SET status = 'completed', finished_at = $2, updated_at = $2 WHERE id = $1`,
      [run.id, now.toISOString()],
    );
  }

  await writeRecipeAudit(db, {
    runId: run.id,
    actor,
    type: 'run.started',
    detail: {
      recipeId: recipe.id,
      recipeSlug: recipe.slug,
      version: recipe.version,
      dryRun: Boolean(dryRun),
      mockScenario,
      recordType: resolvedRecordType || null,
      recordId: resolvedRecordId || null,
      oneShot: isOneShotRun,
    },
  });

  return run;
}

export async function listRuns(db, { status = null, recipeId = null, recordType = null, recordId = null, limit = 50 } = {}) {
  const where = [];
  const params = [];
  if (status) {
    const arr = String(status).split(',').map((s) => s.trim()).filter(Boolean);
    params.push(arr);
    where.push(`r.status = ANY($${params.length})`);
  }
  if (recipeId) {
    params.push(recipeId);
    where.push(`r.recipe_id = $${params.length}`);
  }
  if (recordType && recordId) {
    params.push(recordType, recordId);
    where.push(`((r.record_type = $${params.length - 1} AND r.record_id = $${params.length}) OR (r.inputs->>'recordType' = $${params.length - 1} AND r.inputs->>'recordId' = $${params.length}))`);
  } else if (recordType) {
    params.push(recordType);
    where.push(`(r.record_type = $${params.length} OR r.inputs->>'recordType' = $${params.length})`);
  }
  // A branch is shown inside the run it belongs to.
  where.push('r.parent_run_id IS NULL');
  const cap = Math.min(200, Math.max(1, Number(limit) || 50));
  const { rows } = await db.query(
    `SELECT r.*, rec.name AS recipe_name, rec.slug AS recipe_slug, p.name AS property_name,
       (SELECT count(*)::int FROM recipe_runs b WHERE b.parent_run_id = r.id) AS branch_count,
       CASE WHEN r.status IN ('running', 'waiting') THEN
         (SELECT s.id FROM recipe_step_runs s
          WHERE s.run_id = r.id AND s.step_id = r.current_step_id AND s.parent_step_run_id IS NULL
            AND s.status IN ('pending', 'waiting', 'running') AND s.waiting_for->>'approvalId' IS NULL
          ORDER BY s.created_at DESC LIMIT 1) END AS active_step_run_id,
       (SELECT coalesce(nullif(step->>'name', ''), step->>'label') FROM recipe_versions v, jsonb_array_elements(v.snapshot->'steps') step
        WHERE v.recipe_id = r.recipe_id AND v.version = r.recipe_version AND step->>'id' = r.current_step_id LIMIT 1) AS current_step_name,
       (rec.id IS NULL OR (rec.hidden_after IS NOT NULL AND rec.hidden_after <= now())) AS retired_recipe,
       CASE WHEN r.status = 'failed' THEN
         (SELECT s.error FROM recipe_step_runs s WHERE s.run_id = r.id AND s.error IS NOT NULL ORDER BY s.updated_at DESC LIMIT 1) END AS error
     FROM recipe_runs r
     LEFT JOIN recipes rec ON rec.id = r.recipe_id
     LEFT JOIN properties p ON p.id = r.property_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.started_at DESC
     LIMIT ${cap}`,
    params,
  );
  return rows;
}

export async function getRunVersionSnapshot(db, run) {
  const ver = (await db.query(
    'SELECT snapshot FROM recipe_versions WHERE recipe_id = $1 AND version = $2',
    [run.recipe_id, run.recipe_version],
  )).rows[0];
  if (ver?.snapshot) return ver.snapshot;
  const rec = (await db.query('SELECT * FROM recipes WHERE id = $1', [run.recipe_id])).rows[0];
  return rec || { id: run.recipe_id, version: run.recipe_version, steps: [] };
}

export async function getRun(db, id) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);

  const [recipe, stepRuns, calls, mockEmails, approvals, calendarEvents, auditEvents, propertyLog, branches] = await Promise.all([
    getRunVersionSnapshot(db, run),
    db.query('SELECT * FROM recipe_step_runs WHERE run_id = $1 ORDER BY created_at ASC, item_index ASC NULLS FIRST', [id]).then((r) => r.rows),
    db.query('SELECT * FROM call_records WHERE run_id = $1 ORDER BY started_at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_mock_emails WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
    db.query("SELECT * FROM approvals WHERE record_type = 'recipe_run' AND (record_id = $1 OR record_id IN (SELECT id FROM recipe_runs WHERE parent_run_id = $1)) ORDER BY created_at ASC", [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_calendar_events WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_audit_events WHERE run_id = $1 ORDER BY at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM property_log_entries WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
    listBranches(db, id),
  ]);

  return {
    ...run,
    recipe,
    stepRuns,
    calls,
    mockEmails,
    approvals,
    calendarEvents,
    auditEvents,
    propertyLog,
    branches,
  };
}

export async function pauseRun(db, id, { actor = 'owner' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (!['running', 'waiting'].includes(run.status)) {
    throw conflict(`Cannot pause run in status "${run.status}"`);
  }
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = 'paused', updated_at = now() WHERE id = $1 RETURNING *`,
    [id],
  );
  await writeRecipeAudit(db, { runId: id, actor, type: 'run.paused', detail: {} });
  return rows[0];
}

export async function resumeRun(db, id, { actor = 'owner' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (run.status !== 'paused') {
    throw conflict(`Cannot resume run in status "${run.status}"`);
  }
  const hasWaiting = (await db.query(
    "SELECT 1 FROM recipe_step_runs WHERE run_id = $1 AND status = 'waiting' LIMIT 1",
    [id],
  )).rows[0];
  await db.query(`UPDATE recipe_step_runs SET countdown_until=now()+interval '20 seconds',wake_at=now()+interval '20 seconds'
    WHERE run_id=$1 AND status='pending' AND countdown_until=wake_at`,[id]);
  const nextStatus = hasWaiting ? 'waiting' : 'running';
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, nextStatus],
  );
  await writeRecipeAudit(db, { runId: id, actor, type: 'run.resumed', detail: { status: nextStatus } });
  return rows[0];
}

export async function cancelRun(db, id, { actor = 'owner', reason = 'Cancelled by user' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (['completed', 'cancelled', 'expired', 'failed'].includes(run.status)) {
    return run;
  }
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
    [id],
  );
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', finished_at = now(), updated_at = now()
     WHERE run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
    [id],
  );
  await stopBranches(db, { parentId: id });
  await writeRecipeAudit(db, {
    runId: id,
    actor,
    type: 'run.cancelled',
    detail: {
      reason,
      note: 'Future steps stopped; already-sent messages or placed calls cannot be unsent.',
    },
  });
  return rows[0];
}

export async function skipStep(db, runId, stepRunId, { actor = 'owner', now = new Date() } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [runId])).rows[0];
  if (!run) throw notFound(`Run ${runId} not found`);
  const sr = (await db.query('SELECT * FROM recipe_step_runs WHERE id = $1 AND run_id = $2', [stepRunId, runId])).rows[0];
  if (!sr) throw notFound(`Step run ${stepRunId} not found`);
  const snapshot = await getRunVersionSnapshot(db, run);
  if (snapshot.steps.some(s => s.id === sr.step_id && ['approval.ask', 'ask.choice'].includes(s.type))) {
    throw conflict('Approve or reject this step instead of skipping it.');
  }
  if (!['pending', 'waiting', 'running'].includes(sr.status)) {
    throw conflict(`Step run already ${sr.status}`);
  }
  const skipped = await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2 WHERE id = $1 AND status IN ('pending', 'waiting', 'running')`,
    [sr.id, now.toISOString()],
  );
  if (!skipped.rowCount) throw conflict('This step has just finished.');
  // Skipping a step that repeats for several people skips the ones still to do as well.
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2
     WHERE parent_step_run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
    [sr.id, now.toISOString()],
  );
  await writeRecipeAudit(db, {
    runId,
    stepRunId: sr.id,
    actor,
    type: 'step.skipped',
    detail: { stepId: sr.step_id },
  });

  if (!sr.parent_step_run_id) {
    const recipe = snapshot;
    const step = (recipe.steps || []).find((s) => s.id === sr.step_id);
    const nextId = step ? resolveNextStepId(step, 'onSuccess', recipe.steps || []) : null;
    const nextStep = nextId ? (recipe.steps || []).find((s) => s.id === nextId) : null;
    await enqueueStep(db, run, nextStep, { now });
  } else {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
  }
  return getRun(db, runId);
}

// An email step set to choose its own channel can turn into a call.
const MAY_CALL = ['call.place', 'email.send'];

async function runAndStep(db, runId, stepRunId) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [runId])).rows[0];
  if (!run) throw notFound(`Run ${runId} not found`);
  const sr = (await db.query('SELECT * FROM recipe_step_runs WHERE id = $1 AND run_id = $2', [stepRunId, runId])).rows[0];
  if (!sr) throw notFound(`Step run ${stepRunId} not found`);
  return { run, sr };
}

/** A later expiry for a run that starts moving again. */
function extendedExpiry(run, now) {
  const days = Number(run.limits?.expiresAfterDays || DEFAULT_LIMITS.expiresAfterDays);
  const at = new Date(now.getTime() + days * 86400000);
  return run.expires_at && new Date(run.expires_at) > at ? new Date(run.expires_at).toISOString() : at.toISOString();
}

/** Room for one more call when the owner asks for a call to be made again. */
async function limitsForAnotherCall(db, run, allowance = 1) {
  const cap = Number(run.limits?.maxCallsPerRun || 0);
  const used = (await db.query("SELECT count(*)::int AS n FROM call_records WHERE (run_id = $1 OR run_id IN (SELECT id FROM recipe_runs WHERE parent_run_id = $1)) AND direction = 'outbound'", [rootId(run)])).rows[0].n;
  return cap && used + allowance > cap ? { ...run.limits, maxCallsPerRun: used + allowance } : run.limits;
}

/**
 * The owner presses Run now on a step that is waiting for its time. Call hours do not apply to that
 * one attempt; do-not-call, the kill switch and the call caps still do.
 */
export async function runStepNow(db, runId, stepRunId, { actor = 'owner', now = new Date() } = {}) {
  const { run, sr } = await runAndStep(db, runId, stepRunId);
  if (!['running', 'waiting'].includes(run.status)) throw conflict(run.status === 'paused' ? 'Resume the run first.' : `This run is ${run.status}.`);
  const nowIso = now.toISOString();
  const { rows } = await db.query(
    `UPDATE recipe_step_runs SET wake_at = $2, countdown_until = $2, run_now_at = $2, defer_reason = NULL, error = NULL, updated_at = $2
     WHERE id = $1 AND status = 'pending' AND (lease_until IS NULL OR lease_until <= $2) RETURNING id`,
    [sr.id, nowIso],
  );
  if (!rows.length) throw conflict('This step is not waiting to run.');
  await writeRecipeAudit(db, { runId, stepRunId: sr.id, actor, type: 'step.run_now', detail: { stepId: sr.step_id, wasDueAt: sr.wake_at, reason: sr.error } });
  return getRun(db, runId);
}

/** The owner tries a failed step again, with a fresh set of attempts. The run carries on from it. */
export async function retryStep(db, runId, stepRunId, { actor = 'owner', now = new Date() } = {}) {
  const { run, sr } = await runAndStep(db, runId, stepRunId);
  if (sr.status !== 'failed') throw conflict('Only a failed step can be retried.');
  // A failed step with its own failure route has already been dealt with by later steps.
  const root = !sr.parent_step_run_id;
  if (root && (run.status !== 'failed' || run.current_step_id !== sr.step_id)) throw conflict('The run has already moved on from this step.');
  if (!root && ['cancelled', 'expired', 'paused'].includes(run.status)) throw conflict(`This run is ${run.status}.`);
  const nowIso = now.toISOString();
  const step = ((await getRunVersionSnapshot(db, run)).steps || []).find((s) => s.id === sr.step_id);
  const mayCall = MAY_CALL.includes(canonicalStepType(step?.type));
  await db.transaction(async (tx) => {
    // A new key, or the mail and call services would take this for the attempt that failed.
    const { rows } = await tx.query(
      `UPDATE recipe_step_runs SET status = 'pending', attempt = 1, error = NULL, output = NULL, waiting_for = NULL, wake_at = $2,
         countdown_until = NULL, run_now_at = NULL, defer_reason = NULL, lease_until = NULL, finished_at = NULL, updated_at = $2, idempotency_key = $3
       WHERE id = $1 AND status = 'failed' RETURNING id`,
      [sr.id, nowIso, `${sr.idempotency_key || sr.id}:retry-${newId()}`],
    );
    if (!rows.length) throw conflict('Only a failed step can be retried.');
    await tx.query(
      `UPDATE recipe_runs SET status = CASE WHEN status IN ('completed','failed') THEN 'running' ELSE status END,
         finished_at = NULL, expires_at = $2, limits = $3, updated_at = $4 WHERE id = $1`,
      [runId, extendedExpiry(run, now), JSON.stringify(mayCall ? await limitsForAnotherCall(tx, run) : run.limits), nowIso],
    );
    await writeRecipeAudit(tx, { runId, stepRunId: sr.id, actor, type: 'step.retried', detail: { stepId: sr.step_id, error: sr.error } });
  });
  return getRun(db, runId);
}

/** The steps added to a one shot since a run finished: those the run's own version did not have. */
function addedSteps(snapshot, recipe) {
  const had = new Set((snapshot.steps || []).map((s) => s.id));
  const steps = recipe.steps || [];
  const last = steps.reduce((at, s, i) => (had.has(s.id) ? i : at), -1);
  return steps.slice(last + 1);
}

/** Carries a finished one shot on through the steps added below it, keeping the earlier results. */
export async function continueRun(db, runId, { actor = 'owner', now = new Date() } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [runId])).rows[0];
  if (!run) throw notFound(`Run ${runId} not found`);
  if (run.dry_run || !run.one_shot) throw conflict('Only a live one shot can be continued.');
  if (!['completed', 'failed'].includes(run.status)) throw conflict(`This run is ${run.status}.`);
  const recipe = await getRecipe(db, run.recipe_id);
  const added = addedSteps(await getRunVersionSnapshot(db, run), recipe);
  if (!added.length) throw badRequest('Add a step below the ones that have run, then continue.');
  const inputs = applyInputDefaults(recipe.inputs, run.inputs);
  const problem = sequenceProblem(recipe, inputs);
  if (problem) throw badRequest(problem);
  const limits = tightenLimits(recipe.limits || {}, {}, (await setting(db, 'recipe_limits')) || {});
  const calls = added.filter((s) => MAY_CALL.includes(canonicalStepType(s.type))).length;
  await db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `UPDATE recipe_runs SET status = 'running', recipe_version = $2, inputs = $3, limits = $4, finished_at = NULL, expires_at = $5, updated_at = $6
       WHERE id = $1 AND status = $7 RETURNING *`,
      [run.id, recipe.version, JSON.stringify(inputs), JSON.stringify(await limitsForAnotherCall(tx, { ...run, limits }, calls)),
        extendedExpiry({ ...run, limits }, now), now.toISOString(), run.status],
    );
    if (!rows.length) throw conflict('This run has already been continued.');
    await enqueueStep(tx, rows[0], added[0], { now });
    await writeRecipeAudit(tx, { runId: run.id, actor, type: 'run.continued', detail: { fromStep: added[0].id, version: recipe.version, steps: added.length } });
  });
  return getRun(db, run.id);
}

/** New call hours: calls held back by the old ones are looked at again, after the usual 20 seconds. */
export async function recheckHeldCalls(db, { actor = 'owner', now = new Date() } = {}) {
  const at = new Date(now.getTime() + 20000).toISOString();
  const { rows } = await db.query(
    `UPDATE recipe_step_runs s SET wake_at = $1, countdown_until = $1, updated_at = $2 FROM recipe_runs r
     WHERE r.id = s.run_id AND r.status IN ('running','waiting') AND s.status = 'pending' AND s.defer_reason = 'call_hours' AND s.wake_at > $1
     RETURNING s.id, s.run_id`,
    [at, now.toISOString()],
  );
  for (const row of rows) await writeRecipeAudit(db, { runId: row.run_id, stepRunId: row.id, actor, type: 'call.hours_rechecked', detail: { wakeAt: at } });
  return rows.length;
}

// --- Signed Approval Links & Decision Hooks ---

function hashToken(rawToken) {
  return createHash('sha256').update(String(rawToken)).digest('hex');
}

export async function createSignedApprovalLinks(
  db,
  approvalId,
  { choices = ['approve', 'reject'], expiresHours = 24, baseUrl = '' } = {},
) {
  const expiresAt = new Date(Date.now() + Math.max(1, Number(expiresHours) || 24) * 3600000).toISOString();
  const base = String(baseUrl || '').replace(/\/$/, '');
  const links = [];

  for (const item of choices) {
    let decision = 'approve';
    let choiceKey = null;
    let label = 'Approve';
    if (item === 'reject' || item === 'deny') {
      decision = 'reject';
      label = 'Reject';
    } else if (item && typeof item === 'object') {
      decision = item.decision === 'reject' ? 'reject' : 'approve';
      choiceKey = item.key != null ? String(item.key) : (item.name ? String(item.name) : null);
      label = item.label || item.name || choiceKey || 'Approve';
    } else if (item !== 'approve') {
      decision = 'approve';
      choiceKey = String(item);
      label = String(item);
    }

    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    await db.query(
      `INSERT INTO recipe_approval_tokens (id, approval_id, token_hash, decision, choice_key, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId(), approvalId, tokenHash, decision, choiceKey, expiresAt],
    );
    links.push({
      decision,
      choiceKey,
      label,
      token: rawToken,
      url: `${base}/api/approvals/signed/${rawToken}`,
      expiresAt,
    });
  }
  return { approvalId, expiresAt, links };
}

/** What a signed link would do, without doing it. */
export async function readSignedApprovalToken(db, rawToken, { now = new Date() } = {}) {
  const row = (await db.query(
    'SELECT t.*, a.title, a.summary, a.status FROM recipe_approval_tokens t JOIN approvals a ON a.id = t.approval_id WHERE t.token_hash = $1', [hashToken(rawToken)],
  )).rows[0];
  if (!row) throw notFound('Approval link is invalid');
  if (row.used_at) throw new HttpError(410, 'Approval link has already been used');
  if (new Date(row.expires_at) <= now) throw new HttpError(410, 'Approval link has expired');
  if (row.status !== 'pending') throw new HttpError(410, 'This has already been answered');
  return { decision: row.decision, choice: row.choice_key, title: row.title, summary: row.summary };
}

export async function redeemSignedApprovalToken(
  db,
  rawToken,
  { now = new Date(), actor = 'signed-link', note = null, providers = null } = {},
) {
  const tokenHash = hashToken(rawToken);
  const row = (await db.query(
    'SELECT * FROM recipe_approval_tokens WHERE token_hash = $1',
    [tokenHash],
  )).rows[0];
  if (!row) throw notFound('Approval link is invalid');
  if (row.used_at) throw new HttpError(410, 'Approval link has already been used');
  if (new Date(row.expires_at) <= now) throw new HttpError(410, 'Approval link has expired');

  const asked = (await db.query('SELECT * FROM approvals WHERE id = $1', [row.approval_id])).rows[0];
  if (row.decision === 'approve' && asked && !(await mayApproveFrom(db, asked, 'links'))) throw forbidden('Approving messages from a link is switched off. Open NectarOS to approve it.');

  const claimed = (await db.query(
    `UPDATE recipe_approval_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL RETURNING *`,
    [row.id, now.toISOString()],
  )).rows[0];
  if (!claimed) throw new HttpError(410, 'Approval link has already been used');

  const approval = await decide(
    db,
    row.approval_id,
    {
      decision: row.decision,
      choice: row.choice_key ?? undefined,
      note,
    },
    { actor, place: 'links' },
  );

  await onRecipeApprovalDecided(db, approval, { providers, now, actor });
  return { approval, token: claimed };
}

/** One approval can be waited for by everyone in a list, so each of them carries on, or stops, from here. */
export async function onRecipeApprovalDecided(db, approval, { now = new Date(), actor = 'owner' } = {}) {
  if (!approval) return null;
  // An email, text or call that was waiting to go carries on at once, not at its next look.
  if (approval.payload?.stepRunId && ['send_email', 'recipe_text', 'recipe_call'].includes(approval.payload.action)) {
    const { rows } = await db.query("UPDATE recipe_step_runs SET wake_at = $2, updated_at = $2 WHERE id = $1 AND status = 'pending' AND defer_reason = 'delivery' RETURNING run_id", [approval.payload.stepRunId, now.toISOString()]);
    return rows[0] ? (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [rows[0].run_id])).rows[0] : null;
  }
  const { rows: waiting } = await db.query(
    `SELECT * FROM recipe_step_runs WHERE status = 'waiting' AND waiting_for->>'approvalId' = $1 ORDER BY created_at, id`,
    [approval.id],
  );
  let first = null;
  for (const sr of waiting) {
    const run = await carryOnAfterAnswer(db, approval, sr, { now, actor });
    first ||= run;
  }
  if (approval.status === 'approved' && first) await complete(db, approval.id, { ok: true, result: { runId: first.id, stepId: waiting[0].step_id } }, { actor }).catch(() => {});
  // The run whose approval it was comes back, so the caller can move it on at once.
  return first && waiting.length > 1 && first.parent_run_id ? getRun(db, first.parent_run_id) : first;
}

async function carryOnAfterAnswer(db, approval, sr, { now, actor }) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run || FINISHED.includes(run.status)) return null;

  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);
  // Left out of an email that went to everyone else.
  const leftOut = (approval.payload?.skip || []).includes(run.id);
  // A run paused while it waited stays paused, and picks up from the next step when it is resumed.
  const settle = async (output) => (await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1 AND status = 'waiting' RETURNING id`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  )).rows.length > 0;

  if (approval.status === 'approved' && !leftOut) {
    const options = Array.isArray(sr.waiting_for?.options) ? sr.waiting_for.options : [];
    const choice = approval.payload?.choice ?? null;
    const selected = options.find((o) => String(o.key) === String(choice) || String(o.name) === String(choice))
      || options[0]
      || (choice ? { key: choice, name: choice } : null);

    const output = sr.waiting_for?.question
      ? answerOf(sr.waiting_for, approval.payload)
      : sr.waiting_for?.postCallApproval
        ? { ...(sr.output || {}), approved: true, decision: 'approve', choice }
        : { approved: true, decision: 'approve', choice, selected,
            ...(sr.waiting_for?.emailHash ? { email: { step: step?.config?.approves, hash: sr.waiting_for.emailHash, by: approval.decided_by || actor, approvalId: approval.id } } : {}) };

    if (!(await settle(output))) return null;
    await updateRunContextStep(db, run, sr.step_id, output);
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor,
      type: 'approval.approved',
      detail: { approvalId: approval.id, choice: sr.waiting_for?.question ? output.label : choice, selected },
    });

    if (sr.parent_step_run_id) {
      await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
    } else {
      const nextId = step ? resolveNextStepId(step, 'onSuccess', steps) : null;
      const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
      await enqueueStep(db, run, nextStep, { now });
    }
    return getRun(db, run.id);
  }

  // Rejected, expired or left out
  const outcome = approval.status === 'expired' ? 'onExpired' : 'onFailure';
  const output = { approved: false, decision: leftOut ? 'left_out' : approval.status, ...(sr.waiting_for?.question ? { choice: null, label: null, text: null } : {}) };
  if (!(await settle(output))) return null;
  await updateRunContextStep(db, run, sr.step_id, output);
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor,
    type: leftOut ? 'approval.left_out' : `approval.${approval.status}`,
    detail: { approvalId: approval.id },
  });

  if (sr.parent_step_run_id) {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
    return getRun(db, run.id);
  }
  await refuseStep(db, run, step, outcome, steps, { now });
  return getRun(db, run.id);
}

/** Nobody said yes: the run goes where the step says, or ends. */
async function refuseStep(db, run, step, outcome, steps, { now }) {
  const nextId = step ? resolveNextStepId(step, outcome, steps) : null;
  if (nextId) {
    const nextStep = steps.find((s) => s.id === nextId);
    await enqueueStep(db, run, nextStep, { now });
  } else {
    await db.query(
      `UPDATE recipe_runs SET status = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
      [run.id, outcome === 'onExpired' ? 'expired' : 'cancelled', now.toISOString()],
    );
    await stopBranches(db, { parentId: run.id, now });
  }
}

// --- Inbound event matching & async call step wake ---

function eventMatchesWaitingStep(sr, kind, payload) {
  if (payload.runId && payload.runId !== sr.run_id) return false;
  const wf = sr.waiting_for || {};
  if (wf.eventKind !== kind) return false;
  if (kind === 'email.reply') {
    const threadIds = Array.isArray(wf.threadIds) ? wf.threadIds.filter(Boolean) : [];
    if (threadIds.length) {
      if (!payload.threadId || !threadIds.includes(payload.threadId)) return false;
      const expected = wf.expectedThreads?.find(t=>t.threadId===payload.threadId);
      if (expected?.mailbox) return expected.mailbox === String(payload.mailbox || '').trim().toLowerCase();
      const recipients = expected?.to;
      return !recipients || [recipients].flat().some(to=>String(to).toLowerCase()===String(payload.from || '').toLowerCase());
    }
    const froms = Array.isArray(wf.fromAddresses) ? wf.fromAddresses.map((s) => s.toLowerCase()) : [];
    if (froms.length) return froms.includes(String(payload.from || '').toLowerCase());
    return sr.run_id === payload.runId && !wf.requireThread;
  }
  if (kind === 'call.completed') {
    if (wf.providerCallId) return false; // Call steps require the commitment check in handleCallStepWake.
    if (wf.callId) return wf.callId === payload.callId;
    return sr.run_id === payload.runId;
  }
  return !wf.runId || wf.runId === payload.runId;
}

export async function handleInboundEvent(db, kind, payload = {}, { now = new Date() } = {}) {
  if (kind === 'email.reply' && replyKind(payload)) return {eventId:null,matchedStepRunIds:[]};
  const eventId = newId();
  await db.query(
    `INSERT INTO recipe_events (id, kind, payload, received_at) VALUES ($1, $2, $3, $4)`,
    [eventId, kind, JSON.stringify(payload || {}), now.toISOString()],
  );

  const { rows: waitingRows } = await db.query(
    `SELECT sr.* FROM recipe_step_runs sr
     JOIN recipe_runs r ON r.id = sr.run_id
     WHERE sr.status = 'waiting'
       AND r.status IN ('running', 'waiting')
       AND sr.waiting_for->>'eventKind' = $1
     ORDER BY sr.created_at ASC`,
    [kind],
  );

  const matchedStepRunIds = [];
  for (const sr of waitingRows) {
    if (!eventMatchesWaitingStep(sr, kind, payload)) continue;

    const wf = sr.waiting_for || {};
    await db.query(
      `UPDATE recipe_events SET matched_step_run_id = $2, processed_at = $3 WHERE id = $1`,
      [eventId, sr.id, now.toISOString()],
    );
    matchedStepRunIds.push(sr.id);
    if (wf.saveTo) await saveWaitReply(db, sr, payload, now);

    if (wf.all) {
      const replies = Array.isArray(wf.matchedReplies) ? [...wf.matchedReplies] : [];
      const already = replies.some((r) => payload.threadId && r.threadId === payload.threadId);
      if (!already) replies.push(payload);
      const expected = Array.isArray(wf.expectedThreads) ? wf.expectedThreads : [];
      const matchedSet = new Set(replies.map((r) => r.threadId).filter(Boolean));
      const noReply = expected
        .filter((t) => !matchedSet.has(t.threadId))
        .map((t) => t.item || { email: Array.isArray(t.to) ? t.to[0] : t.to });

      const enough = wf.atLeast && matchedSet.size >= Math.min(wf.atLeast, expected.length || wf.atLeast);
      if ((expected.length ? noReply.length > 0 : wf.atLeast) && !enough) {
        await db.query(
          `UPDATE recipe_step_runs SET waiting_for = $2, updated_at = $3 WHERE id = $1`,
          [sr.id, JSON.stringify({ ...wf, matchedReplies: replies }), now.toISOString()],
        );
        continue;
      }

      const output = { which: 'event', replies, noReply };
      await completeWaitingEventStep(db, sr, output, { now });
    } else {
      const output = { which: 'event', event: payload, reply: payload, replies: [payload], noReply: [] };
      await completeWaitingEventStep(db, sr, output, { now });
    }
  }

  return { eventId, matchedStepRunIds };
}

/**
 * The finished call a "Call completed" wait is about, when it ended before the wait began (F-438).
 * A call step only succeeds once its call is over, so the report a wait after it listens for has
 * usually been and gone. A call another wait in this run already used is left out.
 */
async function finishedCallFor(db, runId) {
  const { rows } = await db.query(
    `SELECT c.* FROM call_records c
     WHERE c.run_id = $1 AND c.status <> 'queued'
       AND NOT EXISTS (SELECT 1 FROM recipe_step_runs w
         WHERE w.run_id = $1 AND w.output->'event'->>'callId' = c.id)
       AND NOT EXISTS (SELECT 1 FROM recipe_step_runs s
         WHERE s.id = c.step_run_id AND s.status IN ('pending', 'waiting', 'running'))
     ORDER BY c.created_at DESC LIMIT 1`,
    [runId],
  );
  const c = rows[0];
  if (!c) return null;
  const event = { ...(c.extracted || {}), callId: c.id, providerCallId: c.provider_call_id, runId, status: c.status, summary: c.summary };
  return { which: 'event', event, reply: event, replies: [event], noReply: [] };
}

async function completeWaitingEventStep(db, sr, given, { now }) {
  const output = sr.waiting_for?.saveTo ? { ...given, tableId: sr.waiting_for.saveTo } : given;
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run) return;
  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);

  // Two answers can arrive at once. Only the first one moves the run on.
  const { rows: won } = await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1 AND status = 'waiting' RETURNING id`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  );
  if (!won.length) return;
  await updateRunContextStep(db, run, sr.step_id, output);
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor: 'engine',
    type: 'event.matched',
    detail: { stepId: sr.step_id, which: output.which },
  });

  const outcome = output.which === 'timeout' ? 'onTimeout' : 'onSuccess';
  const nextId = step ? resolveNextStepId(step, outcome, steps) : null;
  const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
  await enqueueStep(db, run, nextStep, { now });
}

/** Nobody answered and the step may ring again: puts it back for later. Returns true when it did. */
async function ringAgain(db, run, sr, status, { now }) {
  if (!UNANSWERED.includes(status)) return false;
  const step = ((await getRunVersionSnapshot(db, run)).steps || []).find((s) => s.id === sr.step_id);
  if (canonicalStepType(step?.type) !== 'call.place' || !retriesOf(step.config)) return false;
  const made = (await db.query("SELECT count(*)::int AS n FROM call_records WHERE step_run_id = $1 AND direction = 'outbound'", [sr.id])).rows[0].n;
  if (made > retriesOf(step.config)) return false;
  const wakeAt = new Date(now.getTime() + retryHours(step.config, await setting(db, 'recipe_limits')) * 3600000).toISOString();
  const why = `${{ busy: 'The line was busy', voicemail: 'It went to voicemail' }[status] || 'No answer'}. Ringing again, try ${made + 1} of ${retriesOf(step.config) + 1}.`;
  // A new key, or the call service would hand back the call that nobody answered.
  const { rows } = await db.query(
    `UPDATE recipe_step_runs SET status = 'pending', waiting_for = NULL, wake_at = $2, error = $3, defer_reason = 'call_retry', run_now_at = NULL, lease_until = NULL,
       idempotency_key = $4, updated_at = $5 WHERE id = $1 AND status = 'waiting' RETURNING id`,
    [sr.id, wakeAt, why, `${sr.idempotency_key || sr.id}:try-${made + 1}`, now.toISOString()]);
  if (!rows.length) return false;
  await keepAlive(db, run, wakeAt);
  await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'call.retry_scheduled', detail: { stepId: sr.step_id, status, attempt: made + 1, retryAt: wakeAt } });
  return true;
}

export async function handleCallStepWake(db, callRecord, { providers = null, now = new Date(), baseUrl = '' } = {}) {
  if (!callRecord?.step_run_id && !callRecord?.provider_call_id) return null;
  const sr = callRecord.step_run_id
    ? (await db.query("SELECT * FROM recipe_step_runs WHERE id = $1 AND status = 'waiting'", [callRecord.step_run_id])).rows[0]
    : (await db.query(
        "SELECT * FROM recipe_step_runs WHERE status = 'waiting' AND waiting_for->>'providerCallId' = $1 LIMIT 1",
        [callRecord.provider_call_id],
      )).rows[0];
  if (!sr || sr.waiting_for?.providerCallId !== callRecord.provider_call_id) return null;
  if (callRecord.run_id && callRecord.run_id !== sr.run_id) return null;

  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run || !['running','waiting'].includes(run.status)) return null;
  if (await ringAgain(db, run, sr, callRecord.status, { now })) return { retrying: true, runId: run.id };

  const output = {
    callId: callRecord.id,
    providerCallId: callRecord.provider_call_id,
    status: callRecord.status,
    summary: callRecord.summary,
    ...(callRecord.extracted || {}),
  };

  const commitCheck = checkPostCallCommitment(run, callRecord.extracted);
  if (commitCheck.needsApproval) {
    const prov = providers || await createProviders({ db, dryRun: run.dry_run, webhookBaseUrl: baseUrl });
    await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers: prov, baseUrl, now });
    return { waitingApproval: true, runId: run.id };
  }

  const { rows: won } = await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1 AND status = 'waiting' RETURNING id`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  );
  if (!won.length) return null;
  if (sr.parent_step_run_id) {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
  } else {
    await updateRunContextStep(db, run, sr.step_id, output);
    const recipe = await getRunVersionSnapshot(db, run);
    const step = (recipe.steps || []).find((s) => s.id === sr.step_id);
    const nextId = step ? resolveNextStepId(step, 'onSuccess', recipe.steps || []) : null;
    const nextStep = nextId ? (recipe.steps || []).find((s) => s.id === nextId) : null;
    await enqueueStep(db, run, nextStep, { now });
  }
  return { woken: true, runId: run.id };
}

// --- Core Execution Helpers ---

async function updateRunContextStep(db, run, stepId, output) {
  const fresh = (await db.query('SELECT context FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
  const ctx = { ...(fresh?.context || run.context || {}) };
  ctx.steps = { ...(ctx.steps || {}), [stepId]: { output } };
  run.context = ctx;
  await db.query('UPDATE recipe_runs SET context = $2, updated_at = now() WHERE id = $1', [run.id, JSON.stringify(ctx)]);
}

export function resolveNextStepId(step, outcome, steps) {
  if (!step) return null;
  // A wait that fills a table has something to show when time runs out, so it carries on unless told where to go.
  // So does a wait for a list: whoever has not answered by then is listed as missing.
  if (outcome === 'onTimeout' && (step.config?.saveTo || ['for_each', 'wait.all'].includes(step.type)) && step.next?.onTimeout === undefined && step.next?.onFailure === undefined) outcome = 'onSuccess';
  if (step.next && typeof step.next === 'object') {
    if (step.next[outcome] !== undefined) return step.next[outcome];
    if ((outcome === 'onTimeout' || outcome === 'onExpired') && step.next.onFailure !== undefined) {
      return step.next.onFailure;
    }
    if (outcome === 'onSuccess' && step.config?.end !== true) {
      const idx = steps.findIndex((s) => s.id === step.id);
      return idx >= 0 && idx + 1 < steps.length ? steps[idx + 1].id : null;
    }
    return null;
  }
  if (outcome === 'onSuccess') {
    if (typeof step.next === 'string') return step.next;
    if (step.next === null || step.config?.end === true) return null;
    const idx = steps.findIndex((s) => s.id === step.id);
    return idx >= 0 && idx + 1 < steps.length ? steps[idx + 1].id : null;
  }
  return null;
}

/** One notice per step, however often the step is tried. */
async function addTodayNotice(db, { run, sr, title, message, priority }) {
  const { rows } = await db.query(
    `INSERT INTO today_notices (id, title, message, run_id, step_run_id, record_type, record_id, as_priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (step_run_id) DO NOTHING RETURNING id`,
    [newId(), String(title).slice(0, 200), String(message).slice(0, 2000), run.id, sr.id, run.record_type, run.record_id, priority],
  );
  if (rows.length) await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'today.notice', detail: { noticeId: rows[0].id, title } });
}

export async function listTodayNotices(db) {
  return (await db.query(
    `SELECT n.*, r.name AS recipe_name FROM today_notices n
     LEFT JOIN recipe_runs u ON u.id = n.run_id LEFT JOIN recipes r ON r.id = u.recipe_id
     WHERE n.dismissed_at IS NULL ORDER BY n.created_at DESC LIMIT 50`,
  )).rows;
}

export async function dismissTodayNotice(db, id, { actor = 'owner' } = {}) {
  const { rows } = await db.query(
    'UPDATE today_notices SET dismissed_at = COALESCE(dismissed_at, now()) WHERE id = $1 RETURNING *', [id]);
  if (!rows.length) throw notFound('Notice not found');
  await writeRecipeAudit(db, { runId: rows[0].run_id, actor, type: 'today.notice_cleared', detail: { noticeId: id } });
  return rows[0];
}

/** Keeps a run, and the run it is a branch of, open until at least a day after something it is waiting for. */
async function keepAlive(db, run, until) {
  await db.query('UPDATE recipe_runs SET expires_at = greatest(expires_at, $2::timestamptz) WHERE id = ANY($1) AND expires_at IS NOT NULL',
    [[run.id, run.parent_run_id].filter(Boolean), new Date(new Date(until).getTime() + 86400000).toISOString()]);
}

async function enqueueStep(db, run, step, { now = new Date() } = {}) {
  if (!step) {
    if (!run.parent_run_id && await openBranches(db, run.id)) {
      // The steps after the list are done, but somebody in it isn't.
      await db.query("UPDATE recipe_runs SET status = 'waiting', current_step_id = NULL, updated_at = $2 WHERE id = $1", [run.id, now.toISOString()]);
      return null;
    }
    await db.query(
      `UPDATE recipe_runs SET status = 'completed', current_step_id = NULL, finished_at = $2, updated_at = $2 WHERE id = $1`,
      [run.id, now.toISOString()],
    );
    await writeRecipeAudit(db, {
      runId: run.id,
      actor: 'engine',
      type: 'run.completed',
      detail: {},
    });
    return null;
  }
  // A recipe can come back to a step it has already done. Each time round is a new pass, with its own approval,
  // messages and result. A step still in hand is never started twice.
  const { rows: [seen] } = await db.query(
    `SELECT count(*)::int AS n, coalesce(bool_or(status IN ('pending', 'waiting', 'running')), false) AS open
     FROM recipe_step_runs WHERE run_id = $1 AND step_id = $2 AND parent_step_run_id IS NULL`, [run.id, step.id]);
  const srId = newId();
  if (!seen.open) {
    const pass = seen.n + 1;
    if (pass > MAX_PASSES) {
      const error = `This step has run ${MAX_PASSES} times, so the recipe was stopped. Check the steps that lead back to it.`;
      await db.query(`INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, pass, error, finished_at, idempotency_key)
        VALUES ($1, $2, $3, 'failed', 1, $4, $5, $6, $7) ON CONFLICT (idempotency_key) DO NOTHING`,
      [srId, run.id, step.id, pass, error, now.toISOString(), `${run.id}:${step.id}:${pass}:root`]);
      await db.query("UPDATE recipe_runs SET status = 'failed', current_step_id = $2, finished_at = $3, updated_at = $3 WHERE id = $1", [run.id, step.id, now.toISOString()]);
      await stopBranches(db, { parentId: run.id, now });
      await writeRecipeAudit(db, { runId: run.id, stepRunId: srId, actor: 'engine', type: 'step.failed', detail: { stepId: step.id, code: 'too_many_passes', error } });
      return null;
    }
    await db.query(
      `INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, pass, idempotency_key)
       VALUES ($1, $2, $3, 'pending', 1, $4, $5)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [srId, run.id, step.id, pass, `${run.id}:${step.id}:${pass}:root`],
    );
  }
  await db.query(
    `UPDATE recipe_runs SET status = 'running', current_step_id = $2, updated_at = $3 WHERE id = $1`,
    [run.id, step.id, now.toISOString()],
  );
  return srId;
}

/** Moves on the steps waiting for a list, and finishes runs whose last branch has. Returns how many moved. */
async function settleBranches(db, { now, onlyRunId = null }) {
  let moved = await stopBranches(db, { now });
  const { rows } = await db.query(
    `SELECT s.* FROM recipe_step_runs s JOIN recipe_runs r ON r.id = s.run_id
     WHERE s.status = 'waiting' AND s.waiting_for->>'branchesOf' IS NOT NULL AND r.status IN ('running', 'waiting')
       AND ($1::text IS NULL OR r.id = $1 OR r.id = (SELECT parent_run_id FROM recipe_runs WHERE id = $1))`, [onlyRunId]);
  for (const sr of rows) {
    const out = await branchResults(db, sr.waiting_for.branchesOf);
    if (!branchesReady(out, sr.waiting_for.until)) continue;
    await completeWaitingEventStep(db, sr, { which: 'all', ...out }, { now });
    moved += 1;
  }
  const done = await db.query(
    `UPDATE recipe_runs r SET status = 'completed', finished_at = $1, updated_at = $1
     WHERE r.status = 'waiting' AND r.current_step_id IS NULL AND r.parent_run_id IS NULL
       AND EXISTS (SELECT 1 FROM recipe_runs b WHERE b.parent_run_id = r.id)
       AND NOT EXISTS (SELECT 1 FROM recipe_runs b WHERE b.parent_run_id = r.id AND NOT (b.status = ANY($2)))
       AND NOT EXISTS (SELECT 1 FROM recipe_step_runs s WHERE s.run_id = r.id AND s.status IN ('pending', 'waiting', 'running')) RETURNING r.id`,
    [now.toISOString(), FINISHED]);
  for (const r of done.rows) await writeRecipeAudit(db, { runId: r.id, actor: 'engine', type: 'run.completed', detail: {} });
  return moved + done.rows.length;
}

async function maybeFinishFanOutParent(db, parentStepRunId, { now = new Date() } = {}) {
  const siblings = (await db.query(
    'SELECT * FROM recipe_step_runs WHERE parent_step_run_id = $1 ORDER BY item_index ASC NULLS FIRST',
    [parentStepRunId],
  )).rows;
  if (!siblings.length) return;
  const allDone = siblings.every((s) => ['succeeded', 'failed', 'skipped'].includes(s.status));
  if (!allDone) return;

  const parent = (await db.query('SELECT * FROM recipe_step_runs WHERE id = $1', [parentStepRunId])).rows[0];
  if (!parent || !['waiting', 'succeeded'].includes(parent.status)) return;

  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [parent.run_id])).rows[0];
  if (!run || ['cancelled', 'expired', 'completed', 'failed'].includes(run.status)) return;

  const items = siblings.map((s) => ({
    ...(s.output || {}),
    item: s.item_value,
    status: s.status,
  }));
  const threads = items
    .filter((o) => o.threadId)
    .map((o) => ({ threadId: o.threadId, mailbox: o.mailbox, to: o.to, item: o.item }));
  const output = { items, threads, count: items.length };

  await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
    [parent.id, JSON.stringify(output), now.toISOString()],
  );
  await updateRunContextStep(db, run, parent.step_id, output);

  if (parent.status === 'succeeded') {
    // One item was retried after the run had moved on. Put the run back to where it was.
    const { rows: [left] } = await db.query(
      `SELECT count(*) FILTER (WHERE status IN ('pending','waiting','running'))::int AS open,
         count(*) FILTER (WHERE status = 'failed' AND parent_step_run_id IS NULL AND step_id = $2)::int AS failed
       FROM recipe_step_runs WHERE run_id = $1`, [run.id, run.current_step_id]);
    if (!left.open) {
      await db.query('UPDATE recipe_runs SET status = $2, finished_at = $3, updated_at = $3 WHERE id = $1',
        [run.id, left.failed ? 'failed' : 'completed', now.toISOString()]);
    }
    return;
  }

  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === parent.step_id);
  const nextId = step ? resolveNextStepId(step, 'onSuccess', steps) : null;
  const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
  await enqueueStep(db, run, nextStep, { now });
}

async function triggerPostCallApproval(db, run, sr, output, reasons, { providers, baseUrl, now }) {
  const title = 'Check what was agreed on the call';
  const summary = `${reasons.join(' ')} Summary: ${output.summary || ''}`.trim();
  const approval = await createApproval(
    db,
    {
      kind: 'call',
      title,
      summary,
      payload: { runId: run.id, stepRunId: sr.id, stepId: sr.step_id, callOutput: output, reasons },
      record_type: 'recipe_run',
      record_id: run.id,
      executor: 'nectaros',
      expiresInHours: 24,
      dedupe_key: `post-call-approval:${sr.id}`,
    },
    { actor: 'engine', way: 'recipe_call' },
  );
  const links = await createSignedApprovalLinks(db, approval.id, {
    choices: ['approve', 'reject'],
    expiresHours: 24,
    baseUrl,
  });
  await providers.notify.push({
    title,
    message: summary,
    priority: 'high',
    actions: links.links,
    runId: run.id,
    stepRunId: sr.id,
  });
  await db.query(
    `UPDATE recipe_step_runs SET status = 'waiting', waiting_for = $2, output = $3, wake_at = NULL, updated_at = $4 WHERE id = $1`,
    [sr.id, JSON.stringify({ approvalId: approval.id, postCallApproval: true }), JSON.stringify(output), now.toISOString()],
  );
  await db.query(
    `UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1`,
    [run.id, now.toISOString()],
  );
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor: 'safety',
    type: 'approval.post_call_required',
    detail: { approvalId: approval.id, reasons },
  });
}

async function executeIfAction(db, run, sr, rule, ctx, { providers, now }) {
  const action = rule?.action || 'custom';
  const note = rule?.note || rule?.condition || '';
  const summaryHint = Object.values(ctx?.steps || {})
    .map((s) => s?.output?.summary)
    .filter(Boolean)
    .slice(-1)[0] || '';

  if (action === 'update_calendar_viewing') {
    const startAt = ctx?.inputs?.startAt
      || Object.values(ctx?.steps || {}).map((s) => s?.output?.startAt).filter(Boolean).slice(-1)[0]
      || new Date(now.getTime() + 48 * 3600000).toISOString();
    const title = note || `Viewing: ${ctx?.property?.name || ctx?.inputs?.address || ctx?.inputs?.name || 'Property viewing'}`;
    const eventId = newId();
    await db.query(
      `INSERT INTO recipe_calendar_events (id, run_id, property_id, calendar, title, start_at, tentative)
       VALUES ($1, $2, $3, 'work', $4, $5, true)`,
      [eventId, run.id, run.property_id || null, title, startAt],
    );
    let viewingId = null;
    try {
      viewingId = newId();
      await db.query(
        `INSERT INTO viewings (id, deal_id, property_id, title, address, scheduled_for, status, event_type, source, notes, contact_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'scheduled', 'viewing', 'nectaros', $7, $8)`,
        [
          viewingId,
          run.record_type === 'deal' ? run.record_id : (ctx?.inputs?.dealId || null),
          run.property_id || null,
          title,
          ctx?.property?.address || ctx?.inputs?.address || null,
          startAt,
          summaryHint || note || null,
          run.record_type === 'contact' ? run.record_id : (ctx?.inputs?.contactId || null),
        ],
      );
    } catch {
      viewingId = null;
    }
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor: 'ai',
      type: 'if.calendar_viewing',
      detail: { eventId, viewingId, title, startAt },
    });
    return { action, eventId, viewingId, title, startAt };
  }

  if (action === 'attach_invoice_to_property') {
    const text = note || summaryHint || 'Invoice received during recipe run.';
    let logEntryId = null;
    if (run.property_id) {
      logEntryId = newId();
      await db.query(
        `INSERT INTO property_log_entries (id, property_id, run_id, entry_type, text, created_by)
         VALUES ($1, $2, $3, 'invoice', $4, 'ai')`,
        [logEntryId, run.property_id, run.id, text],
      );
    }
    await providers.notify.push({
      title: 'Invoice received',
      message: text,
      priority: 'default',
      runId: run.id,
      stepRunId: sr.id,
    });
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor: 'ai',
      type: 'if.invoice_attached',
      detail: { logEntryId, propertyId: run.property_id || null, text },
    });
    return { action, logEntryId, propertyId: run.property_id || null, text };
  }

  if (action === 'notify_owner') {
    const title = note || 'Recipe condition matched';
    const message = summaryHint || note || `Condition matched in step ${sr.step_id}.`;
    await providers.notify.push({
      title,
      message,
      priority: 'high',
      runId: run.id,
      stepRunId: sr.id,
    });
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor: 'ai',
      type: 'if.owner_notified',
      detail: { title, message },
    });
    return { action, title, message };
  }

  if (action === 'draft_reply_to_drafts') {
    const recipientEmail = ctx?.inputs?.email || ctx?.inputs?.contact?.email || ctx?.inputs?.agentEmail || '';
    const recipientName = ctx?.inputs?.name || ctx?.inputs?.contact?.name || ctx?.inputs?.agentName || '';
    const fallbackBody = `Hello${recipientName ? ` ${recipientName}` : ''},\n\nThank you for your reply${summaryHint ? ` (${summaryHint})` : ''}. ${note || 'I will review the details and get back to you shortly.'}\n\nKind regards,\n${ctx?.owner?.name || 'Property Owner'}`;
    let draftSubject = `Re: ${ctx?.inputs?.subject || ctx?.inputs?.job || 'Follow-up'}`;
    let draftBody = fallbackBody;
    try {
      const llmDraft = await providers.llm.decide({
        prompt: `Write a short polite UK English email reply draft (keys: subject, body). Context note: ${note || 'Respond to latest update'}.`,
        context: { inputs: ctx?.inputs, summaryHint },
      });
      if (llmDraft?.body && typeof llmDraft.body === 'string' && llmDraft.body.trim()) {
        draftBody = llmDraft.body.trim();
      }
      if (llmDraft?.subject && typeof llmDraft.subject === 'string' && llmDraft.subject.trim()) {
        draftSubject = llmDraft.subject.trim();
      }
    } catch {
      // keep fallback
    }

    let emailId = ctx?.inputs?.emailId || null;
    if (!emailId && recipientEmail) {
      const found = (await db.query(
        'SELECT id FROM emails WHERE lower(from_address) = lower($1) ORDER BY received_at DESC LIMIT 1',
        [recipientEmail],
      )).rows[0];
      emailId = found?.id || null;
    }
    if (!emailId) {
      emailId = newId();
      await db.query(
        `INSERT INTO emails (id, message_id, direction, from_address, from_name, to_addresses, subject, body_text, property_id, status)
         VALUES ($1, $2, 'in', $3, $4, $5, $6, $7, $8, 'read')`,
        [
          emailId,
          `<recipe-if-${emailId}@nectaros.local>`,
          recipientEmail || 'contact@sample.local',
          recipientName || null,
          [],
          draftSubject,
          summaryHint || note || 'Recipe condition trigger',
          run.property_id || null,
        ],
      );
    }
    const draftId = newId();
    await db.query(
      `INSERT INTO email_drafts (id, email_id, to_addresses, subject, body, source, status, ai_body)
       VALUES ($1, $2, $3, $4, $5, 'ai', 'draft', $5)`,
      [draftId, emailId, recipientEmail ? [recipientEmail] : [], draftSubject, draftBody],
    );
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor: 'ai',
      type: 'if.draft_saved',
      detail: { draftId, emailId, to: recipientEmail, subject: draftSubject },
    });
    return { action, draftId, emailId, subject: draftSubject, body: draftBody };
  }

  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor: 'ai',
    type: 'if.rule_matched',
    detail: { action, condition: rule?.condition || rule?.label || '', note },
  });
  return { action, note };
}

// --- Step Execution (all step types) ---

export async function resolveRecipeStepAi(db, { stepAgent = null, recipeAgent = null, fn = 'recipes', env = process.env } = {}) {
  const chosen = String(stepAgent || recipeAgent || '').trim();
  if (chosen) {
    try {
      const resolved = await researchAgent(db, chosen, env);
      if (resolved?.url && resolved?.model) return { ...resolved, agentId: chosen };
    } catch {
      // Fall through to default function agent if the explicitly picked agent is unavailable.
    }
  }
  return resolveAiForFunction(db, fn, { env });
}

async function requireActiveContacts(db, ids) {
  const contacts = ids.filter(id=>typeof id==='string' && id && !id.startsWith('sample-'));
  if (contacts.length && (await db.query('SELECT id FROM contacts WHERE id=ANY($1) AND deleted_at IS NOT NULL LIMIT 1',[contacts])).rows.length)
    throw badRequest('Restore the archived contact before running this action.');
}

async function executeStep(db, run, sr, step, { providers, now, baseUrl, steps = [], recipe = null, logger = null }) {
  const ctx = {
    ...(run.context || {}),
    inputs: run.inputs || {},
    item: sr.item_value || run.context?.item || null,
    run: { id: run.id, dryRun: run.dry_run, limits: run.limits },
    now: now.toISOString(),
  };

  // Defer execution on configured blackout dates (unless this is a dry run).
  if (!run.dry_run) {
    const blackoutDates = Array.isArray(run.limits?.blackoutDates) ? run.limits.blackoutDates : [];
    if (blackoutDates.length && isBlackoutDay(now, blackoutDates) && !['wait.duration', 'wait.event'].includes(canonicalStepType(step.type))) {
      const nextWake = nextNonBlackoutDate(new Date(now.getTime() + 86400000), blackoutDates);
      nextWake.setUTCHours(9, 0, 0, 0);
      return { status: 'waiting', waitingFor: { blackout: true }, wakeAt: nextWake.toISOString() };
    }
    // Check recipe goal before running the next step.
    if (run.recipe_id && ctx.record) {
      const snapRecipe = await getRunVersionSnapshot(db, run).catch(() => null);
      if (snapRecipe && await isGoalMet(db, snapRecipe, ctx.record)) {
        await markRunGoalMet(db, run, { actor: 'engine', now });
        return { status: 'cancelled', output: { goalMet: true } };
      }
    }
  }

  // Fan-out if config.forEach (or step.forEach) is defined on a root step run
  // {{contact.…}} is the attached contact; without one it is the person this step is dealing with.
  const attachedContact = ctx.contact;
  const rawConfig = step.config || {};
  let forEachExpr = rawConfig.forEach || step.forEach;
  if (!forEachExpr && sr.item_index===null && !ctx.item && canonicalStepType(step.type)==='email.send' &&
      (attachedContact ? /^\{\{\s*item\.email\s*\}\}$/ : /^\{\{\s*(item|contact)\.email\s*\}\}$/).test(rawConfig.to || '')) {
    const sources=Object.values(ctx.steps || {}).filter(s=>s.output?.source==='research.find');
    if(sources.length>1) throw badRequest('Choose who gets it: there is more than one search for people');
    if(sources.length===1) {
      const matches=sources[0].output.items;
      if(!matches.length || matches.some(c=>!c.email && !(rawConfig.channel==='auto' && c.phone)))
        throw badRequest('Check the search results. Every supplier needs an email address or a phone for Auto.');
      forEachExpr=matches;
    } else if (ctx.inputs.email) ctx.item=ctx.inputs;
  }
  if(!forEachExpr && !ctx.item && ctx.inputs.phone && /^\{\{(item|contact)\.phone\}\}$/.test(rawConfig.to || '')) ctx.item=ctx.inputs;
  if (!attachedContact) ctx.contact = ctx.item || (ctx.inputs.email || ctx.inputs.phone ? ctx.inputs : undefined);
  if (forEachExpr && sr.item_index === null) {
    const rawItems = Array.isArray(forEachExpr) ? forEachExpr : resolveTemplates(forEachExpr, ctx);
    const items = Array.isArray(rawItems) ? rawItems : (rawItems ? [rawItems] : []);
    if (!items.length) {
      return { status: 'succeeded', output: { items: [], threads: [], count: 0 } };
    }
    for (let i = 0; i < items.length; i += 1) {
      await db.query(
        `INSERT INTO recipe_step_runs (id, run_id, step_id, parent_step_run_id, item_index, item_value, status, attempt, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', 1, $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [newId(), run.id, step.id, sr.id, i, JSON.stringify(items[i]), `${run.id}:${step.id}:${sr.pass || 1}:${i}`],
      );
    }
    return {
      status: 'waiting',
      waitingFor: { fanOut: true, total: items.length },
      wakeAt: null,
    };
  }

  if (['call.place','sms.send','email.send'].includes(canonicalStepType(step.type)) &&
      /lastCall|record_last_call|(record|call)[.](summary|action_items)/.test(JSON.stringify([rawConfig.to,rawConfig.phone,rawConfig.contactId]))) {
    throw badRequest('Choose a recipient independently of call history.');
  }
  // Replies still being read into a table are waited for, so the steps after see all of them.
  if (!run.dry_run && await stillReading(db, rootId(run))) return { status: 'deferred', wakeAt: new Date(now.getTime() + 15000).toISOString(), error: 'Reading the replies into your table.', reason: 'reading' };
  const tableIds = tablesIn(rawConfig);
  if (tableIds.length) ctx.tables = await tablesForStep(db, tableIds, { run, steps: ctx.steps });
  const cfg = resolveTemplates(rawConfig, ctx);
  await requireActiveContacts(db, [run.record_type==='contact' && run.record_id, ctx.inputs.contactId, ctx.inputs.contact_id, cfg.contactId, cfg.contact_id, ctx.contact?.id, ctx.item?.id]);
  sr.resolved_config = cfg;
  await db.query(
    'UPDATE recipe_step_runs SET resolved_config = $2, updated_at = now() WHERE id = $1',
    [sr.id, JSON.stringify(cfg)],
  );

  const stepType = canonicalStepType(step.type);
  // The lease and persisted deadline survive reloads and worker restarts. An
  // approval receipt poll is part of the same action, not another dispatch.
  if (!run.dry_run && !sr.countdown_until && !stepType.startsWith('wait.') &&
      (!['if','branch'].includes(stepType) || cfg.rules?.some(r=>r.action && r.action!=='custom'))) {
    const wakeAt = new Date(now.getTime()+20000).toISOString();
    await db.query('UPDATE recipe_step_runs SET countdown_until=$2,countdown_type=$3 WHERE id=$1',[sr.id,wakeAt,stepType]);
    await writeRecipeAudit(db,{runId:run.id,stepRunId:sr.id,actor:'engine',type:'action.countdown',detail:{stepType,wakeAt}});
    return {status:'deferred',wakeAt};
  }

  // Run now lifts the call hours for the attempt the owner asked for, not for later ones.
  const askedNow = sr.run_now_at && now.getTime() - new Date(sr.run_now_at).getTime() < 10 * 60000;
  const hoursRule = askedNow ? false : undefined;

  // A text or call that has to wait is put in front of the owner like any other approval.
  const tell = async (a) => {
    const { links } = await createSignedApprovalLinks(db, a.id, { choices: ['approve', 'reject'], expiresHours: 72, baseUrl });
    await providers.notify.push({ title: a.title, message: a.summary, priority: 'high', actions: links, approvalId: a.id, url: baseUrl ? `${baseUrl}/#/recipes/runs/${run.id}` : null, runId: run.id, stepRunId: sr.id });
    await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'approval.requested', detail: { approvalId: a.id, title: a.title } });
  };

  switch (stepType) {
    case 'data.read':
    case 'data.process': {
      const { executeDataStep } = await import('./dataSteps.js');
      return {status:'succeeded', output:await executeDataStep(db,{run,cfg,stepType,now})};
    }
    case 'research.find': {
      const count = Math.max(1, Math.min(20, Number(cfg.count) || 3));
      const trade = String(cfg.trade || '').trim();
      const query = String(cfg.query || trade || '').trim();
      const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 2);

      const { rows: allContacts } = await db.query(
        'SELECT * FROM contacts WHERE deleted_at IS NULL AND do_not_call = false ORDER BY core_team DESC, name ASC',
      );
      const matched = allContacts.filter((c) => {
        const hay = `${c.name} ${c.company || ''} ${c.kind || ''} ${(c.trades || []).join(' ')} ${(c.tags || []).join(' ')} ${c.notes || ''}`.toLowerCase();
        if (trade && (c.trades || []).some((t) => t.toLowerCase().includes(trade.toLowerCase()))) return true;
        return terms.some((term) => hay.includes(term));
      });

      const items = matched.slice(0, count).map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company || c.name,
        email: c.email || null,
        phone: c.phone || null,
        trades: c.trades || [],
        sample: false,
      }));

      if (items.length < count && run.dry_run) {
        const label = trade || query || 'Supplier';
        const capLabel = label.charAt(0).toUpperCase() + label.slice(1);
        for (let idx = items.length + 1; idx <= count; idx += 1) {
          items.push({
            id: `sample-${step.id}-${idx}`,
            name: `Sample ${capLabel} ${idx} Ltd`,
            company: `Sample ${capLabel} ${idx} Ltd`,
            email: `sample.${idx}@sample.local`,
            phone: `+44770090010${idx}`,
            trades: trade ? [trade] : [],
            sample: true,
          });
        }
      }
      return { status: 'succeeded', output: { source:'research.find', items, count: items.length } };
    }

    case 'research.web': {
      const count = Math.max(1, Math.min(20, Number(cfg.count) || 5));
      const what = String(cfg.what || '').trim();
      if (!what) throw badRequest('Say what to look for.');
      if (run.dry_run) return { status: 'succeeded', output: sampleResults({ what, count }) };
      const args = { what, near: cfg.near ? String(cfg.near) : null, miles: Number(cfg.withinMiles) || null, count, needEmail: cfg.needEmail !== false, save: cfg.saveAsContacts === true, agent: cfg.agent || recipe?.default_ai_agent || null };
      const found = await lookInBackground(db, { key: `research:${sr.idempotency_key}:${sr.attempt || 1}`, args, ...(providers.findOnline ? { run: providers.findOnline } : {}) });
      if (!found) return { status: 'deferred', wakeAt: new Date(now.getTime() + 15000).toISOString(), error: 'Looking online. This can take a few minutes.', reason: 'research' };
      return { status: 'succeeded', output: found };
    }

    case 'for_each': {
      const items = await startBranches(db, { run, stepRun: sr, step, steps, cfg, now });
      await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'branches.started', detail: { stepId: step.id, count: items.length } });
      if (cfg.waitForAll === false) return { status: 'succeeded', output: { items, count: items.length, started: true, stepRunId: sr.id } };
      return { status: 'waiting', waitingFor: { branchesOf: sr.id, until: 'finished' }, wakeAt: Number(cfg.timeoutDays) > 0 ? new Date(now.getTime() + Number(cfg.timeoutDays) * 86400000).toISOString() : null };
    }

    case 'wait.all': {
      const from = ctx.steps?.[cfg.for]?.output?.stepRunId;
      if (!from) throw Object.assign(badRequest('Choose which “For each” step to wait for. It has to come first, and carry on without waiting.'), { noRetry: true });
      const ms = Number(cfg.timeoutDays) > 0 ? Number(cfg.timeoutDays) * 86400000 : Number(cfg.timeoutHours) > 0 ? Number(cfg.timeoutHours) * 3600000 : 0;
      return { status: 'waiting', waitingFor: { branchesOf: from, until: cfg.until === 'replied' ? 'replied' : 'finished' }, wakeAt: ms ? new Date(now.getTime() + ms).toISOString() : null };
    }

    case 'ask.choice': {
      const { approval, waitingFor, aliveUntil } = await askToChoose(db, { run, stepRun: sr, step, cfg, ctx, providers, now, baseUrl,
        signedLinks: async (id, { choices, hours }) => (await createSignedApprovalLinks(db, id, { choices: [...choices, 'reject'], expiresHours: hours, baseUrl })).links });
      await db.query("UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1", [run.id, now.toISOString()]);
      await keepAlive(db, run, aliveUntil);
      await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'approval.requested', detail: { approvalId: approval.id, title: approval.title, choices: waitingFor.choices.length } });
      return { status: 'waiting', waitingFor, wakeAt: null, pauseRunTransition: true };
    }

    case 'table.write':
      return { status: 'succeeded', output: await writeToTable(db, { run, stepRun: sr, cfg, item: ctx.item }) };

    case 'email.send':
    case 'sms.send': {
      let channel = stepType === 'sms.send' ? 'sms' : 'email';
      if (cfg.channel === 'auto') {
        const contactObj = cfg.contact && typeof cfg.contact === 'object'
          ? cfg.contact
          : { email: cfg.to || sr.item_value?.email, phone: cfg.phone || sr.item_value?.phone };
        channel = chooseAutoChannel(contactObj, { allowTime: true });
      }

      if (channel === 'call') {
        const phone = cfg.phone || cfg.to || sr.item_value?.phone;
        const gate = await checkSafetyGate(db, {
          run,
          step: sr,
          action: 'call.place',
          recipient: phone,
          contact: cfg.contact || null,
          now,
          dryRun: run.dry_run,
          enforceCallHours: hoursRule,
        });
        if (!gate.allowed) {
          if (gate.code === 'outside_call_hours' && gate.deferUntil) {
            return { status: 'deferred', wakeAt: gate.deferUntil, error: gate.reason, reason: 'call_hours' };
          }
          throw new SafetyBlockError(gate.code, gate.reason);
        }
        const disclosure = buildDisclosure(providers.ownerName);
        const callText = String(cfg.body || cfg.message || '');
        const permit = await permitDirect(db, { run, steps, step, sr, message: { channel: 'call', to: phone, body: callText }, name: cfg.contact?.name || sr.item_value?.name, provider: providers.calls, providers, tell, now });
        if (permit.wait) return permit.wait;
        const callRes = await sendWith(permit, (clearance) => providers.calls.placeCall({
          clearance,
          to: phone,
          contactName: cfg.contact?.name || sr.item_value?.name,
          disclosure,
          brief: callText,
          limits: run.limits,
          ownerName: providers.ownerName,
          scenario: run.mock_scenario || 'quote_given',
          runId: run.id,
          stepRunId: sr.id,
          idempotencyKey: sr.idempotency_key,
        }));
        if (callRes.immediateResult) {
          const saved = await processCallEvent(db, {
            ...callRes.immediateResult,
            runId: run.id,
            stepRunId: sr.id,
            contactId: gate.contact?.id || null,
            propertyId: run.property_id,
          }, { providers, now });
          const output = { channel: 'call', callId: saved.id, summary: saved.summary, ...(saved.extracted || {}) };
          const latestRun = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
          if (latestRun?.status === 'cancelled') {
            return { status: 'cancelled_by_dnc', output };
          }
          const commitCheck = checkPostCallCommitment(run, saved.extracted);
          if (commitCheck.needsApproval) {
            await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers, baseUrl, now });
            return { status: 'post_call_approval', output };
          }
          return { status: 'succeeded', output };
        }
        if (!run.dry_run) await queueCall(db,callRes,{phone:phone,contactId:gate.contact?.id,propertyId:run.property_id,runId:run.id,stepRunId:sr.id,now});
        return {
          status: 'waiting',
          waitingFor: { eventKind: 'call.completed', providerCallId: callRes.providerCallId },
          wakeAt: new Date(now.getTime() + ((run.limits?.maxCallMinutes || 8) + 5) * 60000).toISOString(),
        };
      }

      if (channel === 'sms') {
        const toPhone = cfg.to || cfg.phone || sr.item_value?.phone;
        const gate = await checkSafetyGate(db, {
          run,
          step: sr,
          action: 'sms.send',
          recipient: toPhone,
          contact: cfg.contact || null,
          now,
          dryRun: run.dry_run,
        });
        if (!gate.allowed) throw new SafetyBlockError(gate.code, gate.reason);
        const text = String(cfg.body || cfg.message || '');
        const permit = await permitDirect(db, { run, steps, step, sr, message: { channel: 'text', to: toPhone, body: text }, name: cfg.contact?.name || sr.item_value?.name, provider: providers.sms, providers, tell, now });
        if (permit.wait) return permit.wait;
        const smsRes = await sendWith(permit, (clearance) => providers.sms.sendSms({
          clearance,
          to: toPhone,
          body: text,
          idempotencyKey: sr.idempotency_key,
          runId: run.id,
          stepRunId: sr.id,
        }));
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: sr.id,
          actor: 'engine',
          type: 'sms.sent',
          detail: { to: toPhone, messageId: smsRes.messageId },
        });
        return { status: 'succeeded', output: { ...smsRes, channel: 'sms' } };
      }

      const toEmail = cfg.to || sr.item_value?.email;
      const gate = await checkSafetyGate(db, {
        run,
        step: sr,
        action: 'email.send',
        recipient: toEmail,
        contact: cfg.contact || null,
        now,
        dryRun: run.dry_run,
      });
      if (!gate.allowed) throw new SafetyBlockError(gate.code, gate.reason);

      const thread = cfg.replyTo ? await threadToAnswer(db, ctx.steps?.[cfg.replyTo]?.output) : {};
      const emailRes = await providers.email.send({
        runId: run.id,
        stepRunId: sr.id,
        account: cfg.account || null,
        to: toEmail,
        subject: cfg.subject || 'Update',
        body: cfg.body || cfg.message || '',
        idempotencyKey: sr.idempotency_key,
        ...thread,
      });
      if (emailRes.queuedApprovalId) {
        const queued = (await db.query('SELECT * FROM approvals WHERE id = $1', [emailRes.queuedApprovalId])).rows[0];
        // The first time round, an answer already given or a switch that is off lets it go. After that it waits for the owner.
        if (queued) await letGo(db, queued, { run, steps, step, fresh: sr.defer_reason !== 'delivery', providers });
        const delivery = (await db.query('SELECT status,result,executor FROM approvals WHERE id=$1',[emailRes.queuedApprovalId])).rows[0];
        emailRes.sentAtOnce = delivery?.executor === 'webhook';
        if (['approved','pending'].includes(delivery?.status)) {
          return {status:'deferred',wakeAt:new Date(now.getTime()+60000).toISOString(),error:delivery.status==='pending' ? 'Waiting for you to approve this email.' : 'Approved. Waiting for the email to be sent.',reason:'delivery'};
        }
        if (delivery?.status !== 'done') throw Object.assign(new Error(`This email was not sent${delivery?.result?.error ? `: ${String(delivery.result.error).slice(0,200)}` : '.'}`),{noRetry:true});
        emailRes.mailbox = String(delivery.result?.mailbox || '').trim().toLowerCase() || undefined;
        emailRes.messageId = delivery.result?.rfcMessageId || delivery.result?.messageId || emailRes.messageId;
        emailRes.threadId = delivery.result?.threadId || emailRes.threadId;
      }
      if (!run.dry_run && emailRes.sentAtOnce) {
        await recordDelivery(db,emailRes,{runId:run.id,to:emailRes.to,subject:emailRes.subject,body:cfg.body || cfg.message || ''},'engine');
      }
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'email.sent',
        detail: { to: emailRes.to, threadId: emailRes.threadId, messageId: emailRes.messageId },
      });
      return { status: 'succeeded', output: { ...emailRes, channel: 'email' } };
    }

    case 'call.place': {
      const toPhone = cfg.to || sr.item_value?.phone || (rawConfig.to==='{{item.phone}}' && !sr.item_value ? ctx.inputs.phone : null);
      const contactId = cfg.contactId || sr.item_value?.id || (toPhone && toPhone===ctx.inputs.phone ? ctx.inputs.contactId : null);
      let contact = null;
      if (contactId && !String(contactId).startsWith('sample-')) {
        contact = (await db.query('SELECT * FROM contacts WHERE id = $1', [contactId])).rows[0] || null;
      }
      const gate = await checkSafetyGate(db, {
        run,
        step: sr,
        action: 'call.place',
        recipient: toPhone,
        contact,
        now,
        dryRun: run.dry_run,
        enforceCallHours: hoursRule,
      });
      if (!gate.allowed) {
        if (gate.code === 'outside_call_hours' && gate.deferUntil) {
          return { status: 'deferred', wakeAt: gate.deferUntil, error: gate.reason, reason: 'call_hours' };
        }
        // On a second try, a limit on calls is no reason to fail: a daily one is waited out, and the run's own ends the tries.
        const last = (await db.query("SELECT * FROM call_records WHERE step_run_id = $1 AND direction = 'outbound' AND status = ANY($2) ORDER BY started_at DESC LIMIT 1", [sr.id, UNANSWERED])).rows[0];
        if (last && ['contact_daily_limit', 'daily_call_limit'].includes(gate.code)) {
          const p = londonParts(now);
          return { status: 'deferred', wakeAt: londonLocalToUtcDate(p.year, p.month, p.day + 1, 0, 5).toISOString(), error: `${gate.reason} Ringing again tomorrow.`, reason: 'call_retry' };
        }
        if (last && gate.code === 'max_calls_per_run') return { status: 'succeeded', output: { callId: last.id, providerCallId: last.provider_call_id, status: last.status, summary: last.summary } };
        throw new SafetyBlockError(gate.code, gate.reason);
      }

      const disclosure = buildDisclosure(providers.ownerName);
      const contactName = cfg.contactName || sr.item_value?.name || gate.contact?.name || ctx.inputs.name;
      const brief = String(cfg.brief || cfg.goal || cfg.purpose || '');
      const permit = await permitDirect(db, { run, steps, step, sr, message: { channel: 'call', to: toPhone, body: brief }, name: contactName, provider: providers.calls, providers, tell, now });
      if (permit.wait) return permit.wait;
      const callRes = await sendWith(permit, (clearance) => providers.calls.placeCall({
        clearance,
        to: toPhone,
        contactName,
        disclosure,
        brief,
        limits: run.limits,
        ownerName: providers.ownerName,
        scenario: cfg.scenario || run.mock_scenario || 'quote_given',
        runId: run.id,
        stepRunId: sr.id,
        idempotencyKey: sr.idempotency_key,
      }));

      if (callRes.immediateResult) {
        const saved = await processCallEvent(db, {
          ...callRes.immediateResult,
          runId: run.id,
          stepRunId: sr.id,
          contactId: gate.contact?.id || null,
          propertyId: run.property_id,
        }, { providers, now });
        const output = {
          callId: saved.id,
          providerCallId: saved.provider_call_id,
          status: saved.status,
          summary: saved.summary,
          ...(saved.extracted || {}),
        };

        // Re-check if DNC cancelled the run during processCallEvent
        const latestRun = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
        if (latestRun?.status === 'cancelled') {
          return { status: 'cancelled_by_dnc', output };
        }

        const commitCheck = checkPostCallCommitment(run, saved.extracted);
        if (commitCheck.needsApproval) {
          await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers, baseUrl, now });
          return { status: 'post_call_approval', output };
        }
        return { status: 'succeeded', output };
      }

      if (!run.dry_run) await queueCall(db,callRes,{phone:toPhone,contactId:gate.contact?.id,propertyId:run.property_id,runId:run.id,stepRunId:sr.id,now});
      return {
        status: 'waiting',
        waitingFor: { eventKind: 'call.completed', providerCallId: callRes.providerCallId },
        wakeAt: new Date(now.getTime() + ((run.limits?.maxCallMinutes || 8) + 5) * 60000).toISOString(),
      };
    }

    case 'wait.duration': {
      const blackout = Array.isArray(run.limits?.blackoutDates) ? run.limits.blackoutDates : [];
      if (cfg.recheckOnWake && Array.isArray(cfg.recheckConditions) && cfg.recheckConditions.length && sr.output?.waitedOnce) {
        const checkTarget = ctx.record || ctx;
        const ok = evaluateEnrolment({ match: 'all', conditions: cfg.recheckConditions }, { record: checkTarget }).matched;
        if (!ok) {
          return { status: 'succeeded', output: { waited: true, rechecked: true, matched: false, skipped: true } };
        }
      }
      let wakeAtDate = null;
      if (cfg.mode === 'untilDate' && cfg.dateField) {
        const baseDate = getByPath(ctx, String(cfg.dateField)) ?? getByPath(ctx.record, String(cfg.dateField));
        wakeAtDate = computeDateWake({
          baseDate,
          offsetDays: cfg.offsetDays ?? 0,
          timeOfDay: cfg.timeOfDay || '09:00',
          blackoutDates: blackout,
        });
      } else if (cfg.mode === 'untilSchedule') {
        wakeAtDate = computeScheduleWake(now, {
          dayOfWeek: cfg.dayOfWeek ?? 'any',
          timeOfDay: cfg.timeOfDay || '09:00',
          blackoutDates: blackout,
        });
      }
      if (!wakeAtDate && cfg.until) {
        const parsed = Date.parse(String(cfg.until));
        if (Number.isFinite(parsed)) {
          wakeAtDate = nextNonBlackoutDate(new Date(parsed + (Number(cfg.offsetDays) || 0) * 86400000), blackout);
        }
      }
      if (!wakeAtDate) {
        let wakeAtMs = null;
        if (cfg.days != null) wakeAtMs = now.getTime() + Number(cfg.days) * 86400000;
        else if (cfg.hours != null) wakeAtMs = now.getTime() + Number(cfg.hours) * 3600000;
        else if (cfg.minutes != null) wakeAtMs = now.getTime() + Number(cfg.minutes) * 60000;
        else wakeAtMs = now.getTime() + Number(cfg.fallbackDays || 1) * 86400000;
        wakeAtDate = nextNonBlackoutDate(new Date(Math.max(now.getTime(), wakeAtMs)), blackout);
      }
      const wakeAt = new Date(Math.max(now.getTime(), wakeAtDate.getTime())).toISOString();
      return {
        status: 'waiting',
        waitingFor: { timer: true, ...(cfg.recheckOnWake ? { recheckOnWake: true } : {}) },
        wakeAt,
      };
    }

    case 'wait.event': {
      const chosenKind = cfg.kind || (cfg.eventKind === 'email_reply' ? 'email.reply' : cfg.eventKind);
      // Nothing chosen: a wait after a call, in a run that has sent no email, can only mean the call.
      const callDone = !chosenKind || chosenKind === 'call.completed' ? await finishedCallFor(db, run.id) : null;
      const emailed = Object.values(ctx.steps || {}).some((s) => s?.output?.threadId || s?.output?.threads);
      const eventKind = chosenKind || (callDone && !emailed && !cfg.matchThreadsFrom ? 'call.completed' : 'email.reply');
      if (isResultWait(eventKind)) {
        const want = await resultWanted(db, run, eventKind, cfg, now);
        if (!want && !run.dry_run) throw Object.assign(badRequest('Attach a property, or a record linked to one, so this step knows what to wait for.'), { noRetry: true });
        const ms = cfg.timeout ? parseDurationMs(cfg.timeout) : (Number(cfg.timeoutDays) ? Number(cfg.timeoutDays) * 86400000 : Number(cfg.timeoutHours || 24) * 3600000);
        const already = !run.dry_run && await resultFound(db, eventKind, want);
        if (already) return { status: 'succeeded', output: { which: 'event', ...already } };
        return { status: 'waiting', waitingFor: { eventKind, want }, wakeAt: new Date(now.getTime() + ms).toISOString() };
      }
      if (eventKind === 'call.completed' && callDone) return { status: 'succeeded', output: callDone };
      const timeoutMs = cfg.timeout
        ? parseDurationMs(cfg.timeout)
        : (Number(cfg.timeoutDays) ? Number(cfg.timeoutDays) * 86400000 : Number(cfg.timeoutHours || 24) * 3600000);
      const wakeAt = new Date(now.getTime() + timeoutMs).toISOString();

      let expectedThreads = [];
      let threadIds = [];
      const source = cfg.matchThreadsFrom || (eventKind === 'email.reply'
        ? Object.keys(ctx.steps || {}).reverse().find(k => ctx.steps[k]?.output?.threadId) : null);
      if (source && cfg.matchThreadsFrom && run.inputs && !run.dry_run) {
        const sent = ctx.steps?.[source]?.output;
        if (sent?.provider==='hermes' && sent.threadId?.startsWith('hermes-thread-') && sent.messageId?.endsWith('@nectaros.local>'))
          throw new SafetyBlockError('missing_receipt','The email was sent, but its sender did not report the message ID, so a reply can’t be matched to it. Check your Sent folder before following up.');
      }
      if (source) {
        const srcOut = ctx.steps?.[source]?.output;
        if (Array.isArray(srcOut?.threads)) {
          expectedThreads = srcOut.threads;
          threadIds = expectedThreads.map((t) => t.threadId).filter(Boolean);
        } else if (Array.isArray(srcOut?.items)) {
          expectedThreads = srcOut.items.filter((i) => i.threadId).map((i) => ({ threadId: i.threadId, mailbox: i.mailbox, to: i.to, item: i.item }));
          threadIds = expectedThreads.map((t) => t.threadId);
        } else if (srcOut?.threadId) {
          expectedThreads = [{ threadId: srcOut.threadId, mailbox: srcOut.mailbox, to: srcOut.to, item: null }];
          threadIds = [srcOut.threadId];
        }
      }

      return {
        status: 'waiting',
        waitingFor: {
          eventKind,
          // Replies kept in a table are waited for from everyone, unless a number was asked for.
          all: Boolean(cfg.all) || Number(cfg.atLeast) > 1 || Boolean(cfg.saveTo && !Number(cfg.atLeast)),
          ...(cfg.saveTo && !run.dry_run ? { saveTo: String(cfg.saveTo) } : {}),
          ...(Number(cfg.atLeast) > 1 ? { atLeast: Math.floor(Number(cfg.atLeast)) } : {}),
          requireThread: Boolean(source),
          threadIds,
          expectedThreads,
          matchedReplies: [],
        },
        wakeAt,
      };
    }

    case 'if': {
      const rules = Array.isArray(rawConfig.rules) ? rawConfig.rules : [];
      const actionsTaken = [];
      const matchedRules = [];
      let routeTarget = undefined;

      const exprMatched = new Set();
      const plainRules = [];
      rules.forEach((rule, idx) => {
        if (rule.when) {
          if (evaluateCondition(rule.when, ctx)) exprMatched.add(idx);
        } else if (rule.condition || rule.if || rule.label) {
          plainRules.push({ idx, rule });
        }
      });

      const aiMatched = new Set();
      if (plainRules.length && providers.llm?.evaluateIfRules) {
        const evalRes = await providers.llm.evaluateIfRules({
          rules: plainRules.map((p) => p.rule),
          context: ctx,
          prompt: cfg.prompt || step.name || '',
        });
        for (const subIdx of evalRes.matchedIndices || []) {
          const origIdx = plainRules[subIdx]?.idx;
          if (origIdx !== undefined) aiMatched.add(origIdx);
        }
      }

      for (let idx = 0; idx < rules.length; idx += 1) {
        if (!exprMatched.has(idx) && !aiMatched.has(idx)) continue;
        const rule = rules[idx];
        matchedRules.push(rule.condition || rule.when || rule.label || `rule_${idx}`);
        if (rule.action && rule.action !== 'custom') {
          actionsTaken.push(await executeIfAction(db, run, sr, rule, ctx, { providers, now }));
        }
        const target = rule.goto ?? rule.next ?? rule.target;
        if (routeTarget === undefined && target) {
          routeTarget = target;
        }
      }

      if (routeTarget === undefined && !matchedRules.length) {
        const elseTarget = rawConfig.else !== undefined ? rawConfig.else : (rawConfig.defaultNext !== undefined ? rawConfig.defaultNext : step.next);
        if (elseTarget !== undefined && elseTarget !== '') routeTarget = elseTarget;
      }

      return {
        status: 'succeeded',
        output: {
          matched: matchedRules.length > 0,
          matchedRules,
          actionsTaken,
          goto: routeTarget ?? null,
        },
        ...(routeTarget !== undefined ? { overrideNextStepId: routeTarget } : {}),
      };
    }

    case 'branch': {
      const rules = Array.isArray(rawConfig.rules) ? rawConfig.rules : [];
      const plainRules = rules.filter((r) => !r.when && (r.condition || r.if));
      let aiEval = null;
      if (plainRules.length && providers.llm?.evaluateIfRules) {
        aiEval = await providers.llm.evaluateIfRules({
          rules: plainRules,
          context: ctx,
          prompt: step.name || '',
        });
      }
      const aiMatchedSet = new Set((aiEval?.matchedIndices || []).map((i) => plainRules[i]));

      for (const rule of rules) {
        const isPlain = !rule.when && (rule.condition || rule.if);
        const cond = rule.when ?? rule.if ?? rule.condition;
        const hit = isPlain ? aiMatchedSet.has(rule) : evaluateCondition(cond, ctx);
        if (hit) {
          const actionsTaken = [];
          if (rule.action && rule.action !== 'custom') {
            actionsTaken.push(await executeIfAction(db, run, sr, rule, ctx, { providers, now }));
          }
          const target = rule.goto ?? rule.next ?? rule.target ?? null;
          return {
            status: 'succeeded',
            output: { matched: cond, goto: target, actionsTaken },
            overrideNextStepId: target,
          };
        }
      }
      const elseTarget = rawConfig.else !== undefined ? rawConfig.else : (rawConfig.defaultNext !== undefined ? rawConfig.defaultNext : step.next);
      return {
        status: 'succeeded',
        output: { matched: 'else', goto: elseTarget ?? null },
        overrideNextStepId: elseTarget ?? null,
      };
    }

    case 'approval.ask': {
      const title = cfg.title || step.name || 'Approval required';
      let summary = cfg.summary || '';
      const expiresInHours = Number(cfg.expiresInHours || cfg.timeoutHours || 24);
      // This step only shows a message, and "Send without asking me" was accepted for it. A question still asks.
      if (step.config?.approves && !run.dry_run && await runOverride(db, run.id)) return { status: 'succeeded', output: { approved: true, decision: 'approve', choice: null, selected: null, unasked: true } };
      // The text or call straight after it, finished, so what is approved here is what goes.
      const covered = coveredStep(steps, step);
      const message = covered ? finishedDirect(covered, ctx) : null;
      if (message && !summary.includes(message.body)) summary = [summary, `${message.channel === 'call' ? 'Call' : 'Text'} ${message.to}:\n${message.body}`].filter(Boolean).join('\n\n');
      const email = step.config?.approves && canonicalStepType(covered?.type) === 'email.send' ? await askAboutEmail(db, { run, stepRun: sr, steps, ask: step, ctx, now, hours: expiresInHours }) : null;
      if (email) {
        if (email.done) return { status: 'succeeded', output: email.done };
        if (email.refused) return { status: 'refused', outcome: email.refused === 'expired' ? 'onExpired' : 'onFailure', output: { approved: false, decision: email.refused } };
        const { approval } = email;
        if (email.fresh) {
          const { links } = await createSignedApprovalLinks(db, approval.id, { expiresHours: expiresInHours, baseUrl });
          await providers.notify.push({ title: approval.title, message: approval.summary, priority: 'high', actions: links, approvalId: approval.id,
            url: baseUrl ? `${baseUrl}/#/recipes/runs/${approval.record_id}` : null, runId: run.id, stepRunId: sr.id });
          await writeRecipeAudit(db, { runId: run.id, stepRunId: sr.id, actor: 'engine', type: 'approval.requested', detail: { approvalId: approval.id, title: approval.title, people: approval.payload.messages.length } });
        }
        await db.query("UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1", [run.id, now.toISOString()]);
        await keepAlive(db, run, approval.expires_at || now);
        return { status: 'waiting', waitingFor: { approvalId: approval.id, emailHash: email.hash }, wakeAt: null, pauseRunTransition: true };
      }
      let options = null;
      if (rawConfig.choicesFrom) {
        const resolvedOpts = getByPath(ctx, rawConfig.choicesFrom);
        if (Array.isArray(resolvedOpts) && resolvedOpts.length) {
          options = resolvedOpts;
        }
      } else if (Array.isArray(cfg.options) && cfg.options.length) {
        options = cfg.options;
      }

      const approval = await createApproval(
        db,
        {
          kind: 'recipe',
          title,
          summary,
          payload: { runId: run.id, stepRunId: sr.id, stepId: sr.step_id, options, ...(message ? { message } : {}) },
          record_type: 'recipe_run',
          record_id: run.id,
          executor: 'nectaros',
          expiresInHours,
          dedupe_key: `recipe-approval:${sr.id}`,
        },
        { actor: 'engine' },
      );

      const choices = options?.length ? [...options, 'reject'] : ['approve', 'reject'];
      const links = await createSignedApprovalLinks(db, approval.id, {
        choices,
        expiresHours: expiresInHours,
        baseUrl,
      });

      await providers.notify.push({
        title,
        message: summary || `Approval needed for ${run.id}`,
        priority: 'high',
        actions: links.links,
        approvalId: approval.id,
        url: baseUrl ? `${baseUrl}/#/recipes/runs/${run.id}` : null,
        runId: run.id,
        stepRunId: sr.id,
      });

      await db.query(
        `UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1`,
        [run.id, now.toISOString()],
      );
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'approval.requested',
        detail: { approvalId: approval.id, title, linksCount: links.links.length },
      });

      return {
        status: 'waiting',
        waitingFor: { approvalId: approval.id, options },
        wakeAt: null,
        pauseRunTransition: true,
      };
    }

    case 'ai.decide': {
      const aiOverride = (cfg.agent || recipe?.default_ai_agent)
        ? await resolveRecipeStepAi(db, { stepAgent: cfg.agent, recipeAgent: recipe?.default_ai_agent, fn: 'recipes' })
        : null;
      const result = cfg.requireResult && run.dry_run ? {summary:'Dry run · AI review skipped.'} : await providers.llm.decide({
        requireResult: cfg.requireResult === true,
        prompt: cfg.prompt || step.name,
        context: cfg.requireResult ? {
          inputs:ctx.inputs, record:ctx.record,
          steps:Object.fromEntries(Object.entries(ctx.steps || {}).map(([key,s])=>[key,{output:s.output?.value ?? s.output}])),
        } : ctx,
        options: cfg.options || null,
        schema: cfg.schema || null,
        ai: aiOverride,
      });
      const rules = Array.isArray(rawConfig.rules) ? rawConfig.rules : [];
      const actionsTaken = [];
      const matchedRules = [];
      if (rules.length && providers.llm?.evaluateIfRules) {
        const evalRes = await providers.llm.evaluateIfRules({
          rules,
          context: { ...ctx, steps: { ...(ctx.steps || {}), [step.id]: { output: result } } },
          prompt: cfg.prompt || step.name || '',
          ai: aiOverride,
        });
        for (const idx of evalRes.matchedIndices || []) {
          const rule = rules[idx];
          if (!rule) continue;
          matchedRules.push(rule.condition || rule.label || `rule_${idx}`);
          if (rule.action && rule.action !== 'custom') {
            actionsTaken.push(await executeIfAction(db, run, sr, rule, ctx, { providers, now }));
          }
        }
      }
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'ai',
        type: 'ai.decided',
        detail: { stepId: sr.step_id, summary: result?.summary || null, matchedRules },
      });
      return {
        status: 'succeeded',
        output: rules.length ? { ...result, matchedRules, actionsTaken } : result,
      };
    }

    case 'calendar.add': {
      const calendar = cfg.calendar === 'work' ? 'work' : 'personal';
      const tentative = step.type === 'calendar.confirm' || step.type === 'calendar.book'
        ? false
        : cfg.tentative !== false;
      const startAt = ukTime(cfg.startAt);
      const minutes = Math.min(7 * 1440, Number(cfg.durationMinutes) || 60);
      const endAt = ukTime(cfg.endAt) || (startAt && (cfg.durationMinutes || cfg.reminders) ? new Date(Date.parse(startAt) + minutes * 60000).toISOString() : null);
      const reminders = [...new Set((Array.isArray(cfg.reminders) ? cfg.reminders : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 40320))].slice(0, 5);
      // Something the owner agreed to in this run goes to their calendar. Anything else waits to be confirmed there.
      const agreed = !run.dry_run && Object.values(ctx.steps || {}).some((s) => s?.output?.approved === true);
      const toCalendar = !tentative && agreed && startAt && endAt && endAt > startAt;

      if (cfg.updateFromStep && ctx.steps?.[cfg.updateFromStep]?.output?.eventId) {
        const existingEventId = ctx.steps[cfg.updateFromStep].output.eventId;
        const { rows } = await db.query(
          `UPDATE recipe_calendar_events
           SET title = COALESCE($2, title), tentative = $3, confirmed_at = CASE WHEN $3 = false THEN $4::timestamptz ELSE NULL END, updated_at = $4,
             start_at = coalesce($6, start_at), end_at = coalesce($7, end_at), sync_approved_at = CASE WHEN $8 THEN $4::timestamptz END,
             reminder_minutes = CASE WHEN $9::jsonb = '[]' THEN reminder_minutes ELSE $9::jsonb END
           WHERE id = $1 AND run_id=$5 AND sync_approved_at IS NULL RETURNING *`,
          [existingEventId, cfg.title || null, tentative, now.toISOString(),run.id, startAt, endAt, Boolean(toCalendar), JSON.stringify(reminders)],
        );
        return { status: 'succeeded', output: { eventId: existingEventId, event: rows[0] || null, tentative } };
      }

      const eventId = newId();
      const { rows } = await db.query(
        `INSERT INTO recipe_calendar_events (id, run_id, property_id, calendar, title, start_at, end_at, tentative, confirmed_at, sync_approved_at, reminder_minutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          eventId,
          run.id,
          run.property_id || null,
          calendar,
          cfg.title || step.name || 'Recipe event',
          startAt,
          endAt,
          tentative,
          tentative ? null : now.toISOString(),
          toCalendar ? now.toISOString() : null,
          JSON.stringify(reminders),
        ],
      );
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'calendar.added',
        detail: { eventId, calendar, tentative, title: rows[0].title, reminders, sync: Boolean(toCalendar) },
      });
      return { status: 'succeeded', output: { eventId, event: rows[0], tentative } };
    }

    case 'notify': {
      const where = cfg.where || 'push';
      if (where !== 'push' && !run.dry_run) {
        await addTodayNotice(db, { run, sr, priority: cfg.where==='today' && cfg.asPriority===true, title: cfg.title || step.name || 'Recipe notice', message: cfg.message || '' });
      }
      if (where === 'today') return { status: 'succeeded', output: { today: true, title: cfg.title, message: cfg.message } };
      const res = await providers.notify.push({
        title: cfg.title || step.name || 'Recipe notification',
        message: cfg.message || '',
        priority: cfg.priority || 'default',
        runId: run.id,
        stepRunId: sr.id,
      });
      return { status: 'succeeded', output: { ...res, ...(where === 'both' ? { today: true } : {}) } };
    }

    case 'table.add':
      return { status: 'succeeded', output: await addToTable(db, { run, stepRun: sr, cfg, item: ctx.item, llm: providers.llm }) };
    case 'task.add':
      return { status: 'succeeded', output: await addTask(db, { run, stepRun: sr, cfg, now }) };
    case 'record.update':
      return { status: 'succeeded', output: await changeRecord(db, { run, cfg, context: ctx }) };
    case 'record.create':
      return { status: 'succeeded', output: await createLinkedRecord(db, { run, stepRun: sr, cfg, now }) };
    case 'record.associate':
      return { status: 'succeeded', output: await associateRecord(db, { run, cfg }) };
    case 'webhook.send':
      return { status: 'succeeded', output: await sendWebhookStep({ run, cfg }) };
    case 'file.save':
      return { status: 'succeeded', output: await saveFiles(db, { run, cfg, steps: ctx.steps }) };
    case 'recipe.start':
      return { status: 'succeeded', output: await startAnother(db, { run, stepRun: sr, cfg, now, find: getRecipe }) };

    case 'log': {
      const text = String(cfg.text || step.name || 'Workflow logged');
      const attached = !!(run.record_type && run.record_id && run.context?.record);
      if (!run.dry_run && !attached && !cfg.propertyId && !run.property_id)
        throw badRequest('Attach a record before logging an update.');
      const entryType = cfg.entryType || 'note';
      const targetPropId = cfg.propertyId || run.property_id || null;
      let logEntryId = null;
      if (targetPropId) {
        logEntryId = newId();
        await db.query(
          `INSERT INTO property_log_entries (id, property_id, run_id, entry_type, text, created_by)
           VALUES ($1, $2, $3, $4, $5, 'engine')`,
          [logEntryId, targetPropId, run.id, entryType, text],
        );
      }
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: targetPropId ? 'property.logged' : 'record.logged',
        detail: { logEntryId, propertyId: targetPropId, entryType, text },
      });
      return { status: 'succeeded', output: { logged: !!(attached || targetPropId), logEntryId, text } };
    }

    default:
      throw new Error(`Unsupported step type: ${step.type}`);
  }
}

// --- Scheduler & Trigger Checks ---

function cronMatchesLondon(cronExpr, parts) {
  const fields = String(cronExpr || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields;
  const matchField = (field, val, isDow = false) => {
    if (field === '*') return true;
    return field.split(',').some((part) => {
      if (part.includes('/')) {
        const [, stepStr] = part.split('/');
        const step = Number(stepStr);
        return step > 0 && val % step === 0;
      }
      let num = Number(part);
      if (isDow && num === 0) num = 7;
      return num === val;
    });
  };
  return (
    matchField(minF, parts.minute)
    && matchField(hourF, parts.hour)
    && matchField(domF, parts.day)
    && matchField(monF, parts.month)
    && matchField(dowF, parts.weekday, true)
  );
}

// Use the same registers as Today and the calendar. The source is selected
// from a fixed set, never interpolated from a user-supplied table or column.
const registerQueries = {
  compliance: `SELECT id,property_id,rule_key AS item,NULL::text AS agent FROM compliance_items
    WHERE next_due=$1 AND status NOT IN ('not_needed','requested') AND ${certificateCounts('compliance_items')} AND NOT EXISTS (
      SELECT 1 FROM approvals a WHERE a.status IN ('pending','approved')
        AND (a.payload->'onDone'->'complianceRequested') ? compliance_items.id)`,
  tenancy: `SELECT id,property_id,'Tenancy' AS item,agent_contact_id AS agent FROM tenancies WHERE fixed_term_end=$1 AND status<>'ended'`,
  loan: `SELECT id,property_id,lender AS item,NULL::text AS agent FROM loans WHERE fixed_until=$1`,
  insurance: `SELECT id,property_id,insurer AS item,NULL::text AS agent FROM insurance_policies WHERE renews_on=$1`,
};

async function registerStarts(db,recipe,date,now) {
  const {source,contactId,builder} = recipe.trigger;
  if (builder !== 'sequence' || !Object.hasOwn(registerQueries,source)) return 0;
  if (['loan','insurance'].includes(source) && !contactId) return 0;
  const {rows} = await db.query(`SELECT d.*,p.name AS property,p.address,c.id AS contact,c.name,c.email,c.phone
    FROM (${registerQueries[source]}) d JOIN properties p ON p.id=d.property_id AND p.status<>'sold'
    LEFT JOIN contacts c ON c.id=coalesce($2::text,d.agent,p.letting_agent_id) AND c.deleted_at IS NULL`,[date,contactId || null]);
  let count=0;
  for (const row of rows) {
    const inputs = {name:row.name,email:row.email,phone:row.phone,contactId:row.contact,propertyId:row.property_id,
      recordType:source,recordId:row.id,record_address:row.address || row.property,record_due:date,record_item:row.item};
    const problem = sequenceProblem(recipe,inputs);
    if (problem) {
      const reasonKey = ['missing',recipe.id,source,row.id,date].join(':');
      await db.transaction(async tx => {
        const logged = await tx.query(`INSERT INTO recipe_idempotency (key,provider,response)
          VALUES ($1,'scheduler','{}') ON CONFLICT DO NOTHING RETURNING key`,[reasonKey]);
        if (logged.rows.length) await writeRecipeAudit(tx,{actor:'scheduler',type:'trigger.missing_input',
          detail:{recipeId:recipe.id,propertyId:row.property_id,itemId:row.id,date,problem}});
      });
      continue;
    }
    const key = ['trigger',recipe.id,source,row.id,date].join(':');
    const started = await scheduledStart(db, recipe, key, now, { inputs });
    if (started) count++;
  }
  return count;
}

// Claim and enqueue in one transaction. A failed enqueue must not consume the slot.
async function scheduledStart(db, recipe, key, now, options = {}) {
  const propertyId = options.propertyId || options.inputs?.propertyId;
  if (recipe.restrict_enrolment && propertyId) {
    if (!allowsTarget(recipe, 'property', propertyId)) return 0;
    options = { ...options, recordType: 'property', recordId: propertyId };
  }
  return db.transaction(async (tx) => {
    const claim = await tx.query(
      `INSERT INTO recipe_idempotency (key, provider, response)
       VALUES ($1, 'scheduler', $2) ON CONFLICT (key) DO NOTHING RETURNING key`,
      [key, JSON.stringify({ firedAt: now.toISOString(), propertyId: options.propertyId })],
    );
    if (!claim.rows.length) return 0;
    await startRun(tx, recipe.id, { ...options, actor: 'scheduler', now });
    return 1;
  });
}

async function checkTriggers(db, { now = new Date() } = {}) {
  const { rows: recipes } = await db.query(
    `SELECT * FROM recipes WHERE enabled = true AND trigger->>'kind' IN ('schedule', 'relativeDate')`,
  );
  const lp = londonParts(now);
  let triggered = 0;

  for (const recipe of recipes) {
    // Example recipes contain fictional contacts and must never start live on a timer.
    if (recipe.is_example) continue;
    const trig = recipe.trigger || {};
    if (trig.kind === 'schedule' && trig.cron) {
      if (!cronMatchesLondon(trig.cron, lp)) continue;
      const key = `trigger:${recipe.id}:${lp.dateStr}:${lp.hour}:${lp.minute}`;
      if (recipe.attached_record_ids?.length > 1) {
        if (sendsWithoutAsking(recipe)) continue;
        for (const recordId of recipe.attached_record_ids) {
          triggered += await scheduledStart(db, recipe, key + ':' + recordId, now, { recordType: recipe.attached_record_type, recordId });
        }
      } else triggered += await scheduledStart(db, recipe, key, now);
    } else if (trig.kind === 'relativeDate') {
      const offsetDays = Number(trig.offsetDays ?? 0);
      const targetDate = new Date(Date.parse(`${lp.dateStr}T00:00:00Z`) - offsetDays * 86400000)
        .toISOString()
        .slice(0, 10);
      if (trig.source) {
        triggered += await registerStarts(db,recipe,targetDate,now);
        continue;
      }
      const field = trig.field || 'dueDate';
      const { rows: props } = await db.query(
        `SELECT id, custom FROM properties WHERE custom->>$1 = $2`,
        [field, targetDate],
      );
      for (const prop of props) {
        const key = `trigger:${recipe.id}:${prop.id}:${targetDate}`;
        triggered += await scheduledStart(db, recipe, key, now, {
          propertyId: prop.id, inputs: { propertyId: prop.id, [field]: targetDate },
        });
      }
    }
  }
  return triggered;
}

/** Check whether an emitted event payload satisfies a recipe's optional trigger.filter. */
export function matchesEventFilter(filter, payload = {}, { stages = null } = {}) {
  if (!filter || typeof filter !== 'object') return true;
  if (filter.recordType && payload.recordType && activityType(filter.recordType) !== activityType(payload.recordType)) return false;
  if (filter.propertyId && payload.propertyId !== filter.propertyId) return false;
  if (filter.senderType && String(payload.senderType || '').toLowerCase() !== String(filter.senderType).toLowerCase()) return false;
  if (filter.tag) {
    const tags = Array.isArray(payload.tags) ? payload.tags.map((t) => String(t).toLowerCase()) : [];
    if (!tags.includes(String(filter.tag).toLowerCase())) return false;
  }
  if (filter.urgentOnly === true && !payload.urgent) return false;
  if (filter.direction && payload.direction !== filter.direction) return false;
  if (filter.kind && payload.kind !== filter.kind) return false;
  if (filter.ruleKey && payload.ruleKey !== filter.ruleKey) return false;
  if (filter.fromStage && String(payload.previousStage ?? payload.before?.stage ?? '').toLowerCase() !== String(filter.fromStage).toLowerCase()) return false;
  if (filter.stage && String(payload.stage || '').toLowerCase() !== String(filter.stage).toLowerCase()) return false;
  if (filter.progressedOnly === true) {
    const progressed = payload.progressed ?? isStageProgression(payload.previousStage ?? payload.before?.stage, payload.stage ?? payload.record?.stage, stages);
    if (!progressed) return false;
  }
  if (filter.minAmount != null && Number(filter.minAmount) > 0) {
    if (Number(payload.amount || 0) < Number(filter.minAmount)) return false;
  }
  return true;
}

/** Fire-and-forget safe emitter for event-driven recipe triggers. */
export async function emitRecipeEvent(db, eventName, payload = {}, { dedupeKey = null, now = new Date(), outside = false, searchRecipeId = null } = {}) {
  if (!eventName) return { triggered: 0, runIds: [], excluded: 0, skippedRunning: 0 };

  const column = ['deal.stage_changed','deal.stage_entered'].includes(eventName) && payload.stage
    ? (await setting(db, 'deal_stage_meta'))?.[payload.stage] : null;
  const batch = eventName === 'research.matches';
  const attached = batch ? [searchRecipeId].filter(Boolean) : Array.isArray(column?.recipeIds) ? column.recipeIds.filter((id) => typeof id === 'string') : [];

  // Auto-unenrol any active runs whose recipe goal is now met by this record update.
  const goalRecord = payload.record || payload;
  const goalType = activityType(payload.recordType) || payload.recordType || null;
  const goalId = payload.recordId || payload.id || null;
  if (goalType && goalId && ['record.updated', 'deal.stage_changed', 'deal.stage_progressed'].includes(String(eventName))) {
    await checkActiveGoalsForRecord(db, goalType, goalId, goalRecord, { before: payload.before || null, now }).catch(() => {});
  }

  if (eventName === 'deal.stage_entered' && !attached.length) return { triggered: 0, runIds: [], excluded: 0, skippedRunning: 0 };
  const { rows: recipes } = await db.query(
    `SELECT * FROM recipes
      WHERE enabled = true AND NOT is_example
        AND (id = ANY($2::text[]) OR
          (trigger->>'kind' = 'event' AND trigger->>'event' = $1)
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(trigger->'triggers') = 'array' THEN trigger->'triggers' ELSE '[]'::jsonb END
            ) t
            WHERE t->>'kind' = 'event' AND t->>'event' = $1
          )
        )`,
    [String(eventName), attached],
  );
  if (!recipes.length) return { triggered: 0, runIds: [], excluded: 0, skippedRunning: 0 };

  const ks = await setting(db, 'recipe_kill_switch');
  if (ks?.enabled === true) return { triggered: 0, runIds: [], excluded: 0, skippedRunning: 0, skipped: 'kill_switch' };

  const matchingTriggersOf = (recipe) => {
    if (batch) return attached.includes(recipe.id) && searchRecipe(recipe) ? [{}] : [];
    if (attached.includes(recipe.id) && stageRecipe(recipe)) {
      return [{ recordType: 'deal', enrolment: { skipIfRunning: true, reEnrol: true } }];
    }
    const primary = recipe.trigger?.kind === 'event' && recipe.trigger?.event === String(eventName) ? [recipe.trigger] : [];
    const extra = Array.isArray(recipe.trigger?.triggers)
      ? recipe.trigger.triggers.filter((t) => t?.kind === 'event' && t?.event === String(eventName))
      : [];
    const all = [...primary, ...extra];
    // Deduplicate identical object references if trigger.triggers[0] mirrors primary trigger.
    const seen = new Set();
    return all.filter((t) => {
      const k = JSON.stringify(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  // Resolve pipeline stages once when any matching recipe inspects deal stage progression.
  let stages = null;
  const needsStages = eventName === 'deal.stage_progressed'
    || recipes.some((r) => matchingTriggersOf(r).some((t) => t?.filter?.progressedOnly || t?.enrolment?.conditions?.some((c) => c?.op === 'progressed') || t?.enrolment?.exclusions?.some((c) => c?.op === 'progressed')));
  if (needsStages) {
    stages = await loadDealStages(db).catch(() => null);
  }

  let triggered = 0;
  let excluded = 0;
  let skippedRunning = 0;
  const runIds = [];
  for (const recipe of recipes) {
    if (eventName === 'connector.received' && payload.connectorRecipeId !== recipe.id) continue;
    // Prevent a recipe's own record.update step from re-enrolling itself infinitely.
    if (payload.sourceRecipeId && payload.sourceRecipeId === recipe.id) continue;

    const candidates = matchingTriggersOf(recipe);
    if (!candidates.length) continue;

    let matchedTrigger = null;
    let sawExcluded = false;
    for (const trig of candidates) {
      // Optional record-type scoping for generic record.created / record.updated triggers.
      const scopedType = trig?.recordType ? activityType(trig.recordType) : null;
      if (scopedType && payload.recordType && activityType(payload.recordType) !== scopedType) continue;
      if (!matchesEventFilter(trig?.filter, payload, { stages })) continue;

      const enr = trig?.enrolment || null;
      if (enr) {
        const targetRecord = payload.record || payload;
        const decision = evaluateEnrolment(enr, { record: targetRecord, before: payload.before || null, stages });
        if (!decision.matched) {
          if (decision.excluded) sawExcluded = true;
          continue;
        }
      }
      matchedTrigger = trig;
      break;
    }
    if (!matchedTrigger) {
      if (sawExcluded) excluded += 1;
      continue;
    }
    const enrolment = matchedTrigger?.enrolment || null;

    // Saved before this was checked: it stays still until an approval step is added.
    if (sendsWithoutAsking(recipe)) continue;

    const baseId = payload.recordId || payload.id || '';
    const recType = activityType(payload.recordType) || payload.recordType || null;

    if (!allowsTarget(recipe, recType, baseId)) { excluded++; continue; }
    if (recType && baseId) {
      if (await isRecordSuppressed(db, recipe, recType, baseId).catch(() => false)) {
        excluded += 1;
        continue;
      }
      const cap = await checkEnrolmentCap(db, recipe, recType, baseId, now).catch(() => ({ allowed: true }));
      if (!cap.allowed) {
        excluded += 1;
        continue;
      }
    }
    // Prevent parallel runs on the same record when enrolment rules are configured.
    if (enrolment && enrolment.skipIfRunning !== false && recType && baseId) {
      const { rows: running } = await db.query(
        `SELECT 1 FROM recipe_runs WHERE recipe_id = $1 AND record_type = $2 AND record_id = $3
           AND NOT dry_run AND NOT (status = ANY($4)) LIMIT 1`,
        [recipe.id, recType, baseId, FINISHED],
      );
      if (running.length) {
        skippedRunning += 1;
        continue;
      }
    }

    // Dedupe key: "enrol once per record" uses a stable per-record key; re-enrol uses the event key.
    const key = enrolment?.reEnrol === false && baseId
      ? `${recipe.id}:once:${recType || eventName}:${baseId}`
      : (dedupeKey
        ? `${recipe.id}:${dedupeKey}`
        : (baseId ? `${recipe.id}:${eventName}:${baseId}` : null));
    if (key) {
      const ins = await db.query(
        'INSERT INTO recipe_event_dedupe (event_key, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_key',
        [String(key).slice(0, 500), recipe.id],
      );
      if (!ins.rows.length) continue;
    }
    try {
      const { record: _rec, before: _bef, ...safePayload } = payload;
      const run = await startRun(db, recipe.id, {
        recordType: recType,
        recordId: baseId || null,
        propertyId: payload.propertyId || (recType === 'property' ? baseId : null) || null,
        inputs: { ...safePayload, event: eventName },
        actor: 'event-trigger',
        outside,
        now,
      });
      if (key) {
        await db.query('UPDATE recipe_event_dedupe SET run_id = $2 WHERE event_key = $1', [String(key).slice(0, 500), run?.id || null]);
      }
      await writeRecipeAudit(db, {
        actor: 'event-trigger',
        recipeId: recipe.id,
        runId: run?.id || null,
        type: 'trigger.event',
        payload: { event: eventName, recordType: recType, recordId: baseId || null, propertyId: payload.propertyId || null },
      });
      triggered += 1;
      if (run?.id) runIds.push(run.id);
    } catch {
      if (key) await db.query('DELETE FROM recipe_event_dedupe WHERE event_key = $1', [String(key).slice(0, 500)]).catch(() => {});
    }
  }
  return { triggered, runIds, excluded, skippedRunning };
}

export async function aiStageReview(db, { run, recipe, step, stepRun, output, askAi = null, providers = null, baseUrl = '', fetchImpl = fetch, now = new Date() }) {
  try {
    if (run?.inputs?.enableAiReview === false || recipe?.limits?.enableAiReview === false) return null;
    const defaults = (await setting(db, 'agent_defaults')) || {};
    const agent = recipe?.default_ai_agent || defaults.recipe_review || defaults.recipes || defaults.research || defaults.chat || '';
    const checkedAt = now.toISOString();
    const resolvedAi = recipe?.default_ai_agent
      ? await resolveRecipeStepAi(db, { recipeAgent: recipe.default_ai_agent, fn: 'recipe_review' })
      : await resolveAiForFunction(db, 'recipe_review', { fallbackAi: askAi });

    let review = null;
    if ((!run.dry_run || run?.inputs?.enableAiReview === true) && resolvedAi?.url && resolvedAi?.model) {
      try {
        const aiRes = await chatJson({
          db,
          ai: resolvedAi,
          fetchImpl,
          job: 'recipe_stage_review',
          actor: 'ai-review',
          signal: AbortSignal.timeout(5000),
          system: 'Review the completed recipe stage and return strict JSON: {"summary":string,"recommendedAction":string,"needsApproval":boolean,"important":boolean}. Set needsApproval=true only if human intervention or spend/legal commitment is genuinely required.',
          user: JSON.stringify({
            recipeName: recipe?.name,
            stepId: step?.id,
            stepType: step?.type,
            stepName: step?.name,
            output,
          }),
        });
        if (aiRes && typeof aiRes === 'object') {
          review = {
            summary: String(aiRes.summary || `Stage "${step?.name || step?.id}" completed.`),
            recommendedAction: String(aiRes.recommendedAction || 'continue'),
            needsApproval: Boolean(aiRes.needsApproval),
            important: Boolean(aiRes.important),
            checkedAt,
            agent: resolvedAi?.name || agent || 'built-in',
            stepId: step?.id || stepRun?.step_id,
          };
        }
      } catch {
        review = null;
      }
    }

    if (!review) {
      const important = Boolean(output?.overBudget || output?.needsOwner || output?.doNotCall || output?.error);
      review = {
        summary: output?.summary
          ? String(output.summary)
          : `Completed ${step?.name || step?.label || step?.id} (${step?.type}).`,
        recommendedAction: important ? 'review_output' : 'continue',
        needsApproval: false,
        important,
        checkedAt,
        agent: resolvedAi?.name || agent || 'built-in',
        stepId: step?.id || stepRun?.step_id,
      };
    }

    await db.query('UPDATE recipe_runs SET ai_review = $2, updated_at = $3 WHERE id = $1', [
      run.id,
      JSON.stringify(review),
      checkedAt,
    ]);

    if (review.needsApproval || review.important) {
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: stepRun?.id || null,
        actor: 'ai-review',
        type: 'ai.stage_review',
        detail: review,
      });
    }

    if (review.needsApproval) {
      const latest = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
      if (latest && ['running', 'waiting'].includes(latest.status)) {
        const title = `AI review: ${step?.name || step?.id || 'Stage needs decision'}`;
        const approval = await createApproval(
          db,
          {
            kind: 'recipe',
            title,
            summary: review.summary,
            payload: { runId: run.id, stepRunId: stepRun?.id, stepId: step?.id, review },
            record_type: 'recipe_run',
            record_id: run.id,
            executor: 'nectaros',
            expiresInHours: 24,
            dedupe_key: `ai-review:${run.id}:${stepRun?.id || step?.id}`,
          },
          { actor: 'ai-review' },
        );
        await db.query(`UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1`, [
          run.id,
          checkedAt,
        ]);
        const links = await createSignedApprovalLinks(db, approval.id, {
          choices: ['approve', 'reject'],
          expiresHours: 24,
          baseUrl,
        });
        const notifyProvider = providers?.notify || null;
        if (notifyProvider?.push) {
          await notifyProvider.push({
            title,
            message: review.summary,
            priority: 'high',
            actions: links.links,
            approvalId: approval.id,
            url: baseUrl ? `${baseUrl}/#/recipes/runs/${run.id}` : null,
            runId: run.id,
            stepRunId: stepRun?.id || null,
          });
        }
      }
    }

    return review;
  } catch {
    return null;
  }
}

export async function tickScheduler(
  db,
  { providers = null, notify = null, askAi = null, fetchImpl = fetch, now = new Date(), baseUrl = '', logger = null, onlyRunId = null, maxSteps = 50, checkCronTriggers = true } = {},
) {
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const stats = { expiredRuns: 0, expiredApprovals: 0, triggeredRuns: 0, processedSteps: 0 };

  // 1. Expire old runs
  const expiredRuns = (await db.query(
    `UPDATE recipe_runs SET status = 'expired', finished_at = $1, updated_at = $1
     WHERE status IN ('running', 'waiting', 'awaiting_approval') AND expires_at IS NOT NULL AND expires_at <= $1 AND ($2::text IS NULL OR id::text = $2)
     RETURNING id`,
    [nowIso, onlyRunId],
  )).rows;
  for (const er of expiredRuns) {
    await db.query(
      `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2
       WHERE run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
      [er.id, nowIso],
    );
    await writeRecipeAudit(db, { runId: er.id, actor: 'scheduler', type: 'run.expired', detail: {} });
    stats.expiredRuns += 1;
  }

  // 2. Expire old recipe approvals and route via onExpired
  const expiredApprovals = (await db.query(
    `UPDATE approvals SET status = 'expired', updated_at = $1
     WHERE record_type = 'recipe_run' AND status = 'pending' AND expires_at IS NOT NULL AND expires_at <= $1 AND ($2::text IS NULL OR record_id::text = $2)
     RETURNING *`,
    [nowIso, onlyRunId],
  )).rows;
  for (const app of expiredApprovals) {
    await onRecipeApprovalDecided(db, app, { now, actor: 'scheduler' });
    stats.expiredApprovals += 1;
  }

  // Match replies already imported by Hermes/n8n, including ones arriving before
  // the wait was installed. Legacy receipts without a mailbox still require the original sender.
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const { rows } = await db.query(`
      SELECT DISTINCT ON (sr.id,e.thread_ref) sr.run_id, e.id, e.thread_ref, e.from_address, e.mailbox,
        e.subject, e.received_at, left(e.body_text, 12000) AS body
      FROM recipe_step_runs sr JOIN recipe_runs r ON r.id=sr.run_id
      CROSS JOIN LATERAL jsonb_array_elements(sr.waiting_for->'expectedThreads') t
      JOIN emails e ON e.thread_ref=t->>'threadId' AND e.direction='in'
      WHERE sr.status='waiting' AND sr.waiting_for->>'eventKind'='email.reply'
        AND NOT r.dry_run AND r.status IN ('waiting','running')
        AND e.received_at >= r.started_at AND e.received_at <= $1
        AND e.reply_kind IS NULL
        AND CASE WHEN nullif(t->>'mailbox','') IS NOT NULL THEN lower(e.mailbox)=t->>'mailbox'
          ELSE lower(e.from_address) IN (SELECT lower(value) FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(t->'to')='array' THEN t->'to' ELSE jsonb_build_array(t->>'to') END)) END
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(sr.waiting_for->'matchedReplies') m
          WHERE m->>'threadId'=e.thread_ref)
        -- A later wait in the same conversation needs a newer reply than the one an earlier step already had.
        AND NOT EXISTS (SELECT 1 FROM recipe_step_runs had, jsonb_array_elements(CASE WHEN jsonb_typeof(had.output->'replies')='array' THEN had.output->'replies' ELSE '[]'::jsonb END) m
          WHERE had.run_id=sr.run_id AND had.id<>sr.id AND had.status='succeeded' AND m->>'threadId'=e.thread_ref
            AND (m->>'emailId'=e.id::text OR (m->>'receivedAt')::timestamptz >= e.received_at))
      ORDER BY sr.id,e.thread_ref,e.received_at DESC`, [nowIso]);
    for (const e of rows) {
      await handleInboundEvent(db, 'email.reply', { runId:e.run_id, threadId:e.thread_ref,
        from:e.from_address, mailbox:e.mailbox, emailId:e.id, subject:e.subject, body:e.body, receivedAt:e.received_at }, {now});
    }
  }

  // Replies saved for a table are read by AI before the steps that use them.
  if (!onlyRunId && !providers?.dryRun) {
    await readRows(db, async () => (providers || await createProviders({ db, askAi, fetchImpl, dryRun: false, webhookBaseUrl: baseUrl })).llm, { now: new Date(nowIso) });
  }

  // Recover reports received while the call step was still being saved or paused.
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const reports = await db.query(`SELECT c.* FROM recipe_step_runs s
      JOIN recipe_runs r ON r.id=s.run_id
      JOIN call_records c ON c.provider='vapi' AND c.provider_call_id=s.waiting_for->>'providerCallId'
      WHERE c.status<>'queued' AND s.status='waiting' AND r.status IN ('running','waiting') AND NOT r.dry_run`);
    for (const report of reports.rows) await handleCallStepWake(db,report,{providers,now,baseUrl});

    // A wait for a call that had already ended when the wait began (F-438).
    const missed = await db.query(`SELECT s.* FROM recipe_step_runs s
      JOIN recipe_runs r ON r.id=s.run_id
      WHERE s.status='waiting' AND s.waiting_for->>'eventKind'='call.completed'
        AND s.waiting_for->>'providerCallId' IS NULL AND s.waiting_for->>'callId' IS NULL
        AND r.status IN ('running','waiting') AND NOT r.dry_run`);
    for (const sr of missed.rows) {
      const output = await finishedCallFor(db, sr.run_id);
      if (output) await completeWaitingEventStep(db, sr, output, { now: new Date(nowIso) });
    }
  }

  // Results that turn up in your own records. Each wait looks once a minute.
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const { rows: watching } = await db.query(
      `UPDATE recipe_step_runs s SET waiting_for = jsonb_set(s.waiting_for, '{lookedAt}', to_jsonb($1::text)) FROM recipe_runs r
        WHERE r.id = s.run_id AND s.status = 'waiting' AND s.waiting_for->>'eventKind' LIKE 'result.%'
          AND r.status IN ('running', 'waiting') AND NOT r.dry_run
          AND coalesce((s.waiting_for->>'lookedAt')::timestamptz, '-infinity') < $1::timestamptz - interval '60 seconds' RETURNING s.*`, [nowIso]);
    for (const sr of watching) {
      const found = await resultFound(db, sr.waiting_for.eventKind, sr.waiting_for.want).catch(() => null);
      if (found) await completeWaitingEventStep(db, sr, { which: 'event', ...found }, { now: new Date(nowIso) });
    }
  }

  // 3. Evaluate scheduled / relativeDate triggers
  if (checkCronTriggers) {
    stats.triggeredRuns = await checkTriggers(db, { now });
    if (!onlyRunId && !providers?.dryRun) {
      const { automaticChecks } = await import('../dataQuality.js');
      await automaticChecks(db,now);
      const { refreshLists } = await import('../dataRules.js');
      stats.triggeredRuns += await refreshLists(db, now);
    }
  }

  // Lists: move on what was waiting for everyone, then do what that lets happen below.
  stats.processedSteps += await settleBranches(db, { now: new Date(nowIso), onlyRunId });
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const live = async () => providers || await createProviders({ db, askAi, fetchImpl, dryRun: false, webhookBaseUrl: baseUrl });
    const tell = { notify: { push: async (m) => (await live()).notify.push(m) } };
    await remindQuestions(db, { providers: tell, now: new Date(nowIso), baseUrl, keepAlive: (r, until) => keepAlive(db, r, until) });
    await remindEvents(db, { providers: tell, now: new Date(nowIso) });
  }

  // 4. Process due step runs using transaction-safe leasing
  const leaseUntil = new Date(new Date(nowIso).getTime() + 60000).toISOString();
  for (let i = 0; i < maxSteps; i += 1) {
    const leased = await db.transaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT * FROM recipe_step_runs
         WHERE ($2::text IS NULL OR run_id IN (SELECT id FROM recipe_runs WHERE id = $2 OR parent_run_id = $2 OR id = (SELECT parent_run_id FROM recipe_runs WHERE id = $2)))
           AND run_id IN (SELECT id FROM recipe_runs WHERE status IN ('running', 'waiting') AND (NOT $3::boolean OR dry_run)
             AND (parent_run_id IS NULL OR EXISTS (SELECT 1 FROM recipe_runs p WHERE p.id = recipe_runs.parent_run_id AND p.status IN ('running', 'waiting', 'awaiting_approval')))
             AND (dry_run OR NOT EXISTS (SELECT 1 FROM recipes WHERE recipes.id=recipe_runs.recipe_id AND is_example)))
           AND (
             (status = 'pending' AND (wake_at IS NULL OR wake_at <= $1))
             OR
             (status = 'waiting' AND wake_at IS NOT NULL AND wake_at <= $1)
           )
           AND (countdown_until IS NULL OR countdown_until <= $1) AND (lease_until IS NULL OR lease_until <= $1)
         ORDER BY created_at ASC, id
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [nowIso, onlyRunId, Boolean(providers?.dryRun)],
      );
      if (!rows[0]) return null;
      const sr = rows[0];
      const { rows: updated } = await tx.query(
        `UPDATE recipe_step_runs
         SET lease_until = $2, started_at = COALESCE(started_at, $3), updated_at = $3
         WHERE id = $1 RETURNING *`,
        [sr.id, leaseUntil, nowIso],
      );
      return updated[0];
    });

    if (!leased) break;
    stats.processedSteps += 1;

    const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [leased.run_id])).rows[0];
    if (!run || ['paused', 'cancelled', 'expired', 'completed', 'failed'].includes(run.status)) {
      await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
      continue;
    }

    try {
      if (leased.status === 'pending' && run.record_id && !run.dry_run) {
        const { guardStep } = await import('../dataRules.js');
        if (await guardStep(db, run, leased, now)) continue;
      }
      // Handle waking timers (wait.duration / wait.event timeout / async call timeout)
      if (leased.status === 'waiting') {
        const wf = leased.waiting_for || {};
        if (wf.branchesOf) {
          await completeWaitingEventStep(db, leased, { which: 'timeout', ...await branchResults(db, wf.branchesOf) }, { now: new Date(nowIso) });
        } else if (wf.timer) {
          // Restart the active run clock only when the scheduler actually wakes the timer.
          await db.query('UPDATE recipe_runs SET expires_at = $2 WHERE id = $1 AND expires_at IS NULL',
            [run.id, extendedExpiry(run, new Date(nowIso))]);
          const out = { waitedUntil: leased.wake_at };
          await completeWaitingEventStep(db, leased, out, { now: new Date(nowIso) });
        } else if (wf.eventKind === 'call.completed') {
          const out = { status: 'no_answer', timedOut: true, summary: 'Call timed out awaiting completion report.' };
          await completeWaitingEventStep(db, leased, out, { now: new Date(nowIso) });
        } else if (wf.eventKind) {
          const replies = Array.isArray(wf.matchedReplies) ? wf.matchedReplies : [];
          const expected = Array.isArray(wf.expectedThreads) ? wf.expectedThreads : [];
          const matchedIds = new Set(replies.map((r) => r.threadId).filter(Boolean));
          const noReply = expected
            .filter((t) => !matchedIds.has(t.threadId))
            .map((t) => t.item || { email: Array.isArray(t.to) ? t.to[0] : t.to });
          await completeWaitingEventStep(db, leased, { which: 'timeout', replies, noReply }, { now: new Date(nowIso) });
        }
        await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
        continue;
      }

      // Execute pending step
      const recipe = await getRunVersionSnapshot(db, run);
      const steps = recipe.steps || [];
      const step = steps.find((s) => s.id === leased.step_id);
      if (!step) throw new Error(`Step "${leased.step_id}" not found in recipe snapshot`);

      const stepProviders = (providers && Boolean(providers.dryRun) === run.dry_run) ? providers : await createProviders({ db, askAi, fetchImpl, dryRun: run.dry_run, webhookBaseUrl: baseUrl });
      if (notify && stepProviders.notify?.name === 'mock') {
        // Keep mock notify, callers can inspect audit events
      }

      const outcome = await executeStep(db, run, leased, step, {
        providers: stepProviders,
        now: new Date(nowIso),
        baseUrl,
        steps,
        recipe,
        logger,
      });

      if (outcome.status === 'cancelled_by_dnc' || outcome.status === 'post_call_approval') {
        await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
        continue;
      }

      if (outcome.status === 'deferred') {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'pending', wake_at = $2, error = $3, defer_reason = $5, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, outcome.wakeAt, outcome.error || null, nowIso, outcome.reason || null],
        );
        // A run must not expire while its call waits for the hours to open.
        await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2,
            expires_at = CASE WHEN $3::boolean AND expires_at <= $4::timestamptz THEN $4::timestamptz + interval '1 day' ELSE expires_at END
          WHERE id = $1 AND status IN ('running','waiting')`, [run.id, nowIso, ['call_hours', 'call_retry'].includes(outcome.reason), outcome.wakeAt]);
        continue;
      }

      if (outcome.status === 'refused') {
        await db.query("UPDATE recipe_step_runs SET status = 'succeeded', output = $2, error = NULL, lease_until = NULL, finished_at = $3, updated_at = $3 WHERE id = $1", [leased.id, JSON.stringify(outcome.output), nowIso]);
        await updateRunContextStep(db, run, leased.step_id, outcome.output);
        await refuseStep(db, run, step, outcome.outcome, steps, { now: new Date(nowIso) });
        continue;
      }

      if (outcome.status === 'waiting') {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'waiting', waiting_for = $2, wake_at = $3, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, JSON.stringify(outcome.waitingFor || {}), outcome.wakeAt || null, nowIso],
        );
        // A run must not expire before the end of its own wait.
        if (outcome.wakeAt) await keepAlive(db, run, outcome.wakeAt);
        if (!outcome.pauseRunTransition) {
          await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2,
            expires_at = CASE WHEN $3::boolean THEN NULL ELSE expires_at END WHERE id = $1`,
            [run.id, nowIso, Boolean(outcome.waitingFor?.timer)]);
        }
        continue;
      }

      // Succeeded
      await db.query(
        `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, error = NULL, lease_until = NULL, finished_at = $3, updated_at = $3 WHERE id = $1`,
        [leased.id, JSON.stringify(outcome.output || {}), nowIso],
      );

      if (leased.parent_step_run_id) {
        await maybeFinishFanOutParent(db, leased.parent_step_run_id, { now: new Date(nowIso) });
      } else {
        await updateRunContextStep(db, run, leased.step_id, outcome.output || {});
        const nextId = outcome.overrideNextStepId !== undefined
          ? outcome.overrideNextStepId
          : resolveNextStepId(step, 'onSuccess', steps);
        const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
        await enqueueStep(db, run, nextStep, { now: new Date(nowIso) });
        await aiStageReview(db, {
          run,
          recipe,
          step,
          stepRun: leased,
          output: outcome.output || {},
          askAi,
          providers: stepProviders,
          baseUrl,
          fetchImpl,
          now: new Date(nowIso),
        });
      }
    } catch (err) {
      if (err?.code === 'kill_switch') {
        const retryAt = new Date(new Date(nowIso).getTime() + 60000).toISOString();
        await db.query(
          `UPDATE recipe_step_runs SET status = 'pending', wake_at = $2, error = $3, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, retryAt, err.message, nowIso],
        );
        await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2 WHERE id = $1`, [run.id, nowIso]);
        continue;
      }
      if (logger?.error) logger.error(err, 'Recipe step failed');
      const isPermanent = Boolean(err?.isSafetyBlock || err?.noRetry);
      const attempt = Number(leased.attempt || 1);

      if (!isPermanent && attempt < RETRY_BACKOFF_MINUTES.length) {
        const delayMin = RETRY_BACKOFF_MINUTES[attempt - 1];
        const retryAt = new Date(new Date(nowIso).getTime() + delayMin * 60000).toISOString();
        await db.query(
          `UPDATE recipe_step_runs
           SET status = 'pending', attempt = $2, wake_at = $3, error = $4, lease_until = NULL, updated_at = $5
           WHERE id = $1`,
          [leased.id, attempt + 1, retryAt, err.message, nowIso],
        );
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: leased.id,
          actor: 'engine',
          type: 'step.retry_scheduled',
          detail: { stepId: leased.step_id, attempt: attempt + 1, retryAt, error: err.message },
        });
      } else {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'failed', error = $2, lease_until = NULL, finished_at = $3, updated_at = $3 WHERE id = $1`,
          [leased.id, err.message, nowIso],
        );
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: leased.id,
          actor: 'engine',
          type: 'step.failed',
          detail: { stepId: leased.step_id, code: err.code || null, error: err.message },
        });

        if (leased.parent_step_run_id) {
          await maybeFinishFanOutParent(db, leased.parent_step_run_id, { now: new Date(nowIso) });
        } else {
          const recipe = await getRunVersionSnapshot(db, run);
          const steps = recipe.steps || [];
          const step = steps.find((s) => s.id === leased.step_id);
          const failNextId = step ? resolveNextStepId(step, 'onFailure', steps) : null;
          if (failNextId) {
            const nextStep = steps.find((s) => s.id === failNextId);
            await enqueueStep(db, run, nextStep, { now: new Date(nowIso) });
          } else {
            await db.query(
              `UPDATE recipe_runs SET status = 'failed', finished_at = $2, updated_at = $2 WHERE id = $1`,
              [run.id, nowIso],
            );
            await stopBranches(db, { parentId: run.id, now: new Date(nowIso) });
          }
        }
      }
    }
  }
  if (stats.processedSteps) stats.processedSteps += await settleBranches(db, { now: new Date(nowIso), onlyRunId });

  return stats;
}

/** Reminders before something in the calendar, on Today and by notification. */
async function remindEvents(db, { providers, now }) {
  const { rows } = await db.query(
    `SELECT e.*, m.value::int AS minutes FROM recipe_calendar_events e JOIN recipe_runs r ON r.id = e.run_id, jsonb_array_elements_text(e.reminder_minutes) m
     WHERE NOT e.tentative AND NOT r.dry_run AND r.status NOT IN ('cancelled', 'expired', 'failed') AND e.start_at > $1
       AND e.start_at - (m.value::int * interval '1 minute') <= $1 AND NOT e.reminders_sent @> to_jsonb(m.value::int) LIMIT 50`, [now.toISOString()]);
  for (const e of rows) {
    const claimed = await db.query("UPDATE recipe_calendar_events SET reminders_sent = reminders_sent || to_jsonb($2::int) WHERE id = $1 AND NOT reminders_sent @> to_jsonb($2::int)", [e.id, e.minutes]);
    // Booked for sooner than the reminder: it was only just agreed, so there is nothing to be reminded of.
    if (!claimed.rowCount || new Date(e.start_at).getTime() - new Date(e.created_at).getTime() < e.minutes * 60000) continue;
    const when = new Date(e.start_at).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    await db.query('INSERT INTO today_notices (id, title, message, run_id, step_run_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (step_run_id) DO NOTHING',
      [newId(), `Coming up: ${e.title}`.slice(0, 200), when, e.run_id, `reminder:${e.id}:${e.minutes}`]);
    await providers.notify.push({ title: `Coming up: ${e.title}`, message: when, priority: 'default', runId: e.run_id, stepRunId: null });
  }
}

/** A date and time as ISO. One written without a time zone is UK time, whatever clock the server keeps. */
export function ukTime(value) {
  const text = String(value ?? '').trim();
  if (!text || !Number.isFinite(Date.parse(text))) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(text);
  return (m ? londonLocalToUtcDate(+m[1], +m[2], +m[3], +m[4], +m[5]) : new Date(text)).toISOString();
}

/** What an email needs to go out as a reply: to their last message if there is one, or to the one you sent. */
async function threadToAnswer(db, out) {
  if (!out) return {};
  const last = [out.reply, ...(out.replies || [])].filter(Boolean).pop();
  const mail = last?.emailId ? (await db.query('SELECT message_id, thread_ref FROM emails WHERE id = $1', [last.emailId])).rows[0] : null;
  const threadId = mail?.thread_ref || last?.threadId || out.threadId || null;
  const inReplyTo = mail?.message_id || (!last && out.messageId) || null;
  return { ...(threadId ? { threadId } : {}), ...(inReplyTo ? { inReplyTo } : {}) };
}

export async function runDryRun(
  db,
  recipeId,
  {
    inputs = {},
    limits = {},
    mockScenario = 'quote_given',
    propertyId = null,
    recordType = null,
    record_type = null,
    recordId = null,
    record_id = null,
    oneShot = false,
    one_shot = false,
    askAi = null,
    fetchImpl = fetch,
    actor = 'owner',
    now = new Date(),
    baseUrl = '',
    maxCycles = 25,
    advanceTimers = true,
  } = {},
) {
  const run = await startRun(db, recipeId, {
    inputs,
    limits,
    dryRun: true,
    mockScenario,
    propertyId,
    recordType,
    record_type,
    recordId,
    record_id,
    oneShot,
    one_shot,
    actor,
    now,
  });

  const providers = await createProviders({ db, askAi, fetchImpl, dryRun: true, webhookBaseUrl: baseUrl });
  let simNow = now instanceof Date ? new Date(now.getTime()) : new Date(now);

  for (let cycle = 0; cycle < maxCycles; cycle += 1) {
    const res = await tickScheduler(db, {
      providers,
      askAi,
      fetchImpl,
      onlyRunId: run.id,
      now: simNow,
      baseUrl,
      maxSteps: 50,
      checkCronTriggers: false,
    });

    const current = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
    if (!current || ['completed', 'failed', 'cancelled', 'expired', 'awaiting_approval'].includes(current.status)) {
      break;
    }

    if (res.processedSteps === 0) {
      if (!advanceTimers) break;
      const nextDue = (await db.query(
        `SELECT wake_at FROM recipe_step_runs
         WHERE (run_id = $1 OR run_id IN (SELECT id FROM recipe_runs WHERE parent_run_id = $1 AND status IN ('running', 'waiting'))) AND status IN ('pending', 'waiting') AND wake_at IS NOT NULL
         ORDER BY wake_at ASC LIMIT 1`,
        [run.id],
      )).rows[0];
      if (!nextDue?.wake_at) break;
      const nextTime = new Date(nextDue.wake_at);
      if (nextTime <= simNow) break;
      simNow = nextTime;
    }
  }

  return getRun(db, run.id);
}

export async function draftRecipeFromPrompt(db, prompt, { providers = null, askAi = null, recordType = null, recordId = null } = {}) {
  const prov = providers || await createProviders({ db, askAi, dryRun: true });
  const type = activityType(recordType) || recordType || null;
  const hydrated = await hydrateRecordContext(db, type, recordId);
  const values = recordTags(type, hydrated)[String(type).replaceAll('-', '_')] || {};
  // Tags for what this record holds. With no particular record, every tag its kind has.
  const known = recordTagFields(type).filter((f) => !hydrated || (values[f] !== undefined && values[f] !== null && values[f] !== ''));
  const draft = useRecordTags(await prov.llm.draftRecipe({ prompt, recordType: known.length ? type : null, tags: known }), type, known);
  const validation = validateRecipe(draft);
  return { draft, validation };
}
