// Company filing dates from Companies House (free API key: developer.company-information.service.gov.uk).
// The key is pasted in Settings › Connections, or set as COMPANIES_HOUSE_API_KEY on the server.
// Without one, type the dates on the entity instead.
import { badRequest, HttpError } from './errors.js';
import { audit } from './audit.js';
import { saveKey, savedKey } from './savedKeys.js';

const REFUSED = 'Companies House refused the key. Check it in Settings › Connections.';
const BASE = 'https://api.company-information.service.gov.uk';

const SECRET = { name: 'companies-house:key', history: 'companies_house_key', what: 'a Companies House key' };
const SAMPLE_NUMBER = '00000006'; // the oldest company on the register, only used to try a key

const ask = (path, key, fetchImpl) => fetchImpl(`${BASE}${path}`, {
  headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
  signal: AbortSignal.timeout(15000),
});

export const companiesHouseKey = (db, serverKey) => savedKey(db, SECRET.name, serverKey);

/** { configured, source } and never the key itself. source: settings | server | unreadable | null */
export async function companiesHouseStatus(db, serverKey) {
  const { key, source } = await companiesHouseKey(db, serverKey);
  return { configured: Boolean(key), source };
}

export async function saveCompaniesHouseKey(db, value, { actor, serverKey }) {
  await saveKey(db, SECRET, value, { actor });
  return companiesHouseStatus(db, serverKey);
}

/** Try the key in use: { ok, message }. */
export async function checkCompaniesHouse(db, { serverKey, fetchImpl = fetch }) {
  const { key } = await companiesHouseKey(db, serverKey);
  if (!key) return { ok: false, message: 'Add a key first.' };
  try {
    const res = await ask(`/company/${SAMPLE_NUMBER}`, key, fetchImpl);
    if (res.status === 401 || res.status === 403) return { ok: false, message: REFUSED };
    if (res.ok || res.status === 404) return { ok: true, message: 'Companies House accepted the key.' };
    return { ok: false, message: `Companies House replied ${res.status}. Try again later.` };
  } catch {
    return { ok: false, message: 'Companies House could not be reached from this server.' };
  }
}

/** Pull next accounts and confirmation statement due dates for one company number. */
export async function fetchCompany(number, { key, fetchImpl = fetch }) {
  if (!key) throw badRequest('Add your Companies House key in Settings › Connections first');
  const clean = String(number || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9]{8}$/.test(clean)) throw badRequest('Company number should be 8 characters, e.g. 01234567 or SC123456');
  const res = await ask(`/company/${clean}`, key, fetchImpl);
  if (res.status === 401 || res.status === 403) throw new HttpError(502, REFUSED);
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
