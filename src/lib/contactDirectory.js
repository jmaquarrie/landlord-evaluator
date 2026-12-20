// Match the first company in display order when names collide. An explicit
// link always wins, even when the company is missing from the current list.
export function companyLookup(companies) {
  const ids = new Map();
  const names = new Map();
  for (const company of companies) {
    ids.set(company.id, company);
    const name = company.name?.trim().toLowerCase();
    if (name && !names.has(name)) names.set(name, company);
  }
  return contact => {
    if (contact?.company_id) return ids.get(contact.company_id) ||
      {id:contact.company_id, name:contact.company || 'Company'};
    return names.get(contact?.company?.trim().toLowerCase()) || null;
  };
}

export function tradeCounts(contacts) {
  const counts = new Map();
  for (const contact of contacts) {
    for (const trade of new Set(contact.trades || [])) {
      counts.set(trade, (counts.get(trade) || 0) + 1);
    }
  }
  return counts;
}
