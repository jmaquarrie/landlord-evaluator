// Which letting agent contacts belong to the same agency (F-430). People at one agency are joined by
// their company record, the company name typed on them, or the domain of their email address.
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk',
  'live.com', 'live.co.uk', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'btinternet.com', 'aol.com',
]);

/** The domain of an email address or website, or '' for a personal mailbox. */
export function domainOf(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s) return '';
  let host;
  if (s.includes('@')) host = s.split(/[,;\s]+/)[0].split('@')[1] || '';
  else {
    try { host = new URL(s.startsWith('http') ? s : `https://${s}`).hostname; } catch { return ''; }
  }
  host = host.replace(/^www\./, '');
  return FREE_MAIL.has(host) ? '' : host;
}

const OFFICE = 'company:';
/** The company's id in a letting agent choice that names a company with nobody saved at it yet, else null. */
export const officeOf = (value) => (String(value || '').startsWith(OFFICE) ? String(value).slice(OFFICE.length) : null);

/** A company marked as a letting agent. */
export const isLettingCompany = (co) => /letting/i.test(co.kind || '') || (co.tags || []).some((t) => /letting/i.test(t));

const tidy = (s) => String(s || '').trim().toLowerCase();

/**
 * One entry for each agency. `lead` is the contact that stands for it: the first added who has an email address.
 * @param {Array<{id: string, name: string, email?: string, company?: string, company_id?: string, created_at?: any}>} contacts letting agents only
 * @param {Array<{id: string, name: string, email?: string, website?: string}>} companies
 */
export function groupAgencies(contacts, companies = []) {
  const parent = new Map();
  const root = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  const join = (a, b) => {
    for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k);
    if (root(a) !== root(b)) parent.set(root(b), root(a));
  };
  const known = new Map(companies.map((c) => [c.id, c]));
  for (const co of companies) {
    for (const k of [tidy(co.name) && `name:${tidy(co.name)}`, ...[co.website, co.email].map((x) => domainOf(x) && `domain:${domainOf(x)}`)]) if (k) join(`company:${co.id}`, k);
  }
  for (const c of contacts) {
    const own = `contact:${c.id}`;
    join(own, own);
    // A company record on the contact wins over a name typed there before.
    if (known.has(c.company_id)) join(`company:${c.company_id}`, own);
    else if (tidy(c.company)) join(`name:${tidy(c.company)}`, own);
    if (domainOf(c.email)) join(`domain:${domainOf(c.email)}`, own);
  }
  const groups = new Map();
  for (const c of contacts) {
    const k = root(`contact:${c.id}`);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const added = (c) => (c.created_at ? +new Date(c.created_at) : 0);
  return [...groups].map(([k, members]) => {
    const sorted = [...members].sort((a, b) => Boolean(b.email) - Boolean(a.email) || added(a) - added(b) || (a.id < b.id ? -1 : 1));
    const company = known.get(members.find((c) => known.has(c.company_id))?.company_id) || companies.find((co) => root(`company:${co.id}`) === k) || null;
    const domain = members.map((c) => domainOf(c.email)).find(Boolean) || '';
    const typed = members.map((c) => String(c.company || '').trim()).find(Boolean);
    return { key: k, lead: sorted[0], members: sorted, company, domain, name: company?.name || typed || domain || sorted[0].name };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The letting agents to choose from, one for each company (F-600). What is saved is a contact there:
 * the one already in use, else the one that stands for the agency.
 * @param {string[]} inUse contacts chosen already, so a saved choice stays as it is
 * @returns {Array<{id: string, name: string}>} by name
 */
export function agencyChoices(contacts, companies = [], inUse = []) {
  const used = new Set(inUse.filter(Boolean));
  const groups = groupAgencies(contacts.filter((c) => c.kind === 'Letting agent' || used.has(c.id)), companies);
  const shown = new Set(groups.map((g) => g.company?.id));
  return [
    ...groups.flatMap((g) => {
      const ids = g.members.map((c) => c.id).filter((id) => used.has(id));
      return (ids.length ? ids : [g.lead.id]).map((id) => ({ id, name: g.name }));
    }),
    ...companies.filter((co) => !shown.has(co.id) && isLettingCompany(co)).map((co) => ({ id: `${OFFICE}${co.id}`, name: co.name })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}
