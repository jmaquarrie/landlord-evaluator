// Licensing and Article 4 areas: your own list (Settings › Portfolio > Licensing and Article 4),
// matched to a postcode by prefix. A rule's `match` can be a district ("AB1"), a sector ("AB1 2")
// or a full postcode. There is no national register, so the list is kept by hand from each
// council's website.
export const AREA_RULE_KINDS = [
  { value: 'selective_licensing', label: 'Selective licensing', tone: 'warning' },
  { value: 'additional_hmo', label: 'Additional HMO licensing', tone: 'warning' },
  { value: 'article4', label: 'Article 4 (no HMO conversion without planning)', tone: 'danger' },
  { value: 'other', label: 'Other local rule', tone: 'neutral' },
];

const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

function matches(postcode, match) {
  const pc = norm(postcode);
  const m = norm(match);
  if (!pc || !m) return false;
  if (!m.includes(' ')) return pc.split(' ')[0] === m; // district: AB1 must not match AB10
  return pc.startsWith(m);
}

/** Rules that apply to a postcode on a date (rules past their `until` date are left out). */
export function areaFlags(postcode, rules = [], on = new Date().toISOString().slice(0, 10)) {
  return (Array.isArray(rules) ? rules : [])
    .filter((r) => r && matches(postcode, r.match) && (!r.until || r.until >= on))
    .map((r) => ({ ...r, kindLabel: AREA_RULE_KINDS.find((k) => k.value === r.kind)?.label || r.kind, tone: AREA_RULE_KINDS.find((k) => k.value === r.kind)?.tone || 'neutral' }));
}
