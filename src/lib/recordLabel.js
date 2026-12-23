/** A record in one line, for a list to choose from. */
export function recordOptionLabel(type, r) {
  if (!r) return '';
  if (type === 'property') return [r.name, r.address, r.postcode].filter(Boolean).join(' · ') || r.id;
  if (type === 'call') return r.contact_name || r.from_number || r.to_number || r.id;
  if (type === 'deal') return r.data?.address || r.data?.name || r.stage || r.id;
  if (type === 'contact') return [r.name, r.company, r.email || r.phone].filter(Boolean).join(' · ') || r.id;
  return [r.name || r.title || r.subject || r.address || r.label || r.lender || r.insurer || r.rule_key || r.category ||
    r.summary || r.body || r.description || r.tenants?.join(', ') || r.valued_on || r.id,
    r.postcode || r.due_on || r.start_on || r.date].filter(Boolean).join(' · ').slice(0,140);
}
