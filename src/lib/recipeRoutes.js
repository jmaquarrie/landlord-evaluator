// "What happens next?" after a step. Leaving a choice alone means something different for each kind of step,
// so the words here follow what the engine does (resolveNextStepId and the if and branch steps in engine.js).
import { canonicalType } from './recipeTypes.js';
import { plainName } from './recipeDetails.js';

export const END = '__end__';
const objectOf = (step) => (step?.next && typeof step.next === 'object' ? step.next : null);

/** Does running out of time carry on when nothing was chosen? As resolveNextStepId in engine.js. */
export const timeoutCarriesOn = (step) => Boolean(step?.config?.saveTo) || ['for_each', 'wait.all'].includes(step?.type);

/** Where a step goes: a step id, '' to carry on in order, or '__end__' to stop. */
export function routeOf(step, outcome) {
  const next = objectOf(step);
  if (outcome === 'onSuccess') {
    const target = next ? next.onSuccess : step?.next;
    return target === undefined && step?.config?.end !== true ? '' : target || END;
  }
  // Replies saved to a table are worth going on with, so time running out carries on there too.
  if (outcome === 'onTimeout' && timeoutCarriesOn(step) && next?.onTimeout === undefined && next?.onFailure === undefined) return '';
  // No answer in time, or a no, stops the recipe unless a step was chosen.
  const target = next ? (next[outcome] !== undefined ? next[outcome] : next.onFailure) : null;
  return target || END;
}

/** The step with one or more outcomes changed. The other outcomes stay as they are. */
export function withRoute(step, outcomes, target) {
  // A plain step keeps its one way out as a plain step id.
  if (outcomes === 'onSuccess' && !objectOf(step) && !['wait.event', 'approval.ask', 'ask.choice', 'wait.all'].includes(canonicalType(step.type))) return { ...step, next: target || undefined };
  const current = objectOf(step) || (typeof step.next === 'string' && step.next ? { onSuccess: step.next } : step.next === null ? { onSuccess: null } : {});
  const next = { ...current };
  for (const outcome of [outcomes].flat()) {
    if (target === '') delete next[outcome];
    else next[outcome] = target === END ? null : target;
  }
  return { ...step, next };
}

/** The choices for one outcome. `carryOn` is false where doing nothing would stop the recipe. */
export function routeOptions(step, steps = [], { carryOn = true, stop = END } = {}) {
  const at = steps.findIndex((s) => s.id === step.id);
  const others = steps.filter((s) => s.id !== step.id);
  const names = others.map((s) => plainName(s, steps));
  const label = (s, i) => (names.filter((n) => n === names[i]).length > 1 ? `${names[i]} (step ${steps.indexOf(s) + 1})` : names[i]);
  return [
    ...(carryOn ? [{ value: '', label: 'Carry on to the next step' }] : []),
    { value: stop, label: 'Stop here' },
    ...others.map((s, i) => ({ value: s.id, label: `${!carryOn && steps.indexOf(s) === at + 1 ? 'Carry on to' : 'Go to'} “${label(s, i)}”` })),
  ];
}

/** In an "all that match" step an empty choice carries on. In a "first match" step it stops. */
export const ruleCarriesOn = (step) => canonicalType(step?.type) === 'if';

const said = (target, steps, blank) => {
  if (target === END) return 'stop';
  if (!target) return blank;
  const found = steps.find((s) => s.id === target);
  return `go to “${found ? plainName(found, steps) : target}”`;
};

/** The ways out of a step, for its card: [{ badge, tone, text, target }]. */
export function routesForCard(step, steps, { check = (r) => r.condition || r.when || r.label || '', action = () => '' } = {}) {
  const cfg = step?.config || {};
  const type = canonicalType(step?.type);
  const row = (badge, tone, words, target, blank) => ({ badge, tone, target: target || undefined, text: `${words}${words ? ': ' : ''}${said(target, steps, blank)}` });
  if (type === 'wait.event') {
    const reply = !cfg.kind || /reply|inbound/.test(cfg.kind);
    return [row('Yes', 'good', cfg.saveTo ? 'Everyone has replied' : reply ? 'They reply' : 'It happens', routeOf(step, 'onSuccess'), 'carry on'), row('No', 'look', cfg.saveTo ? 'Time runs out' : reply ? 'No reply in time' : 'Not in time', routeOf(step, 'onTimeout'), 'carry on')];
  }
  if (type === 'if' || type === 'branch') {
    const blank = ruleCarriesOn(step) ? 'carry on' : 'stop';
    const rules = (Array.isArray(cfg.rules) ? cfg.rules : []).map((r) => {
      const did = action(r);
      const out = row('If', 'good', check(r) || 'nothing chosen yet', r.goto || r.next || r.target, blank);
      return did ? { ...out, text: out.text.replace(': ', `: ${did}, then `) } : out;
    });
    const otherwise = cfg.else || cfg.defaultNext || (cfg.else === undefined && cfg.defaultNext === undefined && typeof step.next === 'string' ? step.next : '');
    return [...rules, row('If not', 'look', '', otherwise, blank)];
  }
  if (type === 'for_each') return [row('Each', 'good', 'For each one', cfg.start, 'choose a first step'), row('Then', 'look', cfg.waitForAll === false ? 'Meanwhile' : 'When they have all finished', routeOf(step, 'onSuccess'), 'carry on')];
  if (type === 'ask.choice') return [row('Yes', 'good', cfg.options?.length ? 'You choose' : 'You answer', routeOf(step, 'onSuccess'), 'carry on'), row('No', 'look', 'None of these', routeOf(step, 'onFailure'), 'stop')];
  if (type === 'approval.ask') return [row('Yes', 'good', 'You say yes', routeOf(step, 'onSuccess'), 'carry on'), row('No', 'look', 'You say no', routeOf(step, 'onFailure'), 'stop')];
  return [];
}
