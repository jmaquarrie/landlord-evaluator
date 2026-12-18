// Approved items the app carries out itself (executor 'app'), rather than n8n or Hermes.
import { publishAgent } from './workshop.js';
import { complete } from './approvals.js';
import { explainApproved } from './freeagentBooks.js';
import { fileDocument } from './email.js';
import { postStatement } from './statements.js';
import { createRecord } from './records.js';

const ownerAs = (actor) => ({ actor, isOwner: true, read: new Set(), write: new Set() });

async function addLines(db, a, { actor }) {
  const made = [];
  for (const l of a.payload?.lines || []) {
    const prop = l.property_id ? (await db.query('SELECT id, entity_id FROM properties WHERE id = $1', [l.property_id])).rows[0] : null;
    if (!prop) return { ok: false, result: { error: 'Each line needs a property', made } };
    const row = await createRecord(db, 'ledger', {
      entity_id: prop.entity_id, property_id: prop.id, date: l.date, amount: l.amount, category: l.category,
      description: l.description || null, source: 'email', external_ref: `email:${a.payload.emailId}:${made.length}`,
    }, { access: ownerAs(actor) });
    made.push(row.id);
  }
  return { ok: true, result: { ledger_lines: made } };
}

const HANDLERS = {
  'other:publish_agent': publishAgent,
  'freeagent:explain': (db, a, ctx) => explainApproved(db, ctx.freeagent, a, { fetchImpl: ctx.fetchImpl }),
  'other:file_document': (db, a) => fileDocument(db, a),
  'ledger:add_lines': (db, a, ctx) => addLines(db, a, ctx),
  'ledger:post_statement': async (db, a, ctx) => ({ ok: true, result: await postStatement(db, a.payload.statementId, { actor: ctx.actor }).then((r) => ({ posted: r?.posted ?? true })) }),
};

export async function runAppExecutor(db, approval, { freeagent = null, fetchImpl = fetch, env=process.env, actor = 'app' } = {}) {
  const handler = HANDLERS[`${approval.kind}:${approval.payload?.action}`];
  if (!handler) return complete(db, approval.id, { ok: false, result: { error: 'The app has no way to carry out this kind of item' } }, { actor: 'app' });
  let out;
  try {
    out = await handler(db, approval, { freeagent, fetchImpl, env, actor });
  } catch (err) {
    out = { ok: false, result: { error: err.message } };
  }
  return complete(db, approval.id, out, { actor: 'app' });
}
