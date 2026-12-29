// A message a person has approved, ready to send: what every live sender asks for (domain/sendGate.js).
import { complete, createApproval, decide } from '../src/domain/approvals.js';
import { clearanceFor } from '../src/domain/sendGate.js';

export async function approvedToSend(db, { channel, to, subject = '', body = '' }) {
  const payload = { email: { action: 'send_email', to: [to].flat(), subject, body }, call: { action: 'direct_call', to, brief: body }, text: { action: 'recipe_text', to, body } }[channel];
  const a = await createApproval(db, { kind: { email: 'email', call: 'call', text: 'message' }[channel], title: 'Sample', executor: 'nectaros', payload },
    { actor: 'owner', way: { email: 'direct_email', call: 'direct_call', text: 'recipe_text' }[channel], place: 'app' });
  if (a.status === 'pending') await decide(db, a.id, { decision: 'approve' }, { actor: 'owner', place: 'app' });
  const clearance = await clearanceFor(db, a.id);
  await complete(db, a.id, {}, { actor: 'app' });
  return clearance;
}
