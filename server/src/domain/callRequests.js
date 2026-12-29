// A single phone call an assistant asks for. It waits as an approval that shows who, which number and
// what will be said. Only a person's approval rings anyone, and the app places the call itself:
// nothing has to be picked up later by a recipe, Hermes or n8n.
import { badRequest, conflict, notFound } from './errors.js';
import { callbackFromCall, normalizePhone, placeOneShotCall } from './recipes/calls.js';
import { createProviders } from './recipes/providers.js';
import { checkSafetyGate } from './recipes/safety.js';

export const isCallRequest = (a) => a?.kind === 'call' && ['place_call', 'direct_call'].includes(a.payload?.action);

const text = (v) => String(v ?? '').trim();
function checkBrief(brief) {
  if (!text(brief)) throw badRequest('Say what the call is for in brief.');
  if (text(brief).length > 6000) throw badRequest('Keep the brief under 6,000 characters.');
  const gap = /\{\{[^}]*\}\}/.exec(brief);
  if (gap) throw badRequest(`Fill in ${gap[0]} first, or leave it out.`);
  return text(brief);
}

/** Hours don't matter when asking, only when approving. Everything else is refused straight away. */
async function gate(db, { contact, phone, brief, propertyId = null }, { now, mock, hours }) {
  const g = await checkSafetyGate(db, {
    run: { id: null, dry_run: mock, property_id: propertyId, inputs: { to: phone, contactId: contact?.id || null }, limits: {} },
    step: { config: { brief } }, action: 'call.place', recipient: phone, contact, now, dryRun: mock,
    ...(hours ? {} : { enforceCallHours: false }),
  });
  if (!g.allowed) throw badRequest(g.reason, { code: g.code, deferUntil: g.deferUntil || null });
}

/** The approval to save. The number always comes from the saved contact, never from the assistant. */
export async function prepareCall(db, body, { now = new Date() } = {}) {
  const p = body.payload || {};
  const id = text(p.contactId || p.contact_id || (body.record_type === 'contact' ? body.record_id : ''));
  if (!id) throw badRequest('A call needs the contact_id of a saved contact, and a brief of what to say.');
  const contact = (await db.query('SELECT * FROM contacts WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!contact) throw notFound('That contact was not found.');
  const phone = normalizePhone(contact.phone);
  if (!phone) throw badRequest(`${contact.name} has no phone number saved.`);
  const brief = checkBrief(p.brief ?? body.summary);
  const propertyId = text(p.propertyId || p.property_id) || null;
  if (propertyId && !(await db.query('SELECT 1 FROM properties WHERE id = $1', [propertyId])).rows.length) throw notFound('That property was not found.');
  await gate(db, { contact, phone, brief, propertyId }, { now, mock: true, hours: false });
  return {
    kind: 'call', executor: 'app', title: `Call ${contact.name} on ${phone}`, summary: brief, record_type: 'contact', record_id: contact.id,
    payload: { action: 'place_call', contactId: contact.id, name: contact.name, to: phone, brief, propertyId },
    expiresInDays: body.expiresInDays, expiresInHours: body.expiresInHours, expiresAt: body.expiresAt,
  };
}

/** The owner may reword the brief when approving. Who is rung can't change. */
export const editedCall = (before, next) => ({ ...before, brief: checkBrief(next?.brief ?? before.brief) });

/** Checked before the approval is used up, so a call that can't be made yet stays waiting. */
export async function checkCall(db, id, { decision, payload } = {}, { env = process.env, now = new Date() } = {}) {
  if (decision !== 'approve') return;
  const a = (await db.query('SELECT * FROM approvals WHERE id = $1', [id])).rows[0];
  if (a?.status !== 'pending' || !isCallRequest(a)) return;
  const p = editedCall(a.payload, payload);
  const contact = p.contactId ? (await db.query('SELECT * FROM contacts WHERE id = $1 AND deleted_at IS NULL', [p.contactId])).rows[0] : null;
  if (!contact && p.contactId) throw conflict('That contact has been removed. Reject this call.');
  if (a.payload.action === 'place_call' && normalizePhone(contact.phone) !== p.to) throw conflict(`${contact.name}'s number has changed since this was asked for. Reject it and ask again.`);
  const { calls } = await createProviders({ db, env });
  await gate(db, { contact, phone: p.to, brief: p.brief, propertyId: p.propertyId }, { now, mock: calls.name === 'mock', hours: true });
}

/** Runs once, straight after approval. */
export async function placeApprovedCall(db, a, { env, fetchImpl, actor, askAi = null }) {
  const providers = await createProviders({ db, env, fetchImpl, askAi });
  try {
    const { contactId, propertyId, brief, request = {}, callbackOf } = a.payload;
    if (a.payload.action === 'direct_call' && a.way !== 'direct_call') throw badRequest('This call was not asked for in NectarOS.');
    if (callbackOf) {
      const res = await callbackFromCall(db, callbackOf, { providers, actor, brief, approvalId: a.id });
      return { ok: true, result: { providerCallId: res.providerCallId || null, simulated: providers.calls.name === 'mock' } };
    }
    const { call } = await placeOneShotCall(db, { ...request, contactId, propertyId, ...(contactId ? {} : { phone: a.payload.to }), goal: brief, script: null }, { providers, actor, approvalId: a.id });
    return { ok: true, result: { callId: call?.id || null, simulated: providers.calls.name === 'mock' } };
  } catch (err) {
    return { ok: false, result: { error: `The call wasn't confirmed: ${err.message} Look in Calls before asking again.` } };
  }
}

/** One call waits for each person: asking again replaces the earlier one. */
export async function replaceWaiting(db, contactId, { actor }) {
  const { rows } = await db.query("SELECT id FROM approvals WHERE status = 'pending' AND kind = 'call' AND payload->>'action' = 'place_call' AND payload->>'contactId' = $1", [contactId]);
  for (const r of rows) await db.query("UPDATE approvals SET status = 'withdrawn', decision_note = 'Replaced by a newer request', decided_by = $2, decided_at = now(), updated_at = now() WHERE id = $1 AND status = 'pending'", [r.id, actor]);
}
