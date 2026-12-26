// Approving an email once. The owner sees the finished messages for everyone a step writes to, and one approval
// covers them all and later runs of the recipe.
//
// - A saved approval is for one step's wording, sender and list. Change any of them and it asks again.
// - Wording that AI, a reply or a call fills in is different every time, so those emails always ask.
// - People found on the web by the recipe have been seen by nobody, so their emails ask in every run.
// - Texts and calls are not covered: each one still asks.
import { createHash } from 'node:crypto';
import { audit } from '../audit.js';
import { badRequest, notFound } from '../errors.js';
import { newId } from '../ids.js';
import { canonicalStepType, resolveTemplates } from './validation.js';

const FILL_INS = /\{\{\s*([^}]+?)\s*\}\}/g;
// What the owner typed or saved. An attached email or call isn't here: somebody else wrote it.
const OWN_WORDS = new Set(['inputs', 'item', 'contact', 'company', 'property', 'deal', 'project', 'owner', 'josh', 'now']);
const MOST_TIMES = 3;
const NOT_A_PERSON = new Set(['engine', 'autopilot', 'automation', 'scheduler', 'app', 'ai', 'n8n', 'hermes']);

const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
const fillIns = (...parts) => parts.flatMap((p) => [...String(p ?? '').matchAll(FILL_INS)].map((m) => m[1]));
const bodyOf = (cfg) => cfg.body || cfg.message || '';
const aliases = (steps) => new Set(steps.filter((s) => s.type === 'for_each').map((s) => s.config?.as).filter(Boolean));

/** Why this email step has to ask every time, or null when one approval can cover it. */
export function asksEachTime(steps, step) {
  const cfg = step.config || {};
  if (cfg.channel && cfg.channel !== 'email') return 'It can choose to text or ring instead.';
  const [, from] = /\{\{\s*steps\.([\w-]+)/.exec(String(cfg.forEach ?? step.forEach ?? '')) || [];
  if (from && !['research.find', 'wait.event'].includes(steps.find((s) => s.id === from)?.type)) return 'The recipe works out who it goes to, so you check them each time.';
  const known = aliases(steps);
  for (const path of fillIns(cfg.to, cfg.subject, bodyOf(cfg), cfg.account)) {
    const [root, id, , field] = path.split(/[.[\]]+/);
    if (root === 'inputs' && id === 'record_last_call') return 'It quotes a call, so it is different each time.';
    if (OWN_WORDS.has(root) || known.has(root)) continue;
    // Something you picked or typed when the recipe asked you.
    if (root === 'steps' && ['choice', 'label', 'text'].includes(field) && steps.find((s) => s.id === id)?.type === 'ask.choice') continue;
    return 'Part of it is written while the recipe runs, so it is different each time.';
  }
  if (bodyOf(cfg).replace(FILL_INS, '').trim().length < 20) return 'Most of the message is filled in when it runs.';
  return null;
}

/** What an approval is for: the step as it is written, and the list or question that decides who gets it. */
export function emailFingerprint(steps, step) {
  const cfg = step.config || {};
  const used = fillIns(cfg.to, cfg.subject, bodyOf(cfg)).map((p) => p.split(/[.[\]]+/));
  const sources = steps.filter((s) => (s.type === 'for_each' && used.some(([root]) => root === 'item' || root === s.config?.as))
    || (s.type === 'ask.choice' && used.some(([root, id]) => root === 'steps' && id === s.id)))
    .map((s) => [s.id, s.config?.items ?? null, s.config?.table ?? null, s.config?.options ?? null]);
  return hash([cfg.to ?? null, cfg.subject ?? null, bodyOf(cfg), cfg.account ?? null, cfg.replyTo ?? null, cfg.forEach ?? step.forEach ?? null, sources]);
}

/** The finished message, exactly as it would go. */
export function finishedEmail(step, ctx) {
  const cfg = resolveTemplates(step.config || {}, ctx);
  return { to: [cfg.to || ctx.item?.email].flat().filter(Boolean).map(String), subject: String(cfg.subject || 'Update'), body: String(bodyOf(cfg)), account: cfg.account ? String(cfg.account) : null };
}
export const messageHash = (m) => hash([[m.to].flat().filter(Boolean).map((t) => String(t).trim().toLowerCase()).sort(), m.subject || 'Update', m.body || '', m.account || null]);

export async function savedApproval(db, { recipeId, steps, step }) {
  if (asksEachTime(steps, step)) return null;
  const { rows } = await db.query('SELECT * FROM recipe_email_approvals WHERE recipe_id = $1 AND step_id = $2 AND revoked_at IS NULL', [recipeId, step.id]);
  return rows[0] && rows[0].fingerprint === emailFingerprint(steps, step) ? rows[0] : null;
}

/** Can a saved approval be used here at all? Not for a list nobody has seen, or a step that keeps coming round. */
export const mayUseSaved = (run, stepRun) => !run.context?.list?.unseen && Number(stepRun.pass || 1) <= MOST_TIMES;

/**
 * Has this exact message, or this step, already been approved? Returns { by, note }, or null when it must be asked.
 * Checked when the email is about to go, so withdrawing an approval stops the ones still to be sent.
 */
export async function approvalFor(db, { run, steps, step, stepRun, message }) {
  const asks = steps.filter((s) => canonicalStepType(s.type) === 'approval.ask' && s.config?.approves === step.id);
  for (const ask of asks) {
    const seen = run.context?.steps?.[ask.id]?.output?.email;
    if (seen?.hash && seen.hash === messageHash(message)) return { by: seen.by, note: `${seen.by || 'You'} approved this message before the step ran.` };
  }
  if (!mayUseSaved(run, stepRun)) return null;
  const saved = await savedApproval(db, { recipeId: run.recipe_id, steps, step });
  return saved ? { by: saved.approved_by, note: `Covered by the approval ${saved.approved_by} gave this step on ${new Date(saved.approved_at).toISOString().slice(0, 10)}.` } : null;
}

/** Called for every approved item. Saves the approval when the owner gave one that covers later runs. */
export async function rememberApproval(db, before, after, actor) {
  const { standing } = before.payload || {};
  if (!standing?.recipeId || after.payload?.remember === false || NOT_A_PERSON.has(String(actor))) return null;
  // Someone who changed the message approved that one message, not the recipe's wording.
  const same = (k) => JSON.stringify(before.payload[k] ?? null) === JSON.stringify(after.payload?.[k] ?? null);
  if (!['to', 'subject', 'body', 'account', 'mailbox', 'messages'].every(same)) return null;
  const { rows } = await db.query(
    `INSERT INTO recipe_email_approvals (id, recipe_id, step_id, fingerprint, approved_by)
     SELECT $1, r.id, $3, $4, $5 FROM recipes r WHERE r.id = $2
     ON CONFLICT (recipe_id, step_id) DO UPDATE SET fingerprint = excluded.fingerprint, approved_by = excluded.approved_by, approved_at = now(), revoked_at = NULL
     RETURNING *`,
    [newId(), standing.recipeId, standing.stepId, standing.fingerprint, String(actor).slice(0, 200)],
  );
  if (rows[0]) await audit(db, { actor, action: 'approve', recordType: 'recipe_email_approvals', recordId: rows[0].id, after: rows[0] });
  return rows[0] || null;
}

/** Every email step in a recipe, with the approval it has and whether it can have one. */
export async function listEmailApprovals(db, recipe) {
  const steps = recipe.steps || [];
  const { rows } = await db.query('SELECT * FROM recipe_email_approvals WHERE recipe_id = $1 AND revoked_at IS NULL', [recipe.id]);
  return steps.filter((s) => canonicalStepType(s.type) === 'email.send').map((s) => {
    const saved = rows.find((r) => r.step_id === s.id && r.fingerprint === emailFingerprint(steps, s));
    const why = asksEachTime(steps, s);
    return { step_id: s.id, name: s.name || 'Email', asks_each_time: why, approved: saved && !why ? { by: saved.approved_by, at: saved.approved_at } : null };
  });
}

export async function withdrawEmailApproval(db, recipeId, stepId, { actor }) {
  if (!stepId) throw badRequest('Choose which email.');
  const { rows } = await db.query('UPDATE recipe_email_approvals SET revoked_at = now() WHERE recipe_id = $1 AND step_id = $2 AND revoked_at IS NULL RETURNING *', [recipeId, stepId]);
  if (!rows.length) throw notFound('That email has no saved approval.');
  await audit(db, { actor, action: 'withdraw', recordType: 'recipe_email_approvals', recordId: rows[0].id, before: rows[0] });
  return rows[0];
}

export const COVERS = 'Approving this covers everyone this step writes to and later runs of the recipe, until its wording changes.';
