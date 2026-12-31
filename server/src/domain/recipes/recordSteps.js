// The steps that keep your own records up to date: add a task, change a detail, file an email's
// attachments and add the record to another recipe. None of them reaches anybody outside.
import { CHANGEABLE, RECORD_RELATIONS } from '../../../../src/lib/recipeStarts.js';
import { activityType, activityTypes } from '../../../../src/lib/activityTypes.js';
import { applyValueTransform } from '../../../../src/lib/workflowHelpers.js';
import { FULL_ACCESS } from '../access.js';
import { audit } from '../audit.js';
import { badRequest } from '../errors.js';
import { outsideRun } from '../sendGate.js';
import { newId } from '../ids.js';
import { createRecord, updateRecord, getRecord } from '../records.js';
import { sendsWithoutAsking } from './askFirst.js';
import { checkEnrol, enrolRecords } from './enrol.js';
import { getByPath } from './validation.js';

const ACCESS = { ...FULL_ACCESS, actor: 'recipe' };
const MAX_CHAIN = 3;
const day = (now, offset) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
// Trying again won't change any of these answers.
const stop = (message) => Object.assign(badRequest(message), { noRetry: true });

/** The project a task belongs in: the one attached, or the newest open one at the property. */
async function projectFor(db, run) {
  if (run.record_type === 'project') return run.record_id;
  if (run.record_type === 'task') return (await db.query('SELECT project_id FROM tasks WHERE id = $1', [run.record_id])).rows[0]?.project_id;
  if (!run.property_id) return null;
  const open = (await db.query(
    `SELECT p.id FROM projects p WHERE p.property_id = $1 AND p.deleted_at IS NULL
        AND (NOT EXISTS (SELECT 1 FROM tasks t WHERE t.project_id = p.id) OR EXISTS (SELECT 1 FROM tasks t WHERE t.project_id = p.id AND t.done_at IS NULL))
      ORDER BY p.created_at DESC LIMIT 1`, [run.property_id])).rows[0];
  if (open) return open.id;
  const home = (await db.query('SELECT entity_id, name FROM properties WHERE id = $1', [run.property_id])).rows[0];
  return home ? (await createRecord(db, 'projects', { name: `Jobs at ${home.name}`, entity_id: home.entity_id, property_id: run.property_id }, { access: ACCESS })).id : null;
}

export async function addTask(db, { run, stepRun, cfg, now }) {
  const name = String(cfg.name || '').trim().slice(0, 200);
  if (!name) throw stop('Give the task a name.');
  const days = cfg.dueInDays === '' || cfg.dueInDays == null ? null : Number(cfg.dueInDays);
  if (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 730)) throw stop('Due in days is a whole number from 0 to 730.');
  if (run.dry_run) return { task: true, name, dryRun: true };
  // A step that is tried again finds the task it already added.
  const prior = (await db.query("SELECT id, project_id FROM tasks WHERE data->>'recipeStepRun' = $1", [stepRun.id])).rows[0];
  if (prior) return { task: true, taskId: prior.id, projectId: prior.project_id, name };
  return db.transaction(async (tx) => {
    const projectId = await projectFor(tx, run);
    if (!projectId) throw stop('Attach a property, project or task, so the new task has somewhere to go.');
    const task = await createRecord(tx, 'tasks', {
      project_id: projectId, name, description: String(cfg.description || '').slice(0, 4000),
      due_on: days === null ? null : day(now, days), data: { recipeStepRun: stepRun.id, recipeRun: run.id },
    }, { access: ACCESS });
    return { task: true, taskId: task.id, projectId, name };
  });
}

function coerceFieldValue(field, rawValue, clear) {
  if (clear) {
    if (field.type === 'tags') return [];
    if (field.type === 'boolean') return false;
    return null;
  }
  if (field.type === 'tags') {
    const list = Array.isArray(rawValue)
      ? rawValue
      : String(rawValue ?? '').split(',');
    return [...new Set(list.map((s) => String(s).trim().slice(0, 60)).filter(Boolean))].slice(0, 30);
  }
  if (field.type === 'boolean') {
    if (typeof rawValue === 'boolean') return rawValue;
    const norm = String(rawValue ?? '').trim().toLowerCase();
    if (['true', 'yes', '1', 'on'].includes(norm)) return true;
    if (['false', 'no', '0', 'off'].includes(norm)) return false;
    throw stop(`${field.label} needs yes/no or true/false.`);
  }
  const value = String(rawValue ?? '').trim();
  if (!value) throw stop(`There was nothing to put in ${field.label}.`);
  if (field.type === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) throw stop(`${field.label} needs a number, not “${value.slice(0, 60)}”.`);
    return num;
  }
  if (field.type === 'date' && !isDate(value)) throw stop(`${field.label} needs a date such as 2026-03-31, not “${value.slice(0, 60)}”.`);
  if (field.options && !field.options.includes(value)) throw stop(`${field.label} is one of ${field.options.join(', ')}.`);
  return value.slice(0, 4000);
}

const CUSTOM_TYPE_MAP = { text: 'text', textarea: 'text', number: 'number', date: 'date', boolean: 'boolean', select: 'text', multiselect: 'tags' };

async function loadCustomFieldDef(db, recordType, key) {
  const plural = activityTypes[recordType] || recordType;
  const { rows } = await db.query(
    `SELECT key, label, type, options FROM field_definitions
      WHERE (record_type = $1 OR record_type = $2) AND key = $3 AND NOT archived LIMIT 1`,
    [recordType, plural, key],
  );
  const def = rows[0];
  if (!def) return null;
  return {
    key: def.key,
    label: def.label || def.key,
    type: CUSTOM_TYPE_MAP[def.type] || 'text',
    ...(Array.isArray(def.options) && def.options.length ? { options: def.options } : {}),
  };
}

export async function changeRecord(db, { run, cfg, context = null }) {
  const source = activityType(run.record_type);
  const type = cfg.related || source;
  const relation = RECORD_RELATIONS[source]?.[type];
  if (cfg.related && (!Object.hasOwn(RECORD_RELATIONS[source] || {}, type) || !relation)) throw stop('Choose a linked record.');
  const allowed = CHANGEABLE[type] || [];
  if (!type || !run.record_id) throw stop('Attach the record this step should change.');
  const items = Array.isArray(cfg.updates) && cfg.updates.length
    ? cfg.updates
    : (cfg.field ? [{ field: cfg.field, value: cfg.value, clear: cfg.clear, mode: cfg.mode, sourceField: cfg.sourceField, transform: cfg.transform, transformValue: cfg.transformValue }] : []);
  if (!items.length) throw stop('Choose at least one property to change.');

  const apply = async (tx) => {
    let id = run.record_id;
    let targetRecord = null;
    if (relation) {
      const attached = await getRecord(tx, activityTypes[source], id);
      id = attached[relation];
      if (!id) throw stop('There is no linked ' + type + '.');
      targetRecord = await getRecord(tx, activityTypes[type], id);
      if (targetRecord.deleted_at || attached.deleted_at || (attached.entity_id && targetRecord.entity_id && attached.entity_id !== targetRecord.entity_id)) {
        throw stop('Review the linked record before continuing.');
      }
    } else {
      targetRecord = await getRecord(tx, activityTypes[type], id).catch(() => null);
    }

    const patch = {};
    const customPatch = {};
    const changes = [];
    const ctx = context || run.context || {};

    for (const item of items) {
      const rawKey = String(item?.field || '').trim();
      const isCustom = rawKey.startsWith('custom.');
      const customKey = isCustom ? rawKey.slice(7) : null;
      const field = isCustom
        ? await loadCustomFieldDef(tx, type, customKey)
        : allowed.find((f) => f.key === rawKey);
      if (!field) throw stop(`A recipe can’t change “${rawKey}” on a ${String(type).replaceAll('-', ' ')}.`);

      let rawVal = item.value;
      if (item.sourceField) {
        const copied = getByPath(ctx, String(item.sourceField)) ?? getByPath(targetRecord, String(item.sourceField));
        if (copied !== undefined) rawVal = copied;
      }
      if (!item.clear && item.transform && item.transform !== 'none') {
        rawVal = applyValueTransform(rawVal, item.transform, item.transformValue);
      }

      let nextVal;
      if (field.type === 'tags' && !item.clear && ['append', 'remove'].includes(item.mode)) {
        const existingArr = isCustom
          ? (Array.isArray(targetRecord?.custom?.[customKey]) ? targetRecord.custom[customKey] : [])
          : (Array.isArray(targetRecord?.[field.key]) ? targetRecord[field.key] : []);
        const delta = coerceFieldValue(field, rawVal, false);
        if (item.mode === 'append') {
          nextVal = [...new Set([...existingArr, ...delta])].slice(0, 30);
        } else {
          const removeSet = new Set(delta.map((s) => s.toLowerCase()));
          nextVal = existingArr.filter((s) => !removeSet.has(String(s).toLowerCase()));
        }
      } else {
        nextVal = coerceFieldValue(field, rawVal, Boolean(item.clear));
      }

      if (isCustom) customPatch[customKey] = nextVal;
      else patch[field.key] = nextVal;

      changes.push({
        key: rawKey,
        field: field.label,
        value: item.clear ? null : (Array.isArray(nextVal) ? nextVal.join(', ') : String(nextVal).slice(0, 200)),
        ...(item.clear ? { cleared: true } : {}),
        ...(item.mode && item.mode !== 'set' ? { mode: item.mode } : {}),
        ...(item.transform && item.transform !== 'none' ? { transform: item.transform } : {}),
      });
    }

    if (Object.keys(customPatch).length) {
      patch.custom = { ...(targetRecord?.custom || {}), ...customPatch };
    }
    if (!run.dry_run) await updateRecord(tx, activityTypes[type], id, patch, { access: { ...ACCESS, recipeId: run.recipe_id } });
    return { id, changes };
  };

  const { id: changedId, changes } = run.dry_run ? await apply(db) : await db.transaction(apply);
  const first = changes[0];
  return {
    changed: true,
    ...(relation ? { related: type, recordId: changedId } : {}),
    field: first.field,
    value: first.value,
    ...(changes.length > 1 ? { changes } : {}),
    ...(run.dry_run ? { dryRun: true } : {}),
  };
}

/** Create a new record (task, project, deal, contact, company, viewing, or note) from a workflow step. */
export async function createLinkedRecord(db, { run, stepRun, cfg, now }) {
  const targetType = String(cfg.recordType || '').trim().toLowerCase();
  const title = String(cfg.name || cfg.title || cfg.subject || '').trim().slice(0, 200);
  if (!targetType) throw stop('Choose which kind of record to create.');
  if (targetType === 'task') return addTask(db, { run, stepRun, cfg: { ...cfg, name: title || cfg.name }, now });
  if (targetType === 'note') {
    const text = String(cfg.description || cfg.text || title).trim().slice(0, 4000);
    if (!text) throw stop('Add note text.');
    if (run.dry_run) return { created: true, recordType: 'note', text, dryRun: true };
    const id = newId();
    if (run.property_id) {
      await db.query(
        `INSERT INTO property_log_entries (id, property_id, run_id, entry_type, text, created_by)
         VALUES ($1, $2, $3, 'note', $4, 'recipe')`,
        [id, run.property_id, run.id, text],
      );
    }
    await audit(db, { actor: 'recipe', action: 'note', recordType: run.record_type || 'recipe', recordId: run.record_id || run.id, after: { text, run_id: run.id } });
    return { created: true, recordType: 'note', id, text };
  }
  if (!title) throw stop(`Give the new ${targetType} a name.`);
  if (run.dry_run) return { created: true, recordType: targetType, name: title, dryRun: true };

  return db.transaction(async (tx) => {
    const home = run.property_id
      ? (await tx.query('SELECT id, entity_id FROM properties WHERE id = $1', [run.property_id])).rows[0]
      : null;
    const entityId = cfg.entityId || home?.entity_id || null;
    let row = null;
    if (targetType === 'project') {
      if (!entityId) throw stop('Attach a property so the new project has an owning entity.');
      row = await createRecord(tx, 'projects', {
        name: title,
        entity_id: entityId,
        property_id: run.property_id || null,
        stage: cfg.stage || undefined,
      }, { access: ACCESS });
    } else if (targetType === 'deal') {
      const data = { address: title, stage: cfg.stage || 'Lead', ...(cfg.notes ? { notes: String(cfg.notes).slice(0, 4000) } : {}) };
      row = await createRecord(tx, 'deals', {
        stage: cfg.stage || 'Lead',
        property_id: run.property_id || null,
        entity_id: entityId,
        data,
      }, { access: ACCESS });
    } else if (targetType === 'contact') {
      row = await createRecord(tx, 'contacts', {
        name: title,
        email: cfg.email || null,
        phone: cfg.phone || null,
        company: cfg.company || null,
        kind: cfg.kind || 'Other',
        notes: cfg.notes || null,
      }, { access: ACCESS });
    } else if (targetType === 'company') {
      row = await createRecord(tx, 'companies', {
        name: title,
        email: cfg.email || null,
        phone: cfg.phone || null,
        website: cfg.website || null,
        kind: cfg.kind || null,
        notes: cfg.notes || null,
      }, { access: ACCESS });
    } else if (targetType === 'viewing') {
      row = await createRecord(tx, 'viewings', {
        title,
        property_id: run.property_id || null,
        deal_id: run.record_type === 'deal' ? run.record_id : null,
        contact_id: run.record_type === 'contact' ? run.record_id : null,
        status: cfg.status || 'scheduled',
        notes: cfg.notes || null,
      }, { access: ACCESS });
    } else {
      throw stop(`Cannot create record type “${targetType}” from a recipe.`);
    }
    // Auto-associate with attached contact via record_links when applicable.
    if (row?.id && run.record_type === 'contact' && run.record_id && ['project', 'deal', 'task', 'property'].includes(targetType)) {
      await tx.query(
        `INSERT INTO record_links (id, record_type, record_id, contact_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [newId(), targetType, row.id, run.record_id],
      ).catch(() => {});
    }
    return { created: true, recordType: targetType, recordId: row.id, name: title };
  });
}

/** Associate the attached record with a contact or related record via record_links. */
export async function associateRecord(db, { run, cfg }) {
  const contactId = cfg.contactId || null;
  const targetType = cfg.targetType || activityType(run.record_type);
  const targetId = cfg.targetId || run.record_id;
  if (!contactId || !targetType || !targetId) {
    throw stop('Choose a contact and target record to associate.');
  }
  if (run.dry_run) return { associated: true, recordType: targetType, recordId: targetId, contactId, dryRun: true };
  await db.query(
    `INSERT INTO record_links (id, record_type, record_id, contact_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [newId(), targetType, String(targetId), String(contactId)],
  );
  await audit(db, { actor: 'recipe', action: 'link', recordType: targetType, recordId: String(targetId), after: { contact_id: contactId, run_id: run.id } });
  return { associated: true, recordType: targetType, recordId: targetId, contactId };
}

export async function saveFiles(db, { run, cfg, steps }) {
  if (!run.property_id) throw stop('Attach a property, or a record linked to one, to save files to it.');
  const replies = cfg.fromStep ? steps?.[cfg.fromStep]?.output : Object.values(steps || {}).map((s) => s?.output).filter((o) => o?.replies?.length).at(-1);
  const emails = [...new Set([...(replies?.replies || []).map((r) => r?.emailId), !replies && run.record_type === 'email' ? run.record_id : null].filter(Boolean))];
  const tag = String(cfg.tag || '').trim().slice(0, 40);
  if (run.dry_run || !emails.length) return { saved: 0, files: [], ...(run.dry_run ? { dryRun: true } : {}) };
  // Only files nobody has filed yet: one already on another record stays where it was put.
  const { rows } = await db.query(
    `UPDATE attachments SET record_type = 'property', record_id = $2, tags = CASE WHEN $3 = '' OR $3 = ANY(tags) THEN tags ELSE array_append(tags, $3) END
      WHERE email_id = ANY($1) AND record_type = 'email' RETURNING id, filename`, [emails, run.property_id, tag]);
  for (const f of rows) await audit(db, { actor: 'recipe', action: 'attach', recordType: 'property', recordId: run.property_id, after: { attachment_id: f.id, filename: f.filename, run_id: run.id } });
  return { saved: rows.length, files: rows.map((f) => f.filename) };
}

/** Adds this run's record to another recipe, unless it is in it already. That recipe must ask before it contacts anyone, whatever this one does. */
export async function startAnother(db, { run, stepRun, cfg, now, find }) {
  if (!cfg.recipeId) throw stop('Choose the recipe to add it to.');
  if (!activityType(run.record_type) || !run.record_id) throw stop('Attach a record, so there is something to add to the other recipe.');
  const next = await find(db, cfg.recipeId).catch(() => null);
  if (!next) throw stop('The recipe to add it to is no longer there.');
  if (next.id === run.recipe_id) throw stop('A recipe can’t add a record to itself.');
  if (next.is_one_shot || next.is_example || next.agent_key_id || next.enabled === false) throw stop(`“${next.name}” can’t be used. Check it is turned on and saved by you.`);
  if (sendsWithoutAsking(next)) throw stop(`“${next.name}” contacts someone without asking you first. Add an approval step to it.`);
  const chain = Number(run.context?.chain || 0) + 1;
  if (chain > MAX_CHAIN) throw stop('Too many recipes have started one another. Check they don’t go round in a circle.');
  const prior = (await db.query("SELECT id FROM recipe_runs WHERE context->>'startedBy' = $1", [stepRun.id])).rows[0];
  if (prior) return { started: true, recipe: next.name, runId: prior.id };
  const chosen = { recordType: run.record_type, recordIds: [run.record_id], inputs: cfg.inputs && typeof cfg.inputs === 'object' ? cfg.inputs : {} };
  const result = run.dry_run ? await checkEnrol(db, next.id, chosen)
    : await enrolRecords(db, next.id, chosen, { actor: 'recipe', now, link: { chain, startedBy: stepRun.id }, outside: await outsideRun(db, run.id) });
  const [record] = result.records;
  if (record.status === 'running') return { started: false, already: true, recipe: next.name };
  if (record.status === 'gone') throw stop('The record is no longer there.');
  if (!['started', 'ready'].includes(record.status)) throw stop(`${record.name} couldn’t be added to “${next.name}”. ${record.reason}`);
  return { started: true, recipe: next.name, record: record.name, ...(run.dry_run ? { dryRun: true } : { runId: record.run_id }) };
}
