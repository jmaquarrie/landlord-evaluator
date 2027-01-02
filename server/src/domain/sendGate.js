// The one check every message passes before it leaves (Settings › Message approval, decision 246).
//
// 1. Every message is an approval row with a `way`: the switch that covers it. The code that makes it says
//    which; nothing in a request can. One that doesn't say counts as written by an outside program.
// 2. A row is let go by a person, by its switch being off, or by an override on its recipe. The database
//    refuses anything else, and refuses a change to a message after it was let go (migration 110).
// 3. The check is made again at the moment of sending. Live senders need a clearance, which only this file
//    makes, works once, and fits one message. A new way of sending that forgets the check can't send.
//
// If the setting can't be read, it asks.
import { createHash } from 'node:crypto';
import { cleanMessageApproval, modeOf, PLACES, WAYS, wayOf } from '../../../src/lib/messageApproval.js';
import { audit } from './audit.js';
import { forbidden } from './access.js';
import { badRequest, conflict, notFound } from './errors.js';
import { today } from './ids.js';
import { setting } from './settings.js';
import { publishEvent } from './events.js';

export const MESSAGE_APPROVAL_KEY = 'message_approval';
const MESSAGE_KINDS = ['email', 'message', 'call'];

/** Something that goes to another person. */
// A call's other approval, about what was agreed on it, rings nobody and has no action.
export const isMessage = (a) => MESSAGE_KINDS.includes(a?.kind) && (a.kind !== 'call' || Boolean(a.payload?.action));
/** An answer that lets a recipe send something. */
export const coversMessages = (a) => a?.kind === 'recipe' && Boolean(a.payload?.action === 'approve_emails' || a.payload?.message);

export async function messageApproval(db) {
  try {
    return cleanMessageApproval(await setting(db, MESSAGE_APPROVAL_KEY));
  } catch {
    return cleanMessageApproval(null);
  }
}

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const hash = (v) => createHash('sha256').update(JSON.stringify(sorted(v))).digest('hex');

// ---- An override on one recipe or one shot ----

/** What an override was accepted for. Change any of it and the recipe asks again. */
export const recipeFingerprint = (r) => hash([r.steps || [], r.trigger || {}, r.inputs || [], r.attached_record_id || null]);
export const overrideOn = (recipe) => Boolean(recipe?.send_override?.fingerprint && recipe.send_override.fingerprint === recipeFingerprint(recipe));

/** May this run send without asking? Read fresh each time, so taking it back stops the messages still to go. */
export async function runOverride(db, runId) {
  if (!runId) return null;
  const row = (await db.query(
    `SELECT r.*, v.snapshot, run.dry_run FROM recipe_runs run JOIN recipes r ON r.id = run.recipe_id
       LEFT JOIN recipe_versions v ON v.recipe_id = run.recipe_id AND v.version = run.recipe_version WHERE run.id = $1`, [runId])).rows[0];
  if (!row || !overrideOn(row)) return null;
  // A run keeps the steps it started with, so those have to be the ones accepted too.
  if (row.snapshot && recipeFingerprint(row.snapshot) !== row.send_override.fingerprint) return null;
  return await outsideRun(db, runId) ? null : row.send_override;
}

/** Was the run, or the one that began it, started by an outside program? */
export async function outsideRun(db, runId) {
  const { rows } = await db.query(
    `WITH RECURSIVE up AS (SELECT id, parent_run_id, outside FROM recipe_runs WHERE id = $1
       UNION SELECT r.id, r.parent_run_id, r.outside FROM recipe_runs r JOIN up ON r.id = up.parent_run_id)
     SELECT bool_or(outside) AS outside, count(*)::int AS n FROM up`, [runId]);
  return !rows[0].n || rows[0].outside === true;
}

export async function setRecipeOverride(db, id, { on, acknowledged }, { actor }) {
  return db.transaction(async (tx) => {
    const before = (await tx.query('SELECT * FROM recipes WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!before) throw notFound('Recipe not found');
    if (on && before.is_example) throw badRequest('Copy this example first.');
    if (on && before.agent_key_id) throw badRequest('An outside agent built this recipe. Check the steps and save it first.');
    if (on && acknowledged !== true) throw badRequest('Accept the warning first.');
    const next = on ? { by: actor, at: new Date().toISOString(), fingerprint: recipeFingerprint(before) } : null;
    const row = (await tx.query('UPDATE recipes SET send_override = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, next && JSON.stringify(next)])).rows[0];
    await audit(tx, { actor, action: on ? 'send-without-asking' : 'ask-again', recordType: 'recipes', recordId: id,
      before: { send_override: before.send_override }, after: { send_override: next } });
    if (!on) await recall(tx, { actor });
    return row;
  });
}

// ---- The setting ----

export async function saveMessageApproval(db, patch, { actor }) {
  const before = await messageApproval(db);
  for (const [k, v] of Object.entries(patch?.ways || {})) {
    const way = wayOf(k);
    if (!way) throw badRequest('That is not a way of sending.');
    if (way.fixed) throw badRequest(`${way.label} always ask.`);
    if (!['ask', 'send', ...(way.timed ? ['undo'] : [])].includes(v)) throw badRequest(`Choose whether ${way.label} asks you first.`);
  }
  for (const [k, v] of Object.entries(patch?.places || {})) if (!PLACES.some((p) => p.key === k && !p.fixed) || typeof v !== 'boolean') throw badRequest('That is not a place you can switch.');
  const after = cleanMessageApproval({ ways: { ...before.ways, ...patch?.ways }, places: { ...before.places, ...patch?.places } });
  await db.transaction(async (tx) => {
    await tx.query(`INSERT INTO settings (key, effective_from, value) VALUES ($1, $2, $3)
      ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [MESSAGE_APPROVAL_KEY, today(), JSON.stringify(after)]);
    await audit(tx, { actor, action: 'update', recordType: 'settings', recordId: MESSAGE_APPROVAL_KEY, before, after });
    await recall(tx, { actor });
  });
  return after;
}

/** Turning "Ask me first" back on also covers what was let go and hasn't left yet. */
async function recall(db, { actor }) {
  const cfg = await messageApproval(db);
  const asks = WAYS.filter((w) => modeOf(cfg, w.key) === 'ask').map((w) => w.key);
  await db.query("UPDATE approvals SET auto_approve_at = NULL WHERE status = 'pending' AND auto_approve_at IS NOT NULL AND way = ANY($1)", [asks]);
  const { rows } = await db.query("SELECT * FROM approvals WHERE status = 'approved' AND claimed_at IS NULL AND released_by IN ('setting', 'override') FOR UPDATE");
  for (const a of rows) if (!(await stillReleased(db, a, cfg))) await hold(db, a, { actor });
}

async function hold(db, a, { actor }) {
  const { rows } = await db.query(
    `UPDATE approvals SET status = 'pending', decided_by = NULL, decided_at = NULL, decision_note = NULL, auto_approve_at = NULL, queued_at = NULL, updated_at = now()
      WHERE id = $1 AND status = 'approved' AND claimed_at IS NULL RETURNING *`, [a.id]);
  if (!rows[0]) return;
  await audit(db, { actor, action: 'hold', recordType: 'approvals', recordId: a.id, before: a, after: rows[0] });
  publishEvent('approval', { id: a.id, status: 'pending', kind: a.kind });
}

/** Whatever let it go must still be true now. */
async function stillReleased(db, a, cfg = null) {
  if (a.released_by === 'person') return true;
  if (a.released_by === 'override') return Boolean(await runOverride(db, a.payload?.runId));
  if (a.released_by !== 'setting') return false;
  return modeOf(cfg || await messageApproval(db), a.way) !== 'ask' && !(a.payload?.runId && await outsideRun(db, a.payload.runId));
}

// ---- Letting one go ----

/** For routes: a person pressing Send is their approval. An automation key pressing it is an outside program. */
export const sentBy = (access, way) => (access.automation ? { way: 'outside' } : { way, place: 'app' });

/** What the switch says for a message about to be made. */
export async function modeFor(db, way) {
  return modeOf(await messageApproval(db), way);
}

/** Only a person signed in, or a place they switched on, can approve a message. */
export async function mayApproveFrom(db, a, place) {
  if (a.way === 'assistant') return place === 'app';
  if (place === 'app' || (!isMessage(a) && !coversMessages(a))) return true;
  return (await messageApproval(db)).places[place] === true;
}

const PLACE_WORDS = { telegram: 'Telegram', links: 'a link or phone button' };
/**
 * Who is letting this message go? Returns { released_by, covered_by }, or refuses.
 *   place       a person pressed Approve or Send: 'app', 'telegram' or 'links'
 *   cover       { approvalId, runId, stepRunId }: the person already approved this exact message in a step before it
 * With neither, only the switch or the recipe's override can.
 */
export async function releaseFor(db, a, next, { place = null, cover = null } = {}) {
  if (place) {
    if (!(await mayApproveFrom(db, a, place))) throw forbidden(`Approving messages from ${PLACE_WORDS[place] || 'there'} is switched off. Open NectarOS to approve it.`);
    // What they were shown there was sent when it was asked for.
    if (place !== 'app' && isMessage(a) && (JSON.stringify(sorted(next)) !== JSON.stringify(sorted(a.payload)) || new Date(a.updated_at) - new Date(a.created_at) > 2000)) throw conflict('This message has been edited since you were asked. Open NectarOS to read it.');
    return { released_by: 'person', covered_by: null };
  }
  if (!isMessage(a)) {
    if (coversMessages(a)) throw forbidden('Only you can approve this.');
    return { released_by: null, covered_by: null };
  }
  if (cover && await covers(db, a, cover)) return { released_by: 'person', covered_by: `${cover.approvalId}:${cover.runId}` };
  if (JSON.stringify(sorted(next)) === JSON.stringify(sorted(a.payload))) {
    if (await stillReleased(db, { ...a, released_by: 'setting' })) return { released_by: 'setting', covered_by: null };
    if (a.way?.startsWith('recipe_') && await runOverride(db, a.payload?.runId)) return { released_by: 'override', covered_by: null };
  }
  throw forbidden('This message needs your approval first.');
}

// ---- The exact message ----

const list = (v) => [v].flat().filter(Boolean).flatMap((t) => String(t).split(',')).map((t) => t.trim()).filter(Boolean);
const digits = (v) => String(v || '').replace(/[^\d]/g, '').replace(/^00/, '').replace(/^0/, '44');
/** One shape for every kind of message, so two can be compared. */
export function exactMessage({ channel, to, subject = '', body = '', account = null }) {
  const email = channel === 'email';
  return { channel, to: list(to).map((t) => (email ? t.toLowerCase() : digits(t))).sort(), body: String(body || ''),
    ...(email ? { subject: String(subject || ''), account: account && account !== 'personal' ? String(account).toLowerCase() : null } : {}) };
}
export const messageHash = (m) => hash(exactMessage(m));

/** The message in an approval. */
export function messageIn(a) {
  const p = a.payload || {};
  if (a.kind === 'email') return { channel: 'email', to: p.to, subject: p.subject, body: p.body, account: p.account };
  if (a.kind === 'call') return { channel: 'call', to: p.to, body: p.brief };
  if (p.action === 'send_whatsapp') return { channel: 'whatsapp', to: p.to_phone, body: p.body };
  return { channel: 'text', to: p.to, body: p.body };
}

/** Did a person approve this exact message, for this person, in the step before it? */
async function covers(db, a, { approvalId, runId }) {
  if (!approvalId || !runId || a.payload?.runId !== runId) return false;
  const ask = (await db.query("SELECT * FROM approvals WHERE id = $1 AND kind = 'recipe' AND status IN ('approved', 'done') AND released_by = 'person'", [approvalId])).rows[0];
  if (!ask || (await db.query('SELECT 1 FROM approvals WHERE covered_by = $1', [`${approvalId}:${runId}`])).rows.length) return false;
  if ((ask.payload.skip || []).includes(runId)) return false;
  const shown = ask.payload.action === 'approve_emails'
    ? (ask.payload.messages || []).filter((m) => m.key === runId).map((m) => ({ channel: 'email', ...m }))
    : ask.payload.runId === runId && ask.payload.message ? [ask.payload.message] : [];
  return shown.some((m) => messageHash(m) === messageHash(messageIn(a)));
}

// ---- The moment of sending ----

const CLEARED = new WeakMap();

/** The rows a sender may have now. Anything whose permission has gone waits again. */
export async function releasedOnly(db, rows, { actor = 'app' } = {}) {
  const cfg = await messageApproval(db);
  const out = [];
  for (const a of rows) {
    if (!isMessage(a)) { out.push(a); continue; }
    const same = (await db.query('SELECT approved_hash = message_hash(payload, file_ids) AS same FROM approvals WHERE id = $1', [a.id])).rows[0]?.same;
    if (same && await stillReleased(db, a, cfg)) out.push(a);
    else if (a.status === 'approved') await hold(db, a, { actor });
  }
  return out;
}

/**
 * Permission to send one approved message, once. `sending` is what is about to go when it differs from what is
 * saved: an email with the reply code at the end. Its words, and who it goes to, must still be the ones approved.
 */
export async function clearanceFor(db, approvalId, { sending = null, again = false } = {}) {
  const a = (await db.query('SELECT * FROM approvals WHERE id = $1', [approvalId])).rows[0];
  if (!a || !isMessage(a) || !['approved', ...(again ? ['done'] : [])].includes(a.status)) throw forbidden('This message has not been approved, so it was not sent.');
  if (!(await releasedOnly(db, [a])).length) throw forbidden('This message needs your approval again, so it was not sent.');
  const saved = messageIn(a);
  const going = sending ? { ...saved, body: sending.body } : saved;
  if (sending && !String(sending.body || '').startsWith(String(saved.body || '').trimEnd())) throw forbidden('This is not the message that was approved, so it was not sent.');
  const pass = Object.freeze({ approvalId });
  CLEARED.set(pass, messageHash({ ...going, account: null }));
  return pass;
}

/** Called by every live sender just before it sends. */
export function useClearance(pass, message) {
  const allowed = pass && typeof pass === 'object' ? CLEARED.get(pass) : null;
  if (pass && typeof pass === 'object') CLEARED.delete(pass);
  if (!allowed || allowed !== messageHash({ ...message, account: null })) throw Object.assign(forbidden('Nothing approved this message, so it was not sent.'), { noRetry: true });
}
