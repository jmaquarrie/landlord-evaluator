// The email a record was made from (F-360), kept both ways: the record shows the email and the email
// shows what was made from it. Links are written where the record is created, never guessed later.
import { FULL_ACCESS } from './access.js';
import { describeRecord } from './agentRecords.js';
import { badRequest } from './errors.js';
import { getRecord } from './records.js';

/** Types that can say where they came from: what a page or a chat can create. */
export const FROM_EMAIL = ['deals', 'viewings', 'tasks', 'projects', 'contacts', 'companies', 'properties', 'compliance', 'insurance', 'loans', 'tenancies', 'valuations'];

/** @param {{ type: string, id: string, emailId: string }} link */
export async function linkEmail(db, { type, id, emailId }) {
  if (!FROM_EMAIL.includes(type) || !id || !emailId) return false;
  const email = (await db.query('SELECT id, property_id, deal_id, candidate_id FROM emails WHERE id = $1', [String(emailId)])).rows[0];
  if (!email) throw badRequest('That email is no longer here.');
  await db.query('INSERT INTO record_emails (record_type, record_id, email_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [type, id, email.id]);
  // An email with nowhere to live belongs with the deal made from it, so its replies show there too.
  if (type === 'deals' && !email.property_id && !email.deal_id) {
    await db.query('UPDATE emails SET deal_id = $2, candidate_id = NULL, updated_at = now() WHERE id = $1', [email.id, id]);
  }
  return true;
}

/** The emails a record was made from. Projects and tasks made before this kept the email in their own details. */
export async function emailsOfRecord(db, type, id) {
  if (!FROM_EMAIL.includes(type)) return [];
  const old = type === 'projects' || type === 'tasks' ? `UNION SELECT data->>'emailId' FROM ${type} WHERE id = $2` : '';
  const { rows } = await db.query(
    `SELECT id, subject, from_name, from_address, received_at FROM emails
      WHERE id IN (SELECT email_id FROM record_emails WHERE record_type = $1 AND record_id = $2 ${old}) ORDER BY received_at DESC`, [type, String(id)]);
  return rows;
}

/** What was made from an email: { type, label, name, path }. Records deleted since are left out. */
export async function recordsFromEmail(db, emailId) {
  const { rows } = await db.query('SELECT record_type, record_id FROM record_emails WHERE email_id = $1 ORDER BY created_at', [emailId]);
  const out = [];
  for (const r of rows) {
    const row = await getRecord(db, r.record_type, r.record_id, { access: FULL_ACCESS }).catch((e) => { if (e.status === 404 || e.statusCode === 404) return null; throw e; });
    if (!row || row.deleted_at || row.archived_at) continue;
    out.push({ type: r.record_type, id: r.record_id, ...describeRecord(r.record_type, row) });
  }
  return out;
}
