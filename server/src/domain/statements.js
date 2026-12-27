// Letting agent statements: save what a reader found, check it, and post it to the ledger.
// Flow: upload (draft) -> review and fix lines -> post (ledger lines created) | reject.
import { activeWording, applyWording, learnFromCorrection } from './learning.js';
import { agencies } from './agencies.js';
import { badRequest, HttpError, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { audit } from './audit.js';
import { latestSettings } from './settings.js';
import { createRecord, ownerOn } from './records.js';
import { parseWithAi, parseWithRules } from './statementParser.js';
import { rentChecks } from './tenancies.js';
import { getAutopilotSettings } from './autopilot.js';
import { emitRecipeEvent } from './recipes/engine.js';

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** AI reader settings from the environment (or test overrides). */
export function aiConfig(env = process.env) {
  if (!env.STATEMENT_AI_URL || !env.STATEMENT_AI_MODEL) return null;
  return { url: env.STATEMENT_AI_URL, key: env.STATEMENT_AI_KEY || '', model: env.STATEMENT_AI_MODEL };
}

async function allProperties(db) {
  return (await db.query('SELECT id, name, address, postcode, entity_id FROM properties ORDER BY name')).rows;
}

/** Read text with the chosen reader. Falls back to the free reader if the AI one fails. */
export async function readStatement(db, text, { parser = 'rules', ai = null, fetchImpl, fallbackDate = today() } = {}) {
  const settings = await latestSettings(db);
  const learned = applyWording(settings.statement_rules || {}, await allProperties(db), await activeWording(db));
  const properties = learned.properties;
  settings.statement_rules = learned.rules;
  if (parser === 'ai') {
    try {
      const parsed = await parseWithAi(text, { properties, categories: (await lists(db)).cost_categories || [], ai, fetchImpl, db });
      return { ...parsed, parser: 'ai' };
    } catch (err) {
      const parsed = parseWithRules(text, { properties, rules: settings.statement_rules || {}, fallbackDate });
      parsed.notes.unshift(`AI reader failed (${err.message}); used the free reader instead.`);
      return { ...parsed, parser: 'rules' };
    }
  }
  return { ...parseWithRules(text, { properties, rules: settings.statement_rules || {}, fallbackDate }), parser: 'rules' };
}

async function lists(db) {
  const { rows } = await db.query('SELECT key, items FROM lists');
  return Object.fromEntries(rows.map((r) => [r.key, r.items]));
}

async function replaceLines(db, statementId, lines) {
  await db.query('DELETE FROM statement_lines WHERE statement_id = $1', [statementId]);
  let position = 0;
  for (const l of lines) {
    await db.query(
      `INSERT INTO statement_lines (id, statement_id, position, property_id, property_hint, date, description, category, amount, capital_or_revenue)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [newId(), statementId, position++, l.property_id, l.property_hint, l.date, l.description, l.category, l.amount, l.capital_or_revenue || 'revenue'],
    );
  }
}

export async function getStatement(db, id) {
  const statement = (await db.query('SELECT * FROM statements WHERE id = $1', [id])).rows[0];
  if (!statement) throw notFound('Statement not found');
  const lines = (await db.query('SELECT * FROM statement_lines WHERE statement_id = $1 ORDER BY position, id', [id])).rows;
  return { statement, lines };
}

/**
 * Checks a reviewer should see before posting. level "error" blocks posting (unless forced),
 * "warning" needs a look, "info" is for awareness.
 */
export async function checkStatement(db, statement, lines) {
  const problems = [];
  const live = lines.filter((l) => !l.skip);
  const total = round2(live.reduce((s, l) => s + Number(l.amount), 0));
  if (statement.stated_payout === null || statement.stated_payout === undefined) {
    problems.push({ level: 'warning', code: 'no_payout', message: 'No "paid to you" amount found, so the total could not be checked. Enter it from the statement.' });
  } else if (Math.abs(total - Number(statement.stated_payout)) > 0.009) {
    problems.push({
      level: 'error', code: 'total_mismatch',
      message: `Lines add up to £${total.toFixed(2)} but the statement says £${Number(statement.stated_payout).toFixed(2)} was paid (difference £${(Number(statement.stated_payout) - total).toFixed(2)}).`,
    });
  }
  const settings = await latestSettings(db, statement.period_end || today());
  const limit = Number(settings.approval_limits?.repairGbp);
  for (const l of live) {
    if (!l.property_id) {
      problems.push({ level: 'error', code: 'no_property', line_id: l.id, message: `"${l.description}" is not matched to a property${l.property_hint ? ` (statement says: ${l.property_hint})` : ''}.` });
    }
    if (l.category === 'Repairs' && limit && Math.abs(Number(l.amount)) > limit) {
      problems.push({ level: 'warning', code: 'over_limit', line_id: l.id, message: `Repair "${l.description}" is £${Math.abs(Number(l.amount)).toFixed(2)}, over your £${limit} approval limit. Did you approve it?` });
    }
  }
  if (!live.length) problems.push({ level: 'error', code: 'no_lines', message: 'There are no lines to post.' });
  // Rent received vs the tenancy, for each property on the statement (and each one this agent manages).
  const rentByProperty = {};
  for (const l of live) if (l.property_id && l.category === 'Rent') rentByProperty[l.property_id] = round2((rentByProperty[l.property_id] || 0) + Number(l.amount));
  const tenancies = (await db.query("SELECT * FROM tenancies WHERE status <> 'ended'")).rows;
  const props = (await db.query('SELECT id, name, letting_agent_id FROM properties')).rows;
  // Whoever at the agency it came from, the statement is the company's.
  const agency = (await agencies(db)).members(statement.agent_contact_id);
  const agentPropertyIds = props.filter((p) => agency.includes(p.letting_agent_id) || tenancies.some((t) => t.property_id === p.id && agency.includes(t.agent_contact_id))).map((p) => p.id);
  problems.push(...rentChecks({
    statement, rentByProperty, tenancies, agentPropertyIds,
    propertyNames: Object.fromEntries(props.map((p) => [p.id, p.name])),
    toleranceGbp: Number(settings.tenancy_alerts?.rentToleranceGbp ?? 1),
  }));
  const dup = (await db.query(
    `SELECT id FROM statements WHERE id <> $1 AND status <> 'rejected'
       AND period_start IS NOT DISTINCT FROM $2 AND period_end IS NOT DISTINCT FROM $3
       AND (agent_contact_id = ANY($4) OR (agent_contact_id IS NULL AND cardinality($4::text[]) = 0)) AND period_start IS NOT NULL`,
    [statement.id, statement.period_start, statement.period_end, agency],
  )).rows[0];
  if (dup) problems.push({ level: 'warning', code: 'duplicate', other_id: dup.id, message: 'Another statement from this agent covers the same period. Is this a duplicate?' });
  return problems;
}

/** The payout split by owning entity: what each entity's books should receive. */
export async function splitByEntity(db, statement, lines) {
  const byEntity = new Map();
  for (const l of lines.filter((x) => !x.skip)) {
    const date = l.date || statement.period_end || today();
    const entity = l.property_id ? await ownerOn(db, l.property_id, date) : null;
    const key = entity || 'unassigned';
    byEntity.set(key, round2((byEntity.get(key) || 0) + Number(l.amount)));
  }
  const names = new Map((await db.query('SELECT id, name, color FROM entities')).rows.map((e) => [e.id, e]));
  return [...byEntity].map(([entity_id, amount]) => ({
    entity_id: entity_id === 'unassigned' ? null : entity_id,
    name: names.get(entity_id)?.name || 'Not matched',
    color: names.get(entity_id)?.color || null,
    amount,
  }));
}

async function refreshProblems(db, id) {
  const { statement, lines } = await getStatement(db, id);
  const problems = await checkStatement(db, statement, lines);
  await db.query('UPDATE statements SET problems = $2, updated_at = now() WHERE id = $1', [id, JSON.stringify(problems)]);
  return problems;
}

export async function statementDetail(db, id) {
  const { statement, lines } = await getStatement(db, id);
  const problems = statement.status === 'draft' ? await refreshProblems(db, id) : statement.problems;
  const total = round2(lines.filter((l) => !l.skip).reduce((s, l) => s + Number(l.amount), 0));
  return { statement: { ...statement, problems }, lines, total, split: await splitByEntity(db, statement, lines) };
}

export async function listStatements(db, { status } = {}) {
  const params = [];
  const where = status ? `WHERE s.status = $${params.push(status)}` : '';
  return (await db.query(
    `SELECT s.id, s.agent_contact_id, coalesce(co.name, nullif(c.company, ''), c.name) AS agent_name, s.period_start, s.period_end, s.received_on, s.filename,
            s.status, s.parser, s.stated_payout, s.problems, s.posted_at, s.created_at,
            (SELECT count(*)::int FROM statement_lines l WHERE l.statement_id = s.id) AS line_count,
            (SELECT coalesce(sum(amount), 0) FROM statement_lines l WHERE l.statement_id = s.id AND NOT l.skip) AS total
       FROM statements s LEFT JOIN contacts c ON c.id = s.agent_contact_id
         LEFT JOIN companies co ON co.id = c.company_id AND co.deleted_at IS NULL
       ${where} ORDER BY coalesce(s.period_end, s.received_on) DESC, s.created_at DESC`,
    params,
  )).rows;
}

/** Save a new statement from its text. */
export async function createStatement(db, { text, filename = null, attachment_id = null, agent_contact_id = null, received_on = today(), parser = 'rules', ai, fetchImpl, actor }) {
  if (!String(text || '').trim()) throw badRequest('The statement has no readable text. If it is a scan, add the lines by hand or use the AI reader.');
  const read = await readStatement(db, text, { parser, ai, fetchImpl, fallbackDate: received_on });
  const id = newId();
  await db.query(
    `INSERT INTO statements (id, agent_contact_id, period_start, period_end, received_on, filename, attachment_id, parser, stated_payout, raw_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, agent_contact_id || null, read.period_start, read.period_end, received_on, filename, attachment_id, read.parser, read.stated_payout, text],
  );
  await replaceLines(db, id, read.lines);
  await refreshProblems(db, id);
  if (read.notes.length) {
    const { statement } = await getStatement(db, id);
    const notes = read.notes.map((message) => ({ level: 'info', code: 'reader_note', message }));
    await db.query('UPDATE statements SET problems = $2 WHERE id = $1', [id, JSON.stringify([...notes, ...statement.problems])]);
  }
  await audit(db, { actor, action: 'create', recordType: 'statement', recordId: id, after: { filename, parser: read.parser, lines: read.lines.length } });
  const homes = (await db.query('SELECT DISTINCT property_id FROM statement_lines WHERE statement_id = $1 AND property_id IS NOT NULL', [id])).rows;
  emitRecipeEvent(db, 'statement.received', {
    statementId: id, amount: read.stated_payout, filename, propertyId: homes.length === 1 ? homes[0].property_id : null,
    ...(agent_contact_id ? { recordType: 'contact', recordId: agent_contact_id } : {}),
  }, { dedupeKey: `statement:${id}` }).catch(() => {});
  return statementDetail(db, id);
}

/** Read the saved text again (e.g. after adding a property, or with the AI reader). */
export async function reparseStatement(db, id, { parser = 'rules', ai, fetchImpl, actor }) {
  const { statement } = await getStatement(db, id);
  assertDraft(statement);
  const read = await readStatement(db, statement.raw_text || '', { parser, ai, fetchImpl, fallbackDate: statement.received_on });
  await db.query(
    'UPDATE statements SET period_start = $2, period_end = $3, stated_payout = $4, parser = $5, updated_at = now() WHERE id = $1',
    [id, read.period_start, read.period_end, read.stated_payout, read.parser],
  );
  await replaceLines(db, id, read.lines);
  await audit(db, { actor, action: 'reparse', recordType: 'statement', recordId: id, after: { parser: read.parser } });
  return statementDetail(db, id);
}

function assertDraft(statement) {
  if (statement.status === 'posted') throw new HttpError(409, 'This statement is already posted to the ledger');
}

const STATEMENT_FIELDS = ['agent_contact_id', 'period_start', 'period_end', 'received_on', 'stated_payout', 'status'];
const LINE_FIELDS = ['property_id', 'project_id', 'date', 'description', 'category', 'amount', 'capital_or_revenue', 'skip'];

function pickFields(body, allowed) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) {
    if (!allowed.includes(k)) throw badRequest(`Unknown field: ${k}`);
    out[k] = v === '' ? null : v;
  }
  return out;
}

async function updateRow(db, table, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  await db.query(`UPDATE ${table} SET ${sets} WHERE id = $1`, [id, ...keys.map((k) => fields[k])]);
}

export async function updateStatement(db, id, body, { actor }) {
  const { statement } = await getStatement(db, id);
  const fields = pickFields(body, STATEMENT_FIELDS);
  assertDraft(statement);
  if (fields.status && !['draft', 'rejected'].includes(fields.status)) throw badRequest('Use "Post to ledger" to post a statement');
  await updateRow(db, 'statements', id, { ...fields, updated_at: new Date().toISOString() });
  await audit(db, { actor, action: 'update', recordType: 'statement', recordId: id, before: statement, after: fields });
  return statementDetail(db, id);
}

export async function upsertLine(db, id, lineId, body, { actor }) {
  const { statement, lines } = await getStatement(db, id);
  assertDraft(statement);
  const fields = pickFields(body, LINE_FIELDS);
  if (fields.amount !== undefined) {
    if (fields.amount === null || !Number.isFinite(Number(fields.amount))) throw badRequest('amount must be a number');
    fields.amount = round2(fields.amount);
  }
  if (lineId) {
    const before = lines.find((l) => l.id === lineId);
    if (!before) throw notFound('Line not found');
    await updateRow(db, 'statement_lines', lineId, fields);
    await learnFromCorrection(db, before, fields);
  } else {
    if (fields.amount === undefined) throw badRequest('amount is required');
    const position = lines.length ? Math.max(...lines.map((l) => l.position)) + 1 : 0;
    await db.query(
      `INSERT INTO statement_lines (id, statement_id, position, property_id, date, description, category, amount, capital_or_revenue, skip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [newId(), id, position, fields.property_id ?? null, fields.date ?? statement.period_end, fields.description ?? 'Added by hand',
        fields.category ?? 'Other', fields.amount, fields.capital_or_revenue ?? 'revenue', fields.skip ?? false],
    );
  }
  await audit(db, { actor, action: lineId ? 'update-line' : 'add-line', recordType: 'statement', recordId: id, after: { lineId, ...fields } });
  return statementDetail(db, id);
}

export async function deleteLine(db, id, lineId, { actor }) {
  const { statement } = await getStatement(db, id);
  assertDraft(statement);
  await db.query('DELETE FROM statement_lines WHERE id = $1 AND statement_id = $2', [lineId, id]);
  await audit(db, { actor, action: 'delete-line', recordType: 'statement', recordId: id, before: { lineId } });
  return statementDetail(db, id);
}

export async function deleteStatement(db, id, { actor }) {
  const { statement } = await getStatement(db, id);
  assertDraft(statement);
  await db.query('DELETE FROM statements WHERE id = $1', [id]);
  await audit(db, { actor, action: 'delete', recordType: 'statement', recordId: id, before: statement });
  return statement;
}

/**
 * Post every line to the ledger, in the entity that owned the property on the line's date.
 * Safe to run again: lines already posted are skipped, so a failure halfway can be retried.
 */
export async function postStatement(db, id, { force = false, actor }) {
  const detail = await statementDetail(db, id);
  const { statement, lines } = detail;
  if (statement.status === 'posted') throw new HttpError(409, 'This statement is already posted to the ledger');
  if (statement.status === 'rejected') throw badRequest('This statement was rejected. Set it back to draft first.');
  const errors = statement.problems.filter((p) => p.level === 'error');
  const blocking = force ? errors.filter((p) => p.code !== 'total_mismatch') : errors;
  if (blocking.length) throw badRequest('Fix these before posting', blocking);
  let posted = 0;
  for (const l of lines) {
    if (l.skip || l.ledger_line_id) continue;
    const ledger = await createRecord(db, 'ledger', {
      property_id: l.property_id,
      project_id: l.project_id || null,
      date: l.date || statement.period_end || statement.received_on,
      amount: l.amount,
      category: l.category,
      capital_or_revenue: l.capital_or_revenue || 'revenue',
      source: 'agent-statement',
      external_ref: `statement:${statement.id}:${l.id}`,
      description: l.description,
    }, { access: { actor, isOwner: true, read: new Set(), write: new Set() } });
    await db.query('UPDATE statement_lines SET ledger_line_id = $2 WHERE id = $1', [l.id, ledger.id]);
    posted++;
  }
  await db.query("UPDATE statements SET status = 'posted', posted_at = now(), updated_at = now() WHERE id = $1", [id]);
  await audit(db, { actor, action: 'post', recordType: 'statement', recordId: id, after: { posted, forced: force } });
  return { ...(await statementDetail(db, id)), posted };
}

/** Auto-post a clean letting-agent statement with zero errors/warnings when enabled in Autopilot settings. */
export async function maybeAutoPostStatement(db, id) {
  try {
    const auto = await getAutopilotSettings(db);
    if (!auto.autoPostCleanStatements) return { autoPosted: false };
    const detail = await statementDetail(db, id);
    if (detail.statement.status !== 'draft') return { autoPosted: false };
    const blocking = (detail.statement.problems || []).filter((p) => p.level === 'error' || p.level === 'warning');
    const live = detail.lines.filter((l) => !l.skip);
    if (blocking.length > 0 || !live.length || live.some((l) => !l.property_id)) return { autoPosted: false };
    const posted = await postStatement(db, id, { force: false, actor: 'autopilot' });
    return { autoPosted: true, posted: posted.posted };
  } catch {
    return { autoPosted: false };
  }
}
