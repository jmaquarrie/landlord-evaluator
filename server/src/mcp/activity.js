// What needs the owner's attention, and how recipes ran, for an outside agent. Like data.js, every field
// is listed by name. Never the messages themselves: no email bodies, transcripts, numbers dialled, step
// settings, inputs or drafts. Wording that anyone could have typed or AI wrote needs the Notes area.
import { attentionEmails, attentionRuns, dueItems } from '../domain/attention.js';
import { badRequest, notFound } from '../domain/errors.js';
import { MAX_ROWS } from './data.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const has = (key, area) => key.areas.includes(area);
const need = (key, area) => { if (!has(key, area)) throw badRequest("This key can't read that."); };
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));

/** Free text made safe to share: no keys or full web addresses, and no emails or phone numbers without People. */
export function clean(key, text, max = 1000) {
  if (text === null || text === undefined || typeof text === 'object') return null;
  let s = String(text)
    .replace(/https?:\/\/[^\s"'<>]+/gi, (u) => { try { return `${new URL(u).origin}/…`; } catch { return '[link]'; } })
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(/((?:api[_-]?key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, '$1[hidden]')
    .replace(/\b(?:sk|pk|nmcp|ghp|xox[a-z])[-_][\w-]{10,}/gi, '[hidden]')
    .replace(/\b(?=\w*\d)(?=\w*[a-z])\w{24,}\b/gi, '[hidden]');
  if (!has(key, 'contacts')) {
    s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]').replace(/(?<![\w-])(?:\+\d|0\d)[\d\s()-]{7,}\d(?!\w)/g, '[phone]');
  }
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

// ---- Whose is it? ----
const of = (table, id) => `(SELECT entity_id FROM ${table} WHERE id = ${id})`;
const viaProperty = (table, id) => `(SELECT p.entity_id FROM ${table} x JOIN properties p ON p.id = x.property_id WHERE x.id = ${id})`;
/** SQL for the owner of the record a row points at. Null when it has none or the kind isn't known here. */
const ownerOf = (type, id) => `CASE
  WHEN ${type} IN ('entity', 'entities') THEN ${id}
  WHEN ${type} IN ('property', 'properties') THEN ${of('properties', id)}
  WHEN ${type} IN ('project', 'projects') THEN ${of('projects', id)}
  WHEN ${type} IN ('deal', 'deals') THEN ${of('deals', id)}
  WHEN ${type} IN ('task', 'tasks') THEN (SELECT j.entity_id FROM tasks t JOIN projects j ON j.id = t.project_id WHERE t.id = ${id})
  WHEN ${type} IN ('viewing', 'viewings') THEN COALESCE(${viaProperty('viewings', id)}, (SELECT d.entity_id FROM viewings v JOIN deals d ON d.id = v.deal_id WHERE v.id = ${id}))
  WHEN ${type} IN ('email', 'emails') THEN ${viaProperty('emails', id)}
  WHEN ${type} IN ('call', 'calls') THEN ${viaProperty('call_records', id)}
  WHEN ${type} = 'recipe_run' THEN ${viaProperty('recipe_runs', id)} END`;

/**
 * Every owner a row can be traced to must be on the key. One that can't be traced to any owner is only for
 * a key that covers every owner, because it could be about any of them.
 */
async function scopeOf(db, key) {
  const every = !(await db.query('SELECT 1 FROM entities WHERE archived_at IS NULL AND id <> ALL($1) LIMIT 1', [key.entity_ids])).rows.length;
  const ids = new Set(key.entity_ids);
  return {
    every,
    sees: (entityId) => (entityId ? ids.has(entityId) : every),
    sql: (owners, add) => `(SELECT coalesce(bool_and(o = ANY(${add(key.entity_ids)})), ${every}) FROM unnest(ARRAY[${owners.join(', ')}]::text[]) o WHERE o IS NOT NULL)`,
  };
}
const RUN_OWNERS = ["(SELECT entity_id FROM properties WHERE id = r.property_id)", ownerOf('r.record_type', 'r.record_id'), ownerOf("r.inputs->>'recordType'", "r.inputs->>'recordId'")];

// ---- Needs your attention ----
// What a due item is about decides which other area it needs, so this can't be a way round the tick boxes.
const DUE_AREA = { loan: 'money', statement: 'money', contact: 'contacts' };
const AREA_NAME = { money: 'Money', contacts: 'People' };

export async function needsAttention(db, key, { entity_id, limit = 25 } = {}) {
  need(key, 'attention');
  if (entity_id !== undefined && !key.entity_ids.includes(entity_id)) throw notFound('Not available.');
  const scope = await scopeOf(db, key);
  const wanted = (id) => scope.sees(id) && (!entity_id || id === entity_id);
  const notes = has(key, 'notes');
  const n = Math.min(Math.max(Math.trunc(limit), 1), MAX_ROWS);
  const leftOut = new Set();

  const params = [];
  const add = (v) => `$${params.push(v)}`;
  const owners = ['a.entity_id', ownerOf('a.record_type', 'a.record_id')];
  // A decision for a recipe run belongs to whoever the run is about, which may only be known from its record.
  const runOwners = `(a.record_type <> 'recipe_run' OR a.record_type IS NULL OR EXISTS (SELECT 1 FROM recipe_runs r WHERE r.id = a.record_id AND ${scope.sql(RUN_OWNERS, add)}))`;
  const decisions = (await db.query(`SELECT a.id, a.kind, a.title, a.summary, a.record_type, a.record_id, a.entity_id, a.created_at, a.expires_at,
      COALESCE(a.entity_id, ${owners[1]}, (SELECT COALESCE(${RUN_OWNERS.join(', ')}) FROM recipe_runs r WHERE a.record_type = 'recipe_run' AND r.id = a.record_id)) AS owner
    FROM approvals a WHERE a.status = 'pending' AND (a.expires_at IS NULL OR a.expires_at > now()) AND ${runOwners}
      AND (a.record_type = 'recipe_run' OR ${scope.sql(owners, add)})
    ORDER BY a.created_at DESC LIMIT 500`, params)).rows.filter((a) => wanted(a.owner) && scope.sees(a.entity_id || a.owner));

  // Worked out one owner at a time unless the key covers all of them, so nothing is read for anyone else.
  const opts = scope.every && !entity_id ? [{}] : (entity_id ? [entity_id] : key.entity_ids).map((id) => ({ entityId: id }));
  const due = [];
  for (const o of opts) due.push(...await dueItems(db, { access: null, ...o }));
  const shown = due.filter((i) => i.alert && wanted(i.entity_id)).filter((i) => {
    const area = DUE_AREA[i.record_type];
    if (!area || has(key, area)) return true;
    leftOut.add(AREA_NAME[area]);
    return false;
  }).sort((a, b) => (a.due_on || '').localeCompare(b.due_on || ''));

  const emails = (await attentionEmails(db, { ids: scope.every ? null : key.entity_ids, limit: 500 })).filter((e) => wanted(e.property_entity_id));
  const callParams = [];
  const calls = (await db.query(`SELECT c.id, c.direction, c.status, c.started_at, c.property_id, c.contact_id, c.summary, c.triage->>'urgency' AS urgency, ct.name AS contact_name, p.entity_id AS owner
    FROM call_records c LEFT JOIN contacts ct ON ct.id = c.contact_id LEFT JOIN properties p ON p.id = c.property_id
    WHERE c.inbox_state = 'new' AND (c.triage->>'urgency' = 'urgent' OR jsonb_array_length(CASE jsonb_typeof(c.action_items) WHEN 'array' THEN c.action_items ELSE '[]' END) > 0 OR c.status IN ('voicemail', 'no_answer', 'failed'))
      AND ${scope.sql(['p.entity_id'], (v) => `$${callParams.push(v)}`)} ORDER BY c.started_at DESC LIMIT 500`, callParams)).rows.filter((c) => wanted(c.owner));

  const people = has(key, 'contacts');
  if ((emails.length || calls.length) && !people) leftOut.add(AREA_NAME.contacts);
  const part = (rows, shape) => ({ total: rows.length, items: rows.slice(0, n).map((r) => drop(shape(r))) });
  const runs = (await attentionRuns(db, { limit: 500 })).map((r) => r.id);
  const runRows = runs.length ? await runList(db, key, scope, (add2) => [`r.id = ANY(${add2(runs)})`, ...(entity_id ? [`${add2(entity_id)} = ANY(ARRAY[${RUN_OWNERS.join(', ')}])`] : [])], 500, 0) : [];
  const out = {
    decisions: part(decisions, (a) => ({
      id: a.id, kind: a.kind, title: clean(key, a.title), entity_id: a.owner, record_type: a.record_type, record_id: a.record_id,
      asked_at: a.created_at, expires_at: a.expires_at, details: notes ? clean(key, a.summary) : null,
    })),
    due: part(shown, (i) => ({
      type: i.type, title: clean(key, i.title), details: clean(key, i.detail), due_on: i.due_on, late: i.tone === 'danger' || null,
      entity_id: i.entity_id, property_id: i.property_id, record_type: i.record_type, record_id: i.record_id,
    })),
    emails: part(emails, (e) => ({
      id: e.id, subject: clean(key, e.subject, 200), from: people ? clean(key, e.from_name || e.from_address, 200) : null, received_at: e.received_at,
      urgent: e.attention_level === 'urgent' || null, reminder_at: e.remind_at, property_id: e.property_id, why: notes ? clean(key, e.attention_reason || e.summary) : null,
    })),
    calls: part(calls, (c) => ({
      id: c.id, direction: c.direction, status: c.status, at: c.started_at, urgent: c.urgency === 'urgent' || null, property_id: c.property_id,
      with: people ? c.contact_name : null, summary: notes ? clean(key, c.summary) : null,
    })),
    recipe_runs: part(runRows, (r) => shapeRun(key, has(key, 'recipes') ? r : { ...r, error: null })),
  };
  return {
    as_of: new Date().toISOString(), total: Object.values(out).reduce((sum, p) => sum + p.total, 0), ...out,
    ...(leftOut.size ? { needs_more_access: `Some details are left out because this key can't read: ${[...leftOut].join(', ')}.` } : {}),
    ...(scope.every ? {} : { note: "Only items linked to this key's owners. Items not linked to any owner are left out." }),
  };
}

// ---- Recipe runs and their logs ----
const RUN_COLUMNS = `r.id, rec.name AS recipe, r.status, r.dry_run, r.one_shot, r.started_at, r.finished_at, r.property_id, r.record_type, r.record_id,
  (r.status = 'awaiting_approval' OR EXISTS (SELECT 1 FROM recipe_runs b WHERE b.parent_run_id = r.id AND b.status = 'awaiting_approval') OR r.ai_review->>'important' = 'true') AS needs_you, r.ai_review->>'summary' AS review,
  (SELECT s.error FROM recipe_step_runs s WHERE s.run_id = r.id AND s.status = 'failed' ORDER BY s.updated_at DESC LIMIT 1) AS error`;
const shapeRun = (key, r) => drop({
  id: r.id, recipe: clean(key, r.recipe, 200), status: r.status, test_run: r.dry_run || null, one_shot: r.one_shot || null, started_at: r.started_at, finished_at: r.finished_at,
  needs_you: (r.needs_you && !['cancelled', 'expired'].includes(r.status)) || null, error: clean(key, r.error), property_id: r.property_id, record_type: r.record_type, record_id: r.record_id,
  review: has(key, 'notes') ? clean(key, r.review) : null,
});

async function runList(db, key, scope, conditions, limit, offset) {
  const params = [];
  const add = (v) => `$${params.push(v)}`;
  const where = [scope.sql(RUN_OWNERS, add), ...conditions(add)];
  return (await db.query(`SELECT ${RUN_COLUMNS} FROM recipe_runs r LEFT JOIN recipes rec ON rec.id = r.recipe_id
    WHERE ${where.join(' AND ')} ORDER BY r.started_at DESC, r.id LIMIT ${Number(limit)} OFFSET ${add(offset)}`, params)).rows;
}

export const RUN_STATUSES = ['running', 'waiting', 'awaiting_approval', 'paused', 'completed', 'failed', 'cancelled', 'expired'];

export async function listRecipeRuns(db, key, { recipe, status, property_id, from, to, limit = 25, offset = 0 } = {}) {
  need(key, 'recipes');
  for (const v of [from, to]) if (v !== undefined && (!DAY.test(v) || Number.isNaN(Date.parse(v)))) throw badRequest('Dates are YYYY-MM-DD.');
  const n = Math.min(Math.max(Math.trunc(limit), 1), MAX_ROWS);
  const start = Math.max(0, Math.trunc(offset));
  const rows = await runList(db, key, await scopeOf(db, key), (add) => {
    const where = ['r.parent_run_id IS NULL'];
    const day = "(r.started_at AT TIME ZONE 'Europe/London')::date";
    if (recipe?.trim()) where.push(`strpos(lower(rec.name), lower(${add(recipe.trim())})) > 0`);
    if (status) where.push(`r.status = ${add(status)}`);
    if (property_id) where.push(`r.property_id = ${add(property_id)}`);
    if (from) where.push(`${day} >= ${add(from)}::date`);
    if (to) where.push(`${day} <= ${add(to)}::date`);
    return where;
  }, n + 1, start);
  return { records: rows.slice(0, n).map((r) => shapeRun(key, r)), ...(rows.length > n ? { next_offset: start + n } : {}) };
}

/** Step names and kinds by id, from the version of the recipe that ran. Steps can sit inside other steps. */
function stepNames(node, out = new Map()) {
  if (Array.isArray(node)) node.forEach((x) => stepNames(x, out));
  else if (node && typeof node === 'object') {
    if (typeof node.id === 'string' && typeof node.type === 'string') out.set(node.id, node);
    Object.values(node).forEach((x) => stepNames(x, out));
  }
  return out;
}

const PLAIN = ['channel', 'decision', 'approved', 'matched', 'which', 'count', 'important', 'logged', 'today'];
const WORDS = ['summary', 'title', 'message', 'text', 'choice', 'recommendation', 'reason'];
function result(key, output) {
  if (!output || typeof output !== 'object') return null;
  const words = !has(key, 'notes') || ['email', 'sms'].includes(output.channel) ? [] : output.channel === 'call' ? ['summary'] : WORDS;
  const out = drop(Object.fromEntries([...PLAIN, ...words].map((k) => [k, typeof output[k] === 'string' ? clean(key, output[k]) : ['number', 'boolean'].includes(typeof output[k]) ? output[k] : null])));
  return Object.keys(out).length ? out : null;
}
// People are named by their email address in the log. An agent only needs to know a person did it.
const who = (actor) => (/^(engine|scheduler|safety|calls|automation|system)$/.test(actor) ? actor : String(actor).startsWith('agent: ') ? 'outside agent' : 'person');

export async function getRecipeRun(db, key, { id }) {
  need(key, 'recipes');
  const row = (await runList(db, key, await scopeOf(db, key), (add) => [`r.id = ${add(id)}`], 1, 0))[0];
  if (!row) throw notFound('No recipe run with that ID.');
  const { recipe_id: recipeId, recipe_version: version } = (await db.query('SELECT recipe_id, recipe_version FROM recipe_runs WHERE id = $1', [id])).rows[0];
  const snapshot = (await db.query('SELECT snapshot FROM recipe_versions WHERE recipe_id = $1 AND version = $2', [recipeId, version])).rows[0]?.snapshot;
  const named = stepNames(snapshot?.steps);
  const steps = (await db.query(`SELECT id, step_id, item_index, status, attempt, started_at, finished_at, wake_at, defer_reason, error, output
    FROM recipe_step_runs WHERE run_id = $1 ORDER BY created_at, item_index NULLS FIRST LIMIT 201`, [id])).rows;
  const log = (await db.query('SELECT at, actor, type, detail FROM recipe_audit_events WHERE run_id = $1 ORDER BY at DESC, id LIMIT 201', [id])).rows;
  const branches = (await db.query('SELECT id, item_label, status, current_step_id FROM recipe_runs WHERE parent_run_id = $1 ORDER BY started_at, id LIMIT 60', [id])).rows;
  return {
    run: shapeRun(key, row),
    // Each person in a list has a run of their own. Look one up with its id.
    ...(branches.length ? { for_each: branches.map((b) => drop({ id: b.id, name: clean(key, b.item_label, 200), status: b.status, step: b.current_step_id })) } : {}),
    steps: steps.slice(0, 200).map((s) => drop({
      step_run_id: s.id, step: s.step_id, name: clean(key, named.get(s.step_id)?.name, 200), type: named.get(s.step_id)?.type, item: s.item_index, status: s.status, attempt: s.attempt > 1 ? s.attempt : null,
      started_at: s.started_at, finished_at: s.finished_at, next_try_at: ['pending', 'waiting'].includes(s.status) ? s.wake_at : null, held_because: s.defer_reason, error: clean(key, s.error), result: result(key, s.output),
    })),
    log: log.slice(0, 200).reverse().map((e) => drop({
      at: e.at, by: who(e.actor), event: e.type, step: e.detail?.stepId, code: clean(key, e.detail?.code, 100), reason: clean(key, e.detail?.reason), error: clean(key, e.detail?.error), retry_at: e.detail?.retryAt,
    })),
    ...(steps.length > 200 || log.length > 200 ? { shortened: 'Only the first 200 steps and the latest 200 log entries are shown.' } : {}),
  };
}
