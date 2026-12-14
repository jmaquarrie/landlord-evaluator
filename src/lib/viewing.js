// Viewing checklist: what to look at on a viewing. The list is editable in Settings > Rules
// (kept in the synced Deal Finder settings as `viewingChecklist`). A question can point at a
// refurb line item (`job`): marking it as a problem ticks that item in the refurb estimator.

export const DEFAULT_VIEWING_CHECKLIST = [
  { key: 'roof', section: 'Outside', label: 'Roof, chimney and gutters', job: 'roof' },
  { key: 'walls', section: 'Outside', label: 'Walls and pointing: cracks, bulges' },
  { key: 'windows', section: 'Outside', label: 'Windows and doors', job: 'windows' },
  { key: 'garden', section: 'Outside', label: 'Garden, boundaries, parking', job: 'garden' },
  { key: 'damp', section: 'Inside', label: 'Damp, mould or a musty smell', job: 'damp' },
  { key: 'ceilings', section: 'Inside', label: 'Ceilings and plaster', job: 'plaster' },
  { key: 'floors', section: 'Inside', label: 'Floors: level, springy boards', job: 'flooring' },
  { key: 'decor', section: 'Inside', label: 'Decoration', job: 'decorate' },
  { key: 'kitchen', section: 'Rooms', label: 'Kitchen', job: 'kitchen' },
  { key: 'bathroom', section: 'Rooms', label: 'Bathroom', job: 'bathroom' },
  { key: 'layout', section: 'Rooms', label: 'Layout: room to add a bedroom or open up', job: 'wall' },
  { key: 'electrics', section: 'Services', label: 'Fuse board and sockets (old wiring?)', job: 'rewire' },
  { key: 'boiler', section: 'Services', label: 'Boiler age and radiators', job: 'boiler' },
  { key: 'loft', section: 'Services', label: 'Loft insulation', job: 'insulation' },
  { key: 'street', section: 'Area', label: 'Street: neighbours, parking, noise' },
  { key: 'comparables', section: 'Area', label: 'Done-up houses nearby (ceiling value)' },
];

export const VIEWING_ANSWERS = [
  { value: 'ok', label: 'Fine', tone: 'success' },
  { value: 'issue', label: 'Needs work', tone: 'warning' },
  { value: 'unknown', label: 'Not sure', tone: 'neutral' },
];

export function viewingChecklist(settings) {
  const list = settings?.viewingChecklist;
  return Array.isArray(list) && list.length ? list : DEFAULT_VIEWING_CHECKLIST;
}

/** How far through the checklist a deal is, and the refurb items its problems point at. */
export function viewingSummary(deal, list) {
  const answers = deal?.viewing?.answers || {};
  const answered = list.filter((q) => answers[q.key]?.value);
  const issues = list.filter((q) => answers[q.key]?.value === 'issue');
  return {
    total: list.length,
    answered: answered.length,
    issues: issues.map((q) => q.label),
    unknown: list.filter((q) => answers[q.key]?.value === 'unknown').map((q) => q.label),
    jobs: [...new Set(issues.map((q) => q.job).filter(Boolean))],
  };
}
