// Contact (and company) capture from an open email, sent by the Chrome extension in Gmail.
//   lookupCapture(db, {email})      what NectarOS already has for this address, and whether the
//                                   domain is a personal one (gmail.com...) with no company behind it
//   captureContact(db, body)        adds or completes the contact and, for a business domain, the
//                                   company; links the two. Existing values are never overwritten:
//                                   only blank fields are filled, and the response says which.
import { badRequest } from './errors.js';
import { newId } from './ids.js';
import { setting } from './settings.js';
import { audit } from './audit.js';
import { addressesIn } from './emails.js';

const clip = (v, n) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, n) : null;
};
const domainOf = (address) => String(address || '').toLowerCase().split('@')[1] || '';

/** Personal email domains (Settings > Rules > Contacts from email). */
export async function freeEmailDomains(db) {
  const s = (await setting(db, 'contact_capture')) || {};
  return [...new Set((s.freeEmailDomains || []).map((d) => String(d).toLowerCase().trim().replace(/^@/, '')).filter(Boolean))];
}

export function isFreeDomain(domain, list) {
  const d = String(domain || '').toLowerCase();
  return !d || list.some((f) => d === f || d.endsWith(`.${f}`));
}

/** "https://www.acme-lettings.co.uk/about" -> "acme-lettings.co.uk" */
export function siteDomain(url) {
  const s = String(url || '').trim().toLowerCase();
  if (!s) return '';
  try {
    return new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function findContact(db, email) {
  const rows = (await db.query('SELECT * FROM contacts WHERE deleted_at IS NULL AND email ILIKE $1', [`%${email}%`])).rows;
  return rows.find((c) => addressesIn(c.email).includes(email)) || null;
}

/** A company by its website's domain, an address on its domain, or its exact name. */
async function findCompany(db, { domain, name }) {
  if (domain) {
    const rows = (await db.query(
      'SELECT * FROM companies WHERE deleted_at IS NULL AND (website ILIKE $1 OR email ILIKE $2) ORDER BY created_at',
      [`%${domain}%`, `%@${domain}%`],
    )).rows;
    const hit = rows.find((c) => siteDomain(c.website) === domain || addressesIn(c.email).some((a) => domainOf(a) === domain));
    if (hit) return hit;
  }
  if (name) {
    const hit = (await db.query('SELECT * FROM companies WHERE deleted_at IS NULL AND lower(name) = lower($1) ORDER BY created_at LIMIT 1', [name])).rows[0];
    if (hit) return hit;
  }
  return null;
}

const brief = (c) => (c ? { id: c.id, name: c.name, email: c.email || null, phone: c.phone || null, company: c.company || null, company_id: c.company_id || null, website: c.website || null, address: c.address || null } : null);

export async function lookupCapture(db, { email }) {
  const address = addressesIn(email)[0];
  if (!address) throw badRequest('email must hold a valid email address');
  const domain = domainOf(address);
  const free = await freeEmailDomains(db);
  const freeDomain = isFreeDomain(domain, free);
  const contact = await findContact(db, address);
  let company = contact?.company_id ? (await db.query('SELECT * FROM companies WHERE id = $1 AND deleted_at IS NULL', [contact.company_id])).rows[0] : null;
  if (!company && !freeDomain) company = await findCompany(db, { domain });
  return { email: address, domain, freeDomain, contact: brief(contact), company: brief(company) };
}

export async function captureContact(db, body, { actor = 'extension', tags = ['from email', 'gmail'], via = 'gmail-capture' } = {}) {
  const c = body?.contact || {};
  const email = addressesIn(c.email)[0];
  if (!email) throw badRequest('contact.email must hold a valid email address');
  const domain = domainOf(email);
  const free = await freeEmailDomains(db);
  const freeDomain = isFreeDomain(domain, free);

  // Company: only for a business domain, unless the owner typed one in for a personal address.
  let company = null;
  let companyAdded = false;
  const companyUpdated = [];
  const co = body?.company;
  const coName = clip(co?.name, 160);
  if (co && (coName || !freeDomain)) {
    const website = clip(co.website, 300) || (freeDomain ? null : `https://${domain}`);
    const webDomain = siteDomain(website);
    const matchDomain = webDomain && !isFreeDomain(webDomain, free) ? webDomain : (freeDomain ? '' : domain);
    company = await findCompany(db, { domain: matchDomain, name: coName });
    const fields = { website, phone: clip(co.phone, 60), address: clip(co.address, 400), email: clip(co.email, 200) };
    if (!company) {
      if (!coName) throw badRequest('company.name is needed to add a company');
      const id = newId();
      company = (await db.query(
        `INSERT INTO companies (id, name, kind, website, email, phone, address, tags, owner_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,owner_user_for($9)) RETURNING *`,
        [id, coName, clip(co.kind, 80), fields.website, fields.email, fields.phone, fields.address, ['from email'], actor],
      )).rows[0];
      companyAdded = true;
      await audit(db, { actor, action: 'create', recordType: 'companies', recordId: id, after: { name: coName, website: fields.website, via } });
    } else {
      const set = Object.entries(fields).filter(([k, v]) => v && !company[k]);
      if (set.length) {
        const before = Object.fromEntries(set.map(([k]) => [k, company[k]]));
        company = (await db.query(
          `UPDATE companies SET ${set.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
          [company.id, ...set.map(([, v]) => v)],
        )).rows[0];
        companyUpdated.push(...set.map(([k]) => k));
        await audit(db, { actor, action: 'update', recordType: 'companies', recordId: company.id, before, after: Object.fromEntries(set) });
      }
    }
  }

  // Contact: add, or fill in what's blank.
  const name = clip(c.name, 200) || email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (x) => x.toUpperCase());
  const role = clip(c.jobTitle ?? c.job_title, 120);
  const extraLines = [role ? `Role: ${role}` : null, clip(c.otherPhone, 60) ? `Other phone: ${clip(c.otherPhone, 60)}` : null,
    clip(c.linkedin, 300) ? `LinkedIn: ${clip(c.linkedin, 300)}` : null].filter(Boolean);
  const userNotes = String(c.notes || '').trim().slice(0, 4000);
  let contact = await findContact(db, email);
  let contactAdded = false;
  const contactUpdated = [];
  if (!contact) {
    const id = newId();
    const notes = [userNotes, ...extraLines].filter(Boolean).join('\n') || null;
    contact = (await db.query(
      `INSERT INTO contacts (id, kind, name, company, company_id, email, phone, notes, tags, owner_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,owner_user_for($10)) RETURNING *`,
      [id, clip(c.kind, 80) || 'Other', name, company?.name || null, company?.id || null, email, clip(c.phone, 60), notes, tags, actor],
    )).rows[0];
    contactAdded = true;
    await audit(db, { actor, action: 'create', recordType: 'contacts', recordId: id, after: { email, company_id: company?.id || null, via } });
  } else {
    const fields = { phone: clip(c.phone, 60), company: company?.name || null, company_id: company?.id || null };
    if (!contact.name || contact.name === contact.email) fields.name = name;
    const set = Object.entries(fields).filter(([k, v]) => v && !contact[k]);
    const have = String(contact.notes || '');
    const newLines = [userNotes, ...extraLines].filter((l) => l && !have.includes(l));
    if (newLines.length) set.push(['notes', [have, ...newLines].filter(Boolean).join('\n')]);
    if (set.length) {
      const before = Object.fromEntries(set.map(([k]) => [k, contact[k]]));
      contact = (await db.query(
        `UPDATE contacts SET ${set.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
        [contact.id, ...set.map(([, v]) => v)],
      )).rows[0];
      contactUpdated.push(...set.map(([k]) => k));
      await audit(db, { actor, action: 'update', recordType: 'contacts', recordId: contact.id, before, after: Object.fromEntries(set) });
    }
  }

  return {
    contact_id: contact.id, contact_added: contactAdded, contact_updated: contactUpdated,
    company_id: company?.id || null, company_added: companyAdded, company_updated: companyUpdated,
    company_name: company?.name || null, free_domain: freeDomain,
  };
}
