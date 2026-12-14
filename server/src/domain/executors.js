// Approved items the app carries out itself (executor 'app'), rather than n8n or Hermes.
import { complete } from './approvals.js';
import { explainApproved } from './freeagentBooks.js';

const HANDLERS = {
  'freeagent:explain': (db, a, ctx) => explainApproved(db, ctx.freeagent, a, { fetchImpl: ctx.fetchImpl }),
};

export async function runAppExecutor(db, approval, { freeagent = null, fetchImpl = fetch, actor = 'app' } = {}) {
  const handler = HANDLERS[`${approval.kind}:${approval.payload?.action}`];
  if (!handler) return complete(db, approval.id, { ok: false, result: { error: 'The app has no way to carry out this kind of item' } }, { actor: 'app' });
  let out;
  try {
    out = await handler(db, approval, { freeagent, fetchImpl, actor });
  } catch (err) {
    out = { ok: false, result: { error: err.message } };
  }
  return complete(db, approval.id, out, { actor: 'app' });
}
