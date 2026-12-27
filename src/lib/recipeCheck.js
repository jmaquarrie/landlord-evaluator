// Checks a recipe as it is being built, in plain words.
import { canonicalType } from './recipeTypes.js';
import { tableProblem } from './dataTables.js';
import { getStepTransitions, listProblems } from './recipeLists.js';
import { plainName } from './recipeDetails.js';

/** Does this step book, buy or agree something? */
export function isCommitStep(step) {
  if (!step) return false;
  const t = canonicalType(step.type);
  if (step.type === 'calendar.confirm' || step.type === 'calendar.book') return true;
  if (t === 'calendar.add' && (step.config?.tentative === false || step.config?.confirmed === true)) return true;
  if (step.requiresCommit || step.config?.commits) return true;
  return false;
}

/** Every step this one can jump to. */
export function stepTargetIds(step) {
  const cfg = step?.config || {};
  const targets = [];
  if (typeof step.next === 'string' && step.next) targets.push(step.next);
  if (step.next && typeof step.next === 'object') {
    for (const k of ['onSuccess', 'onFailure', 'onTimeout', 'onExpired', 'else', 'default']) {
      if (typeof step.next[k] === 'string' && step.next[k]) targets.push(step.next[k]);
    }
  }
  if (step.onSuccess) targets.push(step.onSuccess);
  if (step.onTimeout) targets.push(step.onTimeout);
  if (step.onExpired) targets.push(step.onExpired);
  if (step.onRejected) targets.push(step.onRejected);
  const t = canonicalType(step.type);
  if (t === 'branch' || t === 'if') {
    for (const r of cfg.rules || []) {
      const gt = r.goto || r.next || r.target;
      if (gt) targets.push(gt);
    }
    if (cfg.else) targets.push(cfg.else);
    if (cfg.defaultNext) targets.push(cfg.defaultNext);
  }
  if (t === 'for_each' && cfg.start) targets.push(cfg.start);
  return targets.filter(id=>id!=='__end__');
}

/** The builder’s own check, for a recipe that isn’t saved yet. The server checks it again (validation.js). */
export function validateRecipeLocally(recipe) {
  const errors = [];
  const warnings = [];
  const steps = recipe?.steps || [];
  const ids = new Set();
  const duplicateIds = new Set();

  for (const s of steps) {
    if (!s.id || !String(s.id).trim()) {
      errors.push({ message: 'A step has lost its reference. Open it, then More options, and give it one.' });
    } else if (ids.has(s.id)) {
      duplicateIds.add(s.id);
    } else {
      ids.add(s.id);
    }
  }
  for (const d of duplicateIds) {
    errors.push({ stepId: d, message: `Two steps share the reference “${d}”. Change one under More options.` });
  }

  // Check reachability from first step
  const reachable = new Set();
  if (steps.length > 0) {
    const queue = [steps[0].id];
    while (queue.length) {
      const curId = queue.shift();
      if (!curId || reachable.has(curId)) continue;
      const idx = steps.findIndex((s) => s.id === curId);
      if (idx === -1) continue;
      reachable.add(curId);
      const s = steps[idx];
      const t = canonicalType(s.type);
      const targets = t === 'for_each' ? getStepTransitions(s, idx, steps).map((x) => x.target).filter((id) => id !== '__end__') : stepTargetIds(s);
      if (targets.length === 0 && t !== 'branch' && idx + 1 < steps.length && s.next !== null && s.config?.end !== true) {
        targets.push(steps[idx + 1].id);
      }
      if ((t === 'if' || t === 'branch') && !s.config?.else && !s.config?.defaultNext && !s.next && idx + 1 < steps.length) {
        targets.push(steps[idx + 1].id);
      }
      for (const target of targets) {
        if (!ids.has(target)) {
          errors.push({ stepId: s.id, message: `“${plainName(s)}” goes to a step that is no longer here. Open it and choose another.` });
        } else if (!reachable.has(target)) {
          queue.push(target);
        }
      }
    }
  }

  for (const p of listProblems(steps)) errors.push({ stepId: p.stepId, message: p.message });

  for (const s of steps) {
    const t = canonicalType(s.type);
    if (tableProblem(t, s.config)) errors.push({ stepId: s.id, message: tableProblem(t, s.config) });
    if (s.id && !reachable.has(s.id)) {
      warnings.push({ stepId: s.id, message: `Nothing leads to “${plainName(s)}”, so it will never run.` });
    }
    if (t === 'wait.event') {
      const cfg = s.config || {};
      if (!cfg.timeout && !cfg.timeoutMinutes && !cfg.timeoutHours && !cfg.timeoutDays) {
        errors.push({ stepId: s.id, message: `Say how long “${plainName(s)}” should wait.` });
      }
    }
    if (t === 'wait.duration') {
      const cfg = s.config || {};
      if (!cfg.minutes && !cfg.hours && !cfg.days && !cfg.until) {
        warnings.push({ stepId: s.id, message: `Say how long “${plainName(s)}” should wait.` });
      }
    }
    if (s.config?.bypassSafety || s.config?.skipDisclosure || s.config?.ignoreDoNotCall) {
      errors.push({ stepId: s.id, message: `“${plainName(s)}” tries to switch off a safety rule.` });
    }
  }

  let unguardedCommitStepId = null;
  for (let i = 0; i < steps.length; i++) {
    if (isCommitStep(steps[i])) {
      const hasEarlierApproval = steps.slice(0, i).some((prev) => ['approval.ask', 'ask.choice'].includes(prev.type));
      if (!hasEarlierApproval) {
        unguardedCommitStepId = steps[i].id;
        warnings.push({
          stepId: steps[i].id,
          code: 'unguarded_commit',
          message: `“${plainName(steps[i])}” books or agrees something, so add “Ask me first” before it.`,
        });
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    unguardedCommitStepId,
  };
}
