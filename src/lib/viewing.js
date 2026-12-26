// Viewing checklist: what to look at on a viewing. The list is editable in Settings > Rules
// (kept in the synced Deal Finder settings as `viewingChecklist`). A question can point at a
// refurb line item (`job`): marking it as a problem ticks that item in the refurb estimator.
import { LINE_ITEMS, lineItemCost } from './refurb.js';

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

// ---------------------------------------------------------------- what the repairs might cost

export const FIX_SIZES = [
  { value: 1, label: 'Small' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'Big' },
];

/** How big a fix is. Something marked as needing work starts in the middle until you move the slider. */
export const fixSize = (answer) => ([1, 2, 3].includes(Number(answer?.size)) ? Number(answer.size) : 2);

// Until you set your own: a big fix is the refurb estimator's price for the whole job, and smaller
// ones are a share of it. A starting point to replace, not a quote.
const START_SHARE = { 1: 0.1, 2: 0.4, 3: 1 };
const STANDARD_AREA = 70;

/** A cost someone typed: a number from 0 up, or null when left blank. */
const typed = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));

/** The starting cost for a question with a refurb item, or null when there is nothing to go on. */
export function startingCost(question, size, { floorArea, regionFactor = 1 } = {}) {
  const item = LINE_ITEMS.find((i) => i.id === question?.job);
  if (!item) return null;
  return Math.round((lineItemCost(item, Number(floorArea) || STANDARD_AREA, Number(regionFactor) || 1) * START_SHARE[size]) / 50) * 50;
}

/**
 * What one fix might cost: your cost for the item, else your cost for its section, else the starting cost.
 * `costs` is { items: { [key]: { 1, 2, 3 } }, sections: { [name]: { 1, 2, 3 } } } from Settings › Rules.
 * @returns {{ cost: number|null, from: 'item'|'section'|'start'|null }}
 */
export function fixCost(question, size, costs, home) {
  const own = typed(costs?.items?.[question.key]?.[size]);
  if (own != null) return { cost: own, from: 'item' };
  const section = typed(costs?.sections?.[question.section || 'Checks']?.[size]);
  if (section != null) return { cost: section, from: 'section' };
  const start = startingCost(question, size, home);
  return { cost: start, from: start == null ? null : 'start' };
}

/** What one answer's fix might cost: the figure typed on this viewing, else your cost for its size. */
export function answerCost(question, answer, costs, home) {
  const own = typed(answer?.cost);
  return own != null ? { cost: own, from: 'viewing' } : fixCost(question, fixSize(answer), costs, home);
}

/** The repairs a viewing found, priced. Items nobody has priced are listed, never counted as free. */
export function repairEstimate(answers, list, costs, home) {
  const lines = list.filter((q) => answers?.[q.key]?.value === 'issue').map((q) => {
    const size = fixSize(answers[q.key]);
    return { key: q.key, label: q.label, size, ...answerCost(q, answers[q.key], costs, home) };
  });
  return {
    lines,
    total: lines.reduce((sum, l) => sum + (l.cost || 0), 0),
    unpriced: lines.filter((l) => l.cost == null).map((l) => l.label),
    unsure: list.filter((q) => answers?.[q.key]?.value === 'unknown').map((q) => q.label),
    starting: lines.some((l) => l.from === 'start'),
  };
}

// Keep the budget before this inspection so applying the same answers twice never adds them twice.
export function viewingBudget(deal, estimate, answers) {
  const current = Number(deal?.refurbCost) || 0;
  const saved = deal?.viewingBudget;
  const base = saved?.total === current && Number.isFinite(saved.base) ? saved.base : current;
  let additions = 0, replaced = 0;
  const problems = [];
  for (const {key, cost, label} of estimate.lines) {
    const a = answers[key];
    if (a.budgetMode === 'included') continue;
    if (cost == null) {
      problems.push('Set a cost for ' + label + ' or mark it as included.');
      continue;
    }
    if (a.budgetMode === 'replace') {
      if (!(Number.isFinite(a.allowance) && a.allowance > 0)) problems.push('Enter the existing allowance for ' + label + '.');
      else replaced += a.allowance;
    }
    additions += cost;
  }
  if (replaced > base) problems.push('The allowances to replace exceed the original budget.');
  const total = base + additions - replaced;
  return {base, additions, replaced, total, problems, patch: {refurbCost: total, viewingBudget: {base, total}}};
}
