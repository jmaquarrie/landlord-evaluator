// Rules for the steps that work through a list, shared by the builder and the server.
// The steps stay in one flat list. A "For each" step names the first step to do for each one, and "__end__" finishes
// that person's part, so those steps and the ones after the list must not run into each other.
import { MAX_STEPS } from './recipeLimits.js';
import { canonicalType } from './recipeTypes.js';

const named = (s) => `“${s?.name || s?.label || s?.id || 'A step'}”`;
const RESERVED = new Set(['inputs', 'item', 'contact', 'company', 'property', 'deal', 'project', 'task', 'record', 'email', 'call', 'owner', 'josh', 'steps', 'run', 'now', 'tables', 'list', 'metrics', 'lastCall', 'constructor', 'prototype', '__proto__']);

/** Everywhere a step can lead: [{ via, target }]. As the engine goes (resolveNextStepId in engine.js). */
export function getStepTransitions(step, idx, steps) {
  const targets = [];
  const nextStep = idx + 1 < steps.length ? steps[idx + 1].id : null;
  const cfg = step?.config || {};
  const type = canonicalType(step?.type);
  // The steps for each one start here. A message among them still needs its approval.
  if (type === 'for_each' && typeof cfg.start === 'string' && cfg.start) targets.push({ via: 'for_each.start', target: cfg.start });

  if (type === 'branch' || type === 'if') {
    for (const rule of cfg.rules || []) {
      const target = rule?.goto ?? rule?.next ?? rule?.target;
      if (typeof target === 'string' && target) targets.push({ via: `${type}.rule`, target });
    }
    const elseTarget = cfg.else !== undefined ? cfg.else : (cfg.defaultNext !== undefined ? cfg.defaultNext : step.next);
    if (typeof elseTarget === 'string' && elseTarget) {
      targets.push({ via: `${type}.else`, target: elseTarget });
    } else if ((elseTarget === undefined || elseTarget === '') && cfg.end !== true && nextStep) {
      targets.push({ via: 'sequential', target: nextStep });
    }
    return targets;
  }

  if (typeof step.next === 'string' && step.next) {
    targets.push({ via: 'next', target: step.next });
    return targets;
  }

  if (step.next && typeof step.next === 'object') {
    let hasSuccess = false;
    for (const key of ['onSuccess', 'onFailure', 'onTimeout', 'onExpired', 'else', 'default']) {
      if (key === 'onSuccess' && step.next[key] !== undefined) hasSuccess = true;
      if (typeof step.next[key] === 'string' && step.next[key]) {
        targets.push({ via: `next.${key}`, target: step.next[key] });
      }
    }
    if (!hasSuccess && step.next.onSuccess !== null && cfg.end !== true && nextStep) {
      targets.push({ via: 'sequential', target: nextStep });
    }
    return targets;
  }

  if (step.next !== null && cfg.end !== true && nextStep) {
    targets.push({ via: 'sequential', target: nextStep });
  }
  return targets;
}

function reach(steps, from) {
  const at = new Map(steps.map((s, i) => [s?.id, i]));
  const seen = new Set();
  const queue = [from];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id) || !at.has(id)) continue;
    seen.add(id);
    for (const t of getStepTransitions(steps[at.get(id)], at.get(id), steps)) if (t.via !== 'for_each.start') queue.push(t.target);
  }
  return seen;
}

/** The steps done for each one, by the id of the "For each" step they belong to. */
export function branchSteps(steps) {
  return new Map(steps.filter((s) => s?.type === 'for_each').map((s) => [s.id, s.config?.start ? reach(steps, s.config.start) : new Set()]));
}

/** The "For each" step this one is part of, or null. */
export const listAround = (steps, id) => { const parts = branchSteps(steps); return steps.find((s) => s?.type === 'for_each' && parts.get(s.id).has(id)) || null; };

export function listProblems(steps, { limit = true } = {}) {
  const out = [];
  const add = (step, code, message) => out.push({ code, message, stepId: step?.id });
  if (limit && steps.length > MAX_STEPS) add(null, 'too_many_steps', `Use up to ${MAX_STEPS} steps. This has ${steps.length}.`);
  const parts = branchSteps(steps);
  const main = steps[0]?.id ? reach(steps, steps[0].id) : new Set();
  const byId = new Map(steps.map((s) => [s?.id, s]));
  const taken = new Map();
  for (const s of steps) {
    const cfg = s?.config || {};
    if (s?.type === 'for_each') {
      if (!cfg.items && !cfg.table) add(s, 'list_missing', `Choose the list for ${named(s)}.`);
      if (!cfg.start || !byId.has(cfg.start)) { add(s, 'list_start', `Choose the first step ${named(s)} should do for each one.`); continue; }
      if (cfg.as && (!/^[A-Za-z]\w{0,39}$/.test(cfg.as) || RESERVED.has(cfg.as))) add(s, 'list_name', `${named(s)} can’t call each one “${cfg.as}”. Use another word, such as “electrician”.`);
      const mine = parts.get(s.id);
      const both = [...mine].find((id) => main.has(id));
      if (both) add(s, 'list_overlap', `${named(byId.get(both))} is done both for each one and after the list. End the last step for each one with “Finish”, and choose what ${named(s)} does next.`);
      for (const id of mine) {
        const inner = byId.get(id);
        if (['for_each', 'wait.all'].includes(inner?.type)) add(inner, 'list_nested', `${named(inner)} can’t be inside another “For each”.`);
        if (taken.has(id) && taken.get(id) !== s.id && !both) add(s, 'list_shared', `${named(inner)} is part of two “For each” steps. Give each its own.`);
        taken.set(id, s.id);
      }
    }
    if (s?.type === 'wait.all') {
      const each = byId.get(cfg.for);
      if (each?.type !== 'for_each') add(s, 'wait_all_for', `Choose which “For each” step ${named(s)} waits for.`);
      else if (each.config?.waitForAll !== false) add(s, 'wait_all_twice', `${named(each)} already waits for everyone. Set it to carry on, or take ${named(s)} out.`);
      if (!(Number(cfg.timeoutDays) > 0 || Number(cfg.timeoutHours) > 0)) add(s, 'wait_without_timeout', `Say how long ${named(s)} should wait before it carries on without them.`);
    }
    if (s?.type === 'ask.choice') {
      const some = Array.isArray(cfg.options) ? cfg.options.length : String(cfg.options || '').trim();
      if (!some && cfg.allowText !== true) add(s, 'choices_missing', `Add what to choose from in ${named(s)}, or let yourself type an answer.`);
    }
    if (s?.type === 'research.web' && !String(cfg.what || '').trim()) add(s, 'search_missing', `Say what ${named(s)} should look for.`);
  }
  return out;
}

const END = '__end__';
const finishes = (s) => s?.next === null || s?.next === END;
const change = (steps, id, patch) => steps.map((s) => (s.id === id ? { ...s, ...patch } : s));

/** Puts a new step into the builder's list. After a "For each", or after its last step, it is done for each one. */
export function placeStep(steps, at, step) {
  const before = steps[at - 1];
  let out = [...steps.slice(0, at), step, ...steps.slice(at)];
  const each = before?.type === 'for_each' && !before.config?.start ? before : before ? listAround(steps, before.id) : null;
  if (!each || step.type === 'for_each') return out;
  if (step.type === 'wait.all') {
    // This one is for afterwards, so the list carries on meanwhile and this waits for it.
    out = change(out, each.id, { next: step.id, config: { ...each.config, waitForAll: false } });
    return change(out, step.id, { config: { ...step.config, for: each.id } });
  }
  if (before === each) {
    const after = steps[at];
    out = change(out, each.id, { next: after ? after.id : END, config: { ...each.config, start: step.id } });
    return change(out, step.id, { next: END });
  }
  if (!finishes(before)) return out;
  const { next: _next, ...rest } = before;
  out = out.map((s) => (s.id === before.id ? rest : s));
  return change(out, step.id, { next: END });
}

/** Takes the last step of a list out of it, so it is done once when everyone has finished. Null when it can't be. */
export function afterList(steps, id) {
  const at = steps.findIndex((s) => s.id === id);
  const each = listAround(steps, id);
  const before = steps[at - 1];
  if (!each || !finishes(steps[at]) || before === each || !listAround(steps, before?.id)) return null;
  const then = each.next && each.next !== END ? each.next : undefined;
  let out = change(steps, each.id, { next: id });
  out = change(out, before.id, { next: END });
  return change(out, id, { next: then });
}
