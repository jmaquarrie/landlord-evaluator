// Cash to hold back for each home (setting `reserves`, decision 244). Shared by the server and Settings, so the
// figure you see while typing is the one every forecast uses.
//   { basis: 'percent'|'gbp', percent, gbp, homes: { [propertyId]: { basis, percent|gbp } }, perEntityGbp }
export const DEFAULT_RESERVE_PERCENT = 5;

const amount = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
const round2 = (n) => Math.round(n * 100) / 100;
const ruleOf = (r) => {
  const basis = r?.basis === 'gbp' ? 'gbp' : 'percent';
  const figure = amount(r?.[basis]);
  return figure === null ? null : { basis, figure };
};

/** The rule every home follows unless it has its own. */
export const usualRule = (setting) => ruleOf(setting) || { basis: 'percent', figure: DEFAULT_RESERVE_PERCENT };

/** A home's own rule, or null when it follows the usual one. */
export const ownRule = (setting, id) => ruleOf(setting?.homes?.[id]);

/** Cash to hold back for one home. Null when it is a share of a value nobody has recorded. */
export function homeReserve(setting, { id, value }) {
  const rule = ownRule(setting, id) || usualRule(setting);
  if (rule.basis === 'gbp') return round2(rule.figure);
  return value == null ? null : round2((Number(value) * rule.figure) / 100);
}

/** Cash one owner holds back: the sum over its homes, or the set figure when it has none. `unknown` names homes with no value. */
export function ownerReserve(setting, homes) {
  if (!homes.length) return { reserve: amount(setting?.perEntityGbp) ?? 0, unknown: [] };
  const each = homes.map((h) => ({ name: h.name, reserve: homeReserve(setting, { id: h.property_id ?? h.id, value: h.value }) }));
  return { reserve: round2(each.reduce((t, h) => t + (h.reserve || 0), 0)), unknown: each.filter((h) => h.reserve === null).map((h) => h.name) };
}

/** What is wrong with a reserves setting, in words, or null. */
export function reservesProblem(setting) {
  if (!setting || typeof setting !== 'object' || Array.isArray(setting)) return 'Reserves must be an object.';
  if (setting.homes != null && (typeof setting.homes !== 'object' || Array.isArray(setting.homes))) return 'homes must list rules by property id.';
  for (const r of [setting, ...Object.values(setting.homes || {})]) {
    if (r?.basis != null && !['percent', 'gbp'].includes(r.basis)) return 'A reserve is a percent or a figure in pounds.';
    for (const k of ['percent', 'gbp', 'perEntityGbp']) if (r?.[k] != null && r[k] !== '' && amount(r[k]) === null) return 'A reserve must be a number, 0 or more.';
    if (amount(r?.percent) > 100) return 'A reserve is at most 100% of the value.';
  }
  return null;
}
