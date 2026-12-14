// Company filing dates from Companies House (free API key: developer.company-information.service.gov.uk).
// Set COMPANIES_HOUSE_API_KEY on the server. Without it, type the dates on the entity instead.
import { badRequest, HttpError } from './errors.js';
import { audit } from './audit.js';

const BASE = 'https://api.company-information.service.gov.uk';

/** Pull next accounts and confirmation statement due dates for one company number. */
export async function fetchCompany(number, { key, fetchImpl = fetch }) {
  if (!key) throw badRequest('Companies House is not set up on the server (COMPANIES_HOUSE_API_KEY)');
  const clean = String(number || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9]{8}$/.test(clean)) throw badRequest('Company number should be 8 characters, e.g. 01234567 or SC123456');
  const res = await fetchImpl(`${BASE}/company/${clean}`, {
    headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
  });
  if (res.status === 404) throw badRequest(`Companies House has no company ${clean}`);
  if (!res.ok) throw new HttpError(502, `Companies House replied ${res.status}`);
  const c = await res.json();
  return {
    company_number: clean,
    company_name: c.company_name || null,
    company_status: c.company_status || null,
    accounts_due: c.accounts?.next_due || c.accounts?.next_accounts?.due_on || null,
    confirmation_due: c.confirmation_statement?.next_due || null,
  };
}

/** Refresh one entity's dates and save them. */
export async function refreshEntity(db, entity, { key, fetchImpl, actor }) {
  if (!entity.company_number) throw badRequest('Add the company number to this entity first');
  const found = await fetchCompany(entity.company_number, { key, fetchImpl });
  const { rows } = await db.query(
    `UPDATE entities SET accounts_due = $2, confirmation_due = $3, company_status = $4, admin_checked_at = now(), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [entity.id, found.accounts_due, found.confirmation_due, found.company_status],
  );
  await audit(db, { actor, action: 'companies-house', recordType: 'entity', recordId: entity.id, before: entity, after: rows[0] });
  return { entity: rows[0], companiesHouse: found };
}
