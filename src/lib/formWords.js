// The small words a popup says about itself: what it still needs, and how much is filled in out of sight.

/** ['a name', false, 'a date'] becomes "Still needs a name and a date". Null when nothing is missing. */
export function stillNeeds(needs) {
  const list = [needs].flat().filter(Boolean);
  if (!list.length) return null;
  return `Still needs ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]}`;
}

/** How many of these hold something. */
export const filledIn = (values) => (values || []).filter((v) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '' && v !== false)).length;

/** The labels of the required custom fields still empty, for `needs`. */
export const needsOwnFields = (defs, custom = {}) => (defs || []).filter((d) => d.required && !d.archived && d.type !== 'boolean' && !filledIn([custom?.[d.key]])).map((d) => d.label);

/** "Add loan" and "Record visit" are about a loan and a visit. */
export const thingIn = (label) => String(label || '').split(' · ')[0].replace(/^(Add|Edit|New|Record)\s+(an?\s+)?/i, '').toLowerCase() || 'record';
