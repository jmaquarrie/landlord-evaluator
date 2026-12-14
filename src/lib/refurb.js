// Refurb cost estimating. Figures are typical 2025/26 North-West England
// contractor prices; adjust with the region factor on the Assumptions page.

export const SCOPES = [
  { value: 'cosmetic', label: 'Cosmetic', perM2: 160, hint: 'Decorate, flooring, light fixes' },
  { value: 'medium', label: 'Medium', perM2: 420, hint: 'Kitchen, bathroom, decorate' },
  { value: 'full', label: 'Full', perM2: 750, hint: 'Rewire, heating, kitchen, bath, plaster' },
  { value: 'structural', label: 'Structural', perM2: 1100, hint: 'Full plus walls, roof or damp works' },
];

export const LINE_ITEMS = [
  { id: 'kitchen', label: 'Kitchen', cost: 6500 },
  { id: 'bathroom', label: 'Bathroom', cost: 4800 },
  { id: 'rewire', label: 'Full rewire', cost: 4500 },
  { id: 'boiler', label: 'Boiler and radiators', cost: 5200 },
  { id: 'plaster', label: 'Replaster', perM2: 32 },
  { id: 'decorate', label: 'Decorate throughout', perM2: 28 },
  { id: 'flooring', label: 'Flooring and carpets', perM2: 34 },
  { id: 'windows', label: 'Windows and doors', cost: 5500 },
  { id: 'damp', label: 'Damp treatment', cost: 2800 },
  { id: 'roof', label: 'Roof repairs', cost: 4500 },
  { id: 'insulation', label: 'Insulation (EPC upgrade)', cost: 2600 },
  { id: 'garden', label: 'Garden and exterior', cost: 1800 },
  { id: 'wall', label: 'Remove or add a wall', cost: 3500 },
];

export function scopeEstimate(scope, floorArea, regionFactor = 1) {
  const s = SCOPES.find((x) => x.value === scope) ?? SCOPES[1];
  return Math.round(((Number(floorArea) || 70) * s.perM2 * regionFactor) / 100) * 100;
}

export function lineItemCost(item, floorArea, regionFactor = 1) {
  const base = item.perM2 ? item.perM2 * (Number(floorArea) || 70) : item.cost;
  return Math.round((base * regionFactor) / 50) * 50;
}

export function lineItemsTotal(selectedIds, floorArea, regionFactor = 1) {
  return LINE_ITEMS.filter((i) => selectedIds.includes(i.id)).reduce(
    (s, i) => s + lineItemCost(i, floorArea, regionFactor),
    0,
  );
}

/** Typical EPC upgrade spend to reach band C, used as a planning figure. */
export function epcUpgradeEstimate(band) {
  return { A: 0, B: 0, C: 0, D: 3000, E: 6500, F: 9000, G: 10000 }[band] ?? 0;
}

// ---------------------------------------------------------------- learning from past projects

// Words in a money line's category or description that tie it to a line item. First match wins.
const JOB_WORDS = [
  ['rewire', /rewir|electric|consumer unit|fuse ?board/i],
  ['boiler', /boiler|radiator|heating|plumb/i],
  ['kitchen', /kitchen|worktop|oven|hob\b/i],
  ['bathroom', /bathroom|shower|toilet|\bwc\b|basin|\bbath\b/i],
  ['damp', /damp|tanking/i],
  ['roof', /roof|gutter|chimney|fascia/i],
  ['windows', /window|glazing|\bdoors?\b/i],
  ['insulation', /insulat|loft/i],
  ['plaster', /plaster|skim|render/i],
  ['flooring', /floor|carpet|\blvt\b|tiling|tiles/i],
  ['decorate', /decorat|paint/i],
  ['garden', /garden|fenc|driveway|landscap|patio/i],
  ['wall', /\bwall\b|\brsj\b|steel beam|knock.?through/i],
];

/** The line item a money line is most likely for, or null. */
export function jobOf(text) {
  const t = String(text || '');
  return JOB_WORDS.find(([, re]) => re.test(t))?.[0] ?? null;
}

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Sums up past projects. Each project: { spend, floorArea, planned, jobs: { [lineItemId]: £ } }.
 * Returns £ per m² across whole refurbs, how far over plan they ran, and your own price per line
 * item (per m² for the items priced by area).
 */
export function summariseRefurbHistory(projects) {
  const rows = projects.filter((p) => p.spend > 0);
  const perM2 = median(rows.filter((p) => p.floorArea > 0).map((p) => p.spend / p.floorArea));
  const overrun = median(rows.filter((p) => p.planned > 0).map((p) => p.spend / p.planned - 1));
  const jobs = {};
  for (const item of LINE_ITEMS) {
    const seen = rows
      .filter((p) => p.jobs?.[item.id] > 0 && (!item.perM2 || p.floorArea > 0))
      .map((p) => (item.perM2 ? p.jobs[item.id] / p.floorArea : p.jobs[item.id]));
    if (seen.length) jobs[item.id] = { value: Math.round(median(seen)), count: seen.length, perM2: !!item.perM2 };
  }
  return {
    projects: rows.length,
    withArea: rows.filter((p) => p.floorArea > 0).length,
    withPlan: rows.filter((p) => p.planned > 0).length,
    perM2: perM2 == null ? null : Math.round(perM2),
    overrunPercent: overrun == null ? null : Math.round(overrun * 1000) / 10,
    jobs,
  };
}

/** A line item priced from your own history when you have it (no region factor: it is your area). */
export function lineItemCostFrom(item, floorArea, regionFactor = 1, history = null) {
  const own = history?.jobs?.[item.id];
  if (!own) return { cost: lineItemCost(item, floorArea, regionFactor), own: false };
  const base = own.perM2 ? own.value * (Number(floorArea) || 70) : own.value;
  return { cost: Math.round(base / 50) * 50, own: true, count: own.count };
}
