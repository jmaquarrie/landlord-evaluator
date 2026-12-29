import { FULL_ACCESS } from './access.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { z } from 'zod';
import { ENROL_RECORD_BY_KEY, enrolOperator, getFieldValue } from '../../../src/lib/recipeEnrolment.js';
import { belongs, changes, fieldsFor, withinHours } from '../../../src/lib/dataAutomation.js';
import { profiles } from './dataProfiles.js';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { setting } from './settings.js';
import { audit } from './audit.js';
import { projectFromTemplate } from './projects.js';
import { checkEnrol } from './recipes/enrol.js';
import { contactsWithoutAsking } from './recipes/askFirst.js';
import { startRun, cancelRun, recordStart } from './recipes/engine.js';

const text = z.string().trim().max(240);
const condition = z.object({
  field: text,
  op: text,
  value: z.union([text, z.number(), z.boolean()]).optional(),
  weight: z.number().int().min(1).max(100).default(1),
});
const definition = z.object({
  id: text.optional(),
  name: text.min(1),
  record_type: text,
  kind: z.enum(['list', 'score', 'formula', 'playbook', 'guard']),
  spec: z.object({
    conditions: z.array(condition).max(24).default([]),
    exclusions: z.array(condition).max(24).default([]),
    match: z.enum(['any', 'all']).default('all'),
    enter: text.optional(),
    leave: text.optional(),
    playbook: text.optional(),
    left: text.optional(),
    right: text.optional(),
    operator: z.enum(['+', '-', '*', '/', '%']).optional(),
    template: text.optional(),
    recipes: z.array(text).max(10).default([]),
    required: z.array(text).max(20).default([]),
    recipe: text.optional(),
    goal: text.optional(),
    suppress: text.optional(),
    waitFor: text.optional(),
    hours: z.boolean().optional(),
    start: z.number().int().min(0).max(23).optional(),
    end: z.number().int().min(1).max(24).optional(),
  }),
});
export const rulesOf = async (db) =>
  (
    await db.query(
      'SELECT id,record_type,name,kind,spec,checked_at,last_error,updated_at,cardinality(members) AS count FROM data_rules ORDER BY name,id',
    )
  ).rows;
export async function validateRule(db, body, rules) {
  const parsed = definition.safeParse(body);
  if (!parsed.success) throw badRequest('Check the name, fields and values.');
  const rule = parsed.data,
    { kind, spec: s, record_type: type, id } = rule;
  if (kind !== 'list' && (s.enter || s.leave || s.playbook)) throw badRequest('Only lists can start automations.');
  if (kind === 'guard' && !s.hours && !s.suppress && !s.goal && !s.waitFor)
    throw badRequest('Choose a goal, waiting list, suppression or working hours.');
  if (!Object.hasOwn(ENROL_RECORD_BY_KEY, type)) throw badRequest('Choose a supported record.');
  const old = rules.find((r) => r.id === id);
  if (id && (!old || old.kind !== kind || old.record_type !== type))
    throw badRequest('Keep the record type and rule type when editing.');
  const fields = fieldsFor(type, kind === 'list' ? rules : []).map((f) => f.key);
  if (['list', 'score'].includes(kind) && !s.conditions.length) throw badRequest('Add at least one condition.');
  for (const c of [...s.conditions, ...s.exclusions]) {
    const op = enrolOperator(c.op);
    if (!fields.includes(c.field) || !op || op.changeOnly || (op.needsValue && !String(c.value ?? '').trim()))
      throw badRequest('Check the condition field, comparison and value.');
  }
  if (kind === 'formula' && (!fields.includes(s.left) || !fields.includes(s.right) || !s.operator))
    throw badRequest('Choose two numeric fields and an operation.');
  if (s.playbook && !rules.some((r) => r.kind === 'playbook' && r.record_type === type && r.id === s.playbook))
    throw badRequest('Choose a playbook for this type.');
  if (kind === 'playbook') {
    if (!['deal', 'property'].includes(type) || !s.template || s.required.some((k) => !fields.includes(k)))
      throw badRequest('Choose a deal or property and a project template.');
    if (!(await db.query("SELECT id FROM templates WHERE kind='project' AND id=$1", [s.template])).rows.length)
      throw badRequest('Unknown project template.');
  }
  if (kind === 'guard') {
    if (!s.recipe || (s.hours && !(s.start < s.end))) throw badRequest('Choose a recipe and valid working hours.');
    for (const list of [s.goal, s.suppress, s.waitFor].filter(Boolean)) {
      if (!rules.some((r) => r.kind === 'list' && r.record_type === type && r.id === list))
        throw badRequest('Choose a list of the same type.');
    }
  }
  for (const recipeId of [s.enter, s.leave, s.recipe, ...s.recipes].filter(Boolean)) {
    const recipe = (
      await db.query(
        'SELECT * FROM recipes WHERE id=$1 AND enabled AND NOT is_example AND NOT is_one_shot AND agent_key_id IS NULL',
        [recipeId],
      )
    ).rows[0];
    if (!recipe || (kind !== 'guard' && contactsWithoutAsking(recipe, { emails: true }).length))
      throw badRequest('Choose an active owner recipe with approval before outreach.');
  }
  return rule;
}

export async function saveRule(db, body, actor) {
  const rules = await rulesOf(db);
  const rule = await validateRule(db, body, rules);
  const id = rule.id || newId(),
    before = rules.find((r) => r.id === id);
  let members = [];
  if (rule.kind === 'list') {
    const records = await profiles(db, rule.record_type, rules, calendarDay(new Date()));
    members = [...records.values()].filter((r) => belongs(rule.spec, r)).map((r) => r.id);
  }
  await db.query(
    `INSERT INTO data_rules(id,kind,name,record_type,spec,members,checked_at)
    VALUES($1,$2,$3,$4,$5,$6,now()) ON CONFLICT(id) DO UPDATE SET name=excluded.name,spec=excluded.spec,
    members=excluded.members,checked_at=now(),last_error=null,updated_at=now()`,
    [id, rule.kind, rule.name, rule.record_type, JSON.stringify(rule.spec), members],
  );
  await audit(db, {
    actor,
    action: before ? 'update' : 'create',
    recordType: 'data_rules',
    recordId: id,
    before,
    after: rule,
  });
  return { id, count: members.length };
}
export async function removeRule(db, id, actor) {
  const rules = await rulesOf(db),
    before = rules.find((r) => r.id === id);
  if (
    !before ||
    id === 'quality' ||
    rules.some(
      ({ spec: s }) =>
        [s.goal, s.waitFor, s.suppress, s.playbook].includes(id) ||
        [...(s.conditions || []), ...(s.exclusions || [])].some((c) => c.field === 'metrics.' + id),
    )
  )
    throw badRequest('Remove dependent rules first.');
  await db.query('DELETE FROM data_rules WHERE id=$1', [id]);
  await audit(db, { actor, action: 'delete', recordType: 'data_rules', recordId: id, before });
  return { id };
}
export async function logChange(db, ruleId, type, id, source, detail, actor) {
  const key = newId();
  await db.query('INSERT INTO data_changes(id,rule_id,record_type,record_id,source,detail) VALUES($1,$2,$3,$4,$5,$6)', [
    key,
    ruleId,
    type,
    id,
    source,
    JSON.stringify(detail),
  ]);
  await audit(db, {
    actor,
    action: 'create',
    recordType: 'data_changes',
    recordId: key,
    after: { source, type, id, detail },
  });
  return key;
}
async function launch(db, rule, record, recipeId, actor, now, outside = false) {
  const recipe = (await db.query('SELECT * FROM recipes WHERE id=$1 FOR UPDATE', [recipeId])).rows[0];
  if (!recipe || contactsWithoutAsking(recipe, { emails: true }).length)
    throw badRequest('Check the recipe and add approval before any outreach.');
  const type = rule.record_type;
  const check = await checkEnrol(db, recipeId, { recordType: type, recordIds: [record.id] });
  const row = check.records[0];
  if (row.status !== 'ready') return { recipeId, skipped: row.reason || row.status };
  const start = await recordStart(db, recipe, { recordType: type, recordId: record.id });
  const run = await startRun(db, recipeId, {
    recordType: type,
    recordId: record.id,
    propertyId: start.propertyId,
    inputs: start.inputs,
    link: { metrics: record.metrics, dataRule: rule.id },
    actor,
    now,
    outside,
  });
  return { recipeId, runId: run.id };
}
export async function runPlaybook(db, ruleId, recordId, access, snapshot = null) {
  const rules = snapshot?.rules || (await rulesOf(db));
  const rule = rules.find((r) => r.id === ruleId && r.kind === 'playbook');
  if (!rule) throw badRequest('Choose a playbook.');
  const type = rule.record_type;
  const table = type === 'deal' ? 'deals' : 'properties';
  await db.query('SELECT id FROM ' + table + ' WHERE id=$1 FOR UPDATE', [recordId]);
  const rec = snapshot?.record || (await profiles(db, type, rules, calendarDay(new Date()))).get(recordId);
  if (!rec?.entity_id) throw badRequest('Choose a record with an owning entity.');
  for (const key of rule.spec.required)
    if (!String(getFieldValue(rec, key) ?? '').trim()) throw badRequest('Missing required field: ' + key);
  if (
    (
      await db.query(
        "SELECT id FROM projects WHERE deleted_at IS NULL AND data->>'playbook'=$1 AND data->>'playbookTarget'=$2",
        [rule.id, recordId],
      )
    ).rows.length
  )
    throw badRequest('Already attached. Archive the previous project before starting again.');
  const { project } = await projectFromTemplate(
    db,
    {
      template_id: rule.spec.template,
      name: rule.name + ' · ' + rec.label,
      entity_id: rec.entity_id,
      property_id: type === 'property' ? recordId : null,
      deal_id: type === 'deal' ? recordId : null,
      data: { playbook: rule.id, playbookTarget: recordId },
    },
    { access },
  );
  const runs = [];
  if (rule.spec.recipes.length && (await setting(db, 'recipe_kill_switch'))?.enabled)
    throw badRequest('Recipes are paused.');
  for (const recipe of new Set(rule.spec.recipes)) {
    const result = await launch(db, rule, rec, recipe, access.actor, new Date(), access.automation === true);
    if (result.skipped) throw badRequest(result.skipped);
    runs.push(result.runId);
  }
  await logChange(db, rule.id, type, recordId, rule.name, { project: project.id, runs }, access.actor);
  return { project: project.id, runs };
}

// A row lock makes membership and run creation atomic even with concurrent schedulers.
export async function refreshLists(db, now = new Date(), { force = false } = {}) {
  const due = (
    await db.query(
      "SELECT id FROM data_rules WHERE kind='list' AND ($2 OR checked_at IS NULL OR checked_at <= $1::timestamptz - interval '1 minute')",
      [now, force],
    )
  ).rows;
  if (!due.length || (await setting(db, 'recipe_kill_switch'))?.enabled) return 0;
  let started = 0;
  const rules = await rulesOf(db),
    cache = new Map();
  for (const { id } of due) {
    try {
      started += await db.transaction(async (tx) => {
        const rule = (
          await tx.query(
            "SELECT * FROM data_rules WHERE id=$1 AND ($3 OR checked_at IS NULL OR checked_at <= $2::timestamptz - interval '1 minute') FOR UPDATE SKIP LOCKED",
            [id, now, force],
          )
        ).rows[0];
        if (!rule) return 0;
        const type = rule.record_type;
        if (!cache.has(type)) cache.set(type, await profiles(tx, type, rules, calendarDay(now)));
        const records = cache.get(type);
        const next = [...records.values()].filter((r) => belongs(rule.spec, r)).map((r) => r.id);
        const delta = changes(rule.members, next);
        if (
          ((rule.spec.enter || rule.spec.playbook) && delta.enter.length > 100) ||
          (rule.spec.leave && delta.leave.length > 100)
        )
          throw badRequest('Over 100 changes. Check the rules, save a fresh baseline and enrol smaller groups.');
        let count = 0;
        for (const side of ['enter', 'leave'])
          for (const key of delta[side]) {
            const record = records.get(key);
            if (!record) continue;
            if (side === 'enter' && rule.spec.playbook) {
              const existing = await tx.query(
                "SELECT id FROM projects WHERE deleted_at IS NULL AND data->>'playbook'=$1 AND data->>'playbookTarget'=$2",
                [rule.spec.playbook, key],
              );
              if (!existing.rows.length)
                await runPlaybook(tx, rule.spec.playbook, key, { ...FULL_ACCESS, actor: 'scheduler' }, { rules, record });
            }
            const recipe = rule.spec[side];
            const result = recipe ? await launch(tx, rule, record, recipe, 'scheduler', now) : {};
            if (result.runId) count++;
            await logChange(tx, id, type, key, rule.name, { side, ...result }, 'scheduler');
          }
        await tx.query('UPDATE data_rules SET members=$2,checked_at=$3,last_error=null WHERE id=$1', [id, next, now]);
        return count;
      });
    } catch (e) {
      await db.query('UPDATE data_rules SET checked_at=$2,last_error=$3 WHERE id=$1', [
        id,
        now,
        String(e.message).slice(0, 220),
      ]);
    }
  }
  return started;
}

/** One smart list and everything on it now, with a value for every column it can show (F-568). */
export async function listRows(db, id) {
  const rules = await rulesOf(db);
  const list = rules.find((r) => r.id === id && r.kind === 'list');
  if (!list) throw notFound('That list was not found.');
  const type = list.record_type;
  const custom = (
    await db.query('SELECT key,label FROM field_definitions WHERE record_type=$1 AND NOT archived ORDER BY position', [type])
  ).rows;
  const fields = [...fieldsFor(type, rules), ...custom.map((f) => ({ key: 'custom.' + f.key, label: f.label }))].map(
    ({ key, label }) => ({ key, label: label.replace(/ ID$/, '') }),
  );
  const found = [...(await profiles(db, type, rules, calendarDay(new Date()))).values()].filter((r) => belongs(list.spec, r));
  // A saved link is an id, so show the name of what it points to.
  const linked = {};
  for (const [key, table, name] of [['entity_id', 'entities', 'name'], ['property_id', 'properties', 'name'], ['deal_id', 'deals', "data->>'address'"]])
    if (fields.some((f) => f.key === key))
      linked[key] = new Map((await db.query(`SELECT id,${name} AS name FROM ${table}`)).rows.map((r) => [r.id, r.name]));
  const rows = found
    .map((r) => ({
      id: r.id,
      name: r.label,
      ...(type === 'task' && { project_id: r.project_id }),
      ...(['tenancy', 'compliance'].includes(type) && { property_id: r.property_id }),
      values: Object.fromEntries(
        fields.map(({ key }) => {
          const value = getFieldValue(r, key) ?? null;
          return [key, linked[key] ? linked[key].get(value) || null : value];
        }),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  return { list, fields, rows };
}

export async function guardStep(db, run, step, now) {
  if (run.dry_run || !run.record_id) return false;
  const guards = (
    await db.query("SELECT spec FROM data_rules WHERE kind='guard' AND record_type=$1 AND spec->>'recipe'=$2", [
      run.record_type,
      run.recipe_id,
    ])
  ).rows;
  if (!guards.length) return false;
  let wait = false;
  const rules = await rulesOf(db);
  let record;
  for (const { spec } of guards) {
    if (spec.goal || spec.suppress || spec.waitFor) {
      record ??= (await profiles(db, run.record_type, rules, calendarDay(now))).get(run.record_id);
      const matches = (id) => id && record && belongs(rules.find((r) => r.id === id).spec, record);
      if (!record || matches(spec.goal) || matches(spec.suppress)) {
        await cancelRun(db, run.id, {
          actor: 'scheduler',
          reason: !record ? 'Record unavailable' : matches(spec.goal) ? 'Goal reached' : 'On suppression list',
        });
        return true;
      }
      if (spec.waitFor && !matches(spec.waitFor)) wait = true;
    }
    if (spec.hours && !withinHours(now, spec)) wait = true;
  }
  if (wait)
    await db.query('UPDATE recipe_step_runs SET lease_until=NULL,wake_at=$2 WHERE id=$1', [
      step.id,
      new Date(+new Date(now) + 60000),
    ]);
  return wait;
}
