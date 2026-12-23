// Letting agents by agency: whoever you deal with there, the figures and questions are the agency's (F-430).
import { groupAgencies } from '../../../src/lib/agencies.js';

/** @returns {Promise<{ lead: (id: string|null) => string|null, of: (id: string) => object|undefined }>} `lead` is the contact that stands for an agent's agency */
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
  return { lead: (id) => byContact.get(id)?.lead.id ?? id ?? null, of: (id) => byContact.get(id) };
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
