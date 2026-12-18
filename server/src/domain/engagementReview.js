import { badRequest, conflict } from './errors.js';
import { addressesIn } from './emails.js';
import { ukDay } from '../../../src/lib/engagement.js';

export async function recipientFor(tx, id, email) {
  const row = (await tx.query('SELECT id,name,email FROM contacts WHERE id=$1 AND deleted_at IS NULL FOR SHARE', [id]))
    .rows[0];
  return row && addressesIn(row.email).includes(email) ? row : null;
}
export function mailText(input) {
  const subject = typeof input?.subject === 'string' ? input.subject.trim() : '';
  const body = typeof input?.body === 'string' ? input.body.trim() : '';
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject) || !body || body.length > 12000)
    throw badRequest('Enter a single-line subject and a message of up to 12,000 characters.');
  return { subject, body };
}

export async function reviewEngagement(tx, approval, input) {
  const p = (await tx.query('SELECT * FROM engagement_plans WHERE id=$1 FOR UPDATE', [approval.record_id])).rows[0];
  if (
    !p ||
    !['active', 'finished'].includes(p.status) ||
    p.end_on < ukDay() ||
    p.last_approval_id !== approval.id ||
    !(await recipientFor(tx, p.contact_id, p.recipient))
  )
    throw conflict('The plan ended or the contact changed. Reject this message and check Engagement.');
  const text = mailText(input);
  return { ...approval, payload: { ...approval.payload, ...text, to: [p.recipient] } };
}
