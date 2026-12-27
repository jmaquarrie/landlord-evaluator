// Letting agents by agency: whoever you deal with there, the figures and questions are the agency's (F-430).
import { groupAgencies, officeOf } from '../../../src/lib/agencies.js';
import { forbidden } from './access.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { newId } from './ids.js';

/**
 * @returns {Promise<{ lead: (id: string|null) => string|null, of: (id: string) => object|undefined, members: (id: string) => string[] }>}
 * `lead` is the contact that stands for an agent's agency, `members` everyone saved there, the agent included
 */
export async function agencies(db) {
  const contacts = (await db.query(
    `SELECT id, name, email, company, company_id, created_at FROM contacts c
      WHERE (c.kind = 'Letting agent' AND c.deleted_at IS NULL)
         OR id IN (SELECT letting_agent_id FROM properties WHERE letting_agent_id IS NOT NULL
             UNION SELECT agent_contact_id FROM tenancies WHERE agent_contact_id IS NOT NULL
             UNION SELECT agent_contact_id FROM statements WHERE agent_contact_id IS NOT NULL
             UNION SELECT agent_contact_id FROM agent_findings)
      ORDER BY created_at, id`)).rows;
  const companies = (await db.query('SELECT id, name, email, website FROM companies WHERE deleted_at IS NULL ORDER BY created_at, id')).rows;
  const byContact = new Map(groupAgencies(contacts, companies).flatMap((g) => g.members.map((c) => [c.id, g])));
  return { lead: (id) => byContact.get(id)?.lead.id ?? id ?? null, of: (id) => byContact.get(id), members: (id) => byContact.get(id)?.members.map((c) => c.id) || (id ? [id] : []) };
}

/** The fee agreed with each agency, by its lead contact. The lead's own figure comes first. */
export function agencyTerms(rows, { lead, of }) {
  const own = new Map(rows.map((r) => [r.contact_id, r.fee_percent]));
  const out = new Map();
  for (const r of rows) {
    const id = lead(r.contact_id);
    if (out.has(id)) continue;
    out.set(id, (of(id)?.members.map((c) => c.id) || [id]).map((x) => own.get(x)).find((v) => v !== null && v !== undefined) ?? null);
  }
  return out;
}

/**
 * The contact to save when a letting agent is chosen by company. A company with nobody saved at it yet
 * gets one contact for its office, so the figures, emails and calls that hang off a contact still work (F-600).
 * @param {string|null|undefined} value a contact's id, or `company:` and a company's id
 */
export async function agentContact(db, value, access) {
  const companyId = officeOf(value);
  if (!companyId) return value;
  const run = async (tx) => {
    const company = (await tx.query('SELECT * FROM companies WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [companyId])).rows[0];
    if (!company) throw badRequest('That company is no longer there. Choose the letting agent again.');
    const there = (await tx.query(
      `SELECT id FROM contacts WHERE company_id = $1 AND kind = 'Letting agent' AND deleted_at IS NULL
        ORDER BY (coalesce(email, '') = ''), created_at, id LIMIT 1`, [companyId])).rows[0];
    if (there) return there.id;
    if (access.areas && !access.areas.has('contacts')) throw forbidden('You need access to Contacts to add this letting agent.');
    const { rows } = await tx.query(
      `INSERT INTO contacts (id, kind, name, company, company_id, email, phone) VALUES ($1, 'Letting agent', $2, $2, $3, $4, $5) RETURNING *`,
      [newId(), company.name, company.id, company.email, company.phone]);
    await audit(tx, { actor: access.actor, action: 'create', recordType: 'contacts', recordId: rows[0].id, after: rows[0] });
    return rows[0].id;
  };
  return db.transaction ? db.transaction(run) : run(db); // already inside one otherwise
}
