// How a recipe gets permission for one email, text or call, just before it goes (domain/sendGate.js).
//
// In order: the owner already approved this exact message in the step before it; the switch for it is off; or the
// recipe has "Send without asking me" on. Otherwise the step stops here and waits for the owner. Tests and
// simulated calls and texts reach nobody, so they aren't asked about.
import { retryText } from '../../../../src/lib/callRetries.js';
import { complete, createApproval, decide } from '../approvals.js';
import { clearanceFor, messageHash, messageIn, runOverride } from '../sendGate.js';
import { canonicalStepType, getStepTransitions, resolveTemplates } from './validation.js';

const typeOf = (s) => canonicalStepType(s?.type);
const DIRECT = ['sms.send', 'call.place'];

/** The message step an approval step is for: the one it names, or the text or call straight after it. */
export function coveredStep(steps, ask) {
  if (ask.config?.approves) return steps.find((s) => s.id === ask.config.approves) || null;
  const next = getStepTransitions(ask, steps.indexOf(ask), steps).filter((t) => !/onFailure|onExpired|onTimeout/.test(t.via)).map((t) => steps.find((s) => s.id === t.target));
  return next.length === 1 && DIRECT.includes(typeOf(next[0])) ? next[0] : null;
}

/** A text or call exactly as it would go, or null when that isn't known yet. */
export function finishedDirect(step, ctx) {
  if (!DIRECT.includes(typeOf(step)) || (step.config?.channel && step.config.channel !== 'sms')) return null;
  const cfg = resolveTemplates(step.config || {}, ctx);
  const call = typeOf(step) === 'call.place';
  const to = cfg.to || cfg.phone || ctx.item?.phone || (call ? ctx.inputs?.phone : null);
  const body = String((call ? cfg.brief || cfg.goal || cfg.purpose : cfg.body || cfg.message) || '');
  if (!to || !body || /\{\{/.test(`${to}${body}`)) return null;
  return { channel: call ? 'call' : 'text', to: String(to), body };
}

/** Approvals the owner gave in this run for this step. Whether one fits this exact message is checked in sendGate.js. */
async function earlierAnswers(db, run, steps, step) {
  const asks = steps.filter((s) => typeOf(s) === 'approval.ask' && coveredStep(steps, s)?.id === step.id).map((s) => s.id);
  if (!asks.length) return [];
  const { rows } = await db.query(
    `SELECT coalesce(output->'email'->>'approvalId', waiting_for->>'approvalId') AS id FROM recipe_step_runs
      WHERE run_id = $1 AND step_id = ANY($2) AND status = 'succeeded' ORDER BY finished_at DESC LIMIT 5`, [run.id, asks]);
  return rows.map((r) => r.id).filter(Boolean);
}

const refusedOnly = (err) => { if (err?.status !== 403) throw err; };

/** Lets a waiting message go if something other than the owner's answer to it already allows that. */
export async function letGo(db, approval, { run, steps, step, fresh, providers }) {
  if (approval.status !== 'pending') return approval;
  const with_ = { actor: 'engine', env: { ...process.env, MAIL_WEBHOOK_URL: providers.email?.webhookUrl || process.env.MAIL_WEBHOOK_URL }, fetchImpl: providers.email?.fetchImpl || fetch };
  if (fresh) {
    for (const id of await earlierAnswers(db, run, steps, step)) {
      try { return await decide(db, approval.id, { decision: 'approve', note: 'Approved in the step before it.' }, { ...with_, cover: { approvalId: id, runId: run.id } }); } catch (err) { refusedOnly(err); }
    }
  }
  // Switching asking off doesn't release what is already waiting. Accepting it for this recipe does.
  if (!fresh && !(await runOverride(db, run.id))) return approval;
  try { return await decide(db, approval.id, { decision: 'approve' }, with_); } catch (err) { refusedOnly(err); return approval; }
}

/** What the wait is called on the run page. */
const WAITING = { text: 'Waiting for you to approve this text.', call: 'Waiting for you to approve this call.' };

/**
 * Permission for a text or a call. Returns { clearance, done, failed } to go ahead, or { wait } with the step's outcome.
 */
export async function permitDirect(db, { run, steps, step, sr, message, name, provider, providers, tell, now }) {
  if (run.dry_run || provider.name === 'mock') return { clearance: null, done: async () => {}, failed: async () => {} };
  const key = String(sr.idempotency_key || sr.id);
  // A call nobody answered is tried again under the same approval. Pressing Try again on a failed step asks afresh.
  const first = key.replace(/(:try-\d+)+$/, '');
  if ((await db.query("SELECT 1 FROM recipe_idempotency WHERE key = $1 AND NOT response ? 'dispatchPending'", [key])).rows.length) return { clearance: null, done: async () => {}, failed: async () => {} };
  const { channel, to, body } = message;
  let a = (await db.query('SELECT * FROM approvals WHERE dedupe_key = $1 ORDER BY created_at DESC, id LIMIT 1', [`recipe-send:${first}`])).rows[0];
  let fresh = false;
  if (a && ['pending', 'approved'].includes(a.status) && messageHash(messageIn(a)) !== messageHash(message)) {
    // The words changed while it waited, so the answer has to be about the new ones.
    await db.query("UPDATE approvals SET status = 'withdrawn', decision_note = 'The message changed', updated_at = now() WHERE id = $1 AND status IN ('pending', 'approved')", [a.id]);
    a = null;
  }
  if (!a) {
    fresh = true;
    const who = name ? `${name} on ${to}` : to;
    a = await createApproval(db, {
      kind: channel === 'call' ? 'call' : 'message', executor: 'nectaros', title: `${channel === 'call' ? 'Call' : 'Text'} ${who}`,
      summary: [body, channel === 'call' && retryText(step.config || {})].filter(Boolean).join('\n\n'),
      payload: { action: channel === 'call' ? 'recipe_call' : 'recipe_text', to: String(to || ''), ...(name ? { name } : {}), ...(channel === 'call' ? { brief: body } : { body }), runId: run.id, stepRunId: sr.id, stepId: step.id },
      record_type: 'recipe_run', record_id: run.id, dedupe_key: `recipe-send:${first}`,
    }, { actor: 'engine', way: channel === 'call' ? 'recipe_call' : 'recipe_text' });
  }
  a = await letGo(db, a, { run, steps, step, fresh, providers });
  if (a.status === 'pending') {
    if (fresh) await tell(a);
    return { wait: { status: 'deferred', wakeAt: new Date(now.getTime() + 60000).toISOString(), error: WAITING[channel], reason: 'delivery' } };
  }
  const again = a.status === 'done' && key !== first;
  if (a.status !== 'approved' && !again) {
    const why = { rejected: 'You said no to this message, so it was not sent.', expired: 'Nobody approved this message in time, so it was not sent.' }[a.status] || 'This message was not sent.';
    throw Object.assign(new Error(why), { noRetry: true });
  }
  const finish = (ok, result) => (a.status === 'approved' ? complete(db, a.id, { ok, result }, { actor: 'engine' }) : null);
  return {
    clearance: await clearanceFor(db, a.id, { again }),
    done: (result) => finish(true, result),
    failed: (err) => (err?.noRetry ? finish(false, { error: String(err.message || 'Not sent').slice(0, 300) }) : null),
  };
}

/** Runs the send, and writes down how it went. */
export async function sendWith(permit, send) {
  let out;
  try { out = await send(permit.clearance); } catch (err) { await permit.failed(err); throw err; }
  await permit.done({ provider: out?.provider, id: out?.messageId || out?.providerCallId || null });
  return out;
}
