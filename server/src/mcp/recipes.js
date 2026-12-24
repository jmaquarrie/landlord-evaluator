// Recipes an outside agent can build, and steps it can skip, each when an owner has allowed it on its key.
//
// - What it builds is saved switched off. startRun and a database rule both refuse it until a person saves it.
// - It can't hold an email, text or call. Steps and their settings are listed by name below.
// - It can change only recipes it built that no person has saved since, and see only those.
// - It can't start a run, answer an approval, or skip when an email, text or call would follow with nobody asked.
import { forbidden } from '../domain/access.js';
import { HttpError, badRequest, conflict, notFound } from '../domain/errors.js';
import { recipeInWords } from '../domain/assistant.js';
import { contactsWithoutAsking } from '../domain/recipes/askFirst.js';
import { createRecipe, getRunVersionSnapshot, resolveNextStepId, skipStep, updateRecipe } from '../domain/recipes/engine.js';
import { canonicalStepType, validateRecipe } from '../domain/recipes/validation.js';
import { getRecipeRun } from './activity.js';
import { accessOfKey, getRecord, typesFor } from './data.js';
import { checkChangesLeft } from './edit.js';

export const RECIPE_RIGHTS = [
  { id: 'build_recipes', label: 'Build recipes', area: 'recipes', does: true, hint: 'Saved switched off, with no emails, texts or calls. Nothing runs until you open one and save it' },
  { id: 'skip_steps', label: 'Skip recipe steps', area: 'recipes', does: true, hint: 'Never an approval, and never when a message or call would follow without asking you' },
];
export const canBuild = (key) => key.edits.includes('build_recipes') && key.areas.includes('recipes');
export const canSkip = (key) => key.edits.includes('skip_steps') && key.areas.includes('recipes');

const MESSAGES = ['email.send', 'sms.send', 'call.place'];
const ROUTES = ['onSuccess', 'onFailure', 'onTimeout', 'onExpired'];
const RECORDS = { contact: 'contacts', company: 'companies', property: 'properties', project: 'projects', deal: 'deals', task: 'tasks' };

const bad = (where, why) => { throw badRequest(`${where}: ${why}`); };
const text = (max) => (where, v) => {
  if (typeof v !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) bad(where, 'use plain text.');
  if (v.trim().length > max) bad(where, `use up to ${max} characters.`);
  return v.trim();
};
const number = (min, max) => (where, v) => (typeof v === 'number' && v >= min && v <= max ? v : bad(where, `use a number from ${min} to ${max}.`));
const oneOf = (...options) => (where, v) => (options.includes(v) ? v : bad(where, `use one of ${options.join(', ')}.`));
const object = (where, v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : bad(where, 'use an object.'));
/** Only the settings named in `spec`. Anything else is an error, so nothing is dropped without the agent knowing. */
const only = (where, v, spec) => Object.fromEntries(Object.entries(object(where, v)).map(([k, x]) => {
  if (!Object.hasOwn(spec, k)) bad(where, `${k.slice(0, 40)} can't be set. Use: ${Object.keys(spec).join(', ') || 'nothing'}.`);
  return [k, spec[k](`${where} ${k}`, x)];
}));

const rules = (where, v) => {
  if (!Array.isArray(v) || !v.length || v.length > 10) bad(where, 'use a list of 1 to 10 rules.');
  return v.map((r, i) => {
    const rule = only(`${where} ${i + 1}`, r, { condition: text(500), when: text(500), goto: text(60) });
    if (!rule.goto || Boolean(rule.condition) === Boolean(rule.when)) bad(`${where} ${i + 1}`, 'give goto, and either condition or when.');
    return rule;
  });
};
const choose = { rules, else: text(60) };
export const STEPS = {
  'wait.duration': { days: number(0, 730), hours: number(0, 8760), minutes: number(0, 100000), until: text(100), offsetDays: number(-365, 365) },
  if: choose,
  branch: choose,
  'approval.ask': { title: text(200), summary: text(2000), expiresInHours: number(1, 720) },
  'ai.decide': { prompt: text(2000) },
  'research.find': { trade: text(100), query: text(200), count: number(1, 20) },
  'calendar.add': { title: text(200), startAt: text(100), endAt: text(100), calendar: oneOf('work', 'personal') },
  notify: { title: text(200), message: text(2000), where: oneOf('today', 'push', 'both') },
  log: { text: text(2000) },
};
export const STEP_GUIDE = `Steps run in order. Each is {id, type, name, config, next?}. next is a step id, or {onSuccess, onFailure, onTimeout, onExpired}, with "__end__" to finish.
wait.duration {days, hours, minutes, or until}. if and branch {rules: [{condition: "plain words" or when: "steps.x.output.count > 0", goto: "stepId"}], else: "stepId"}. approval.ask {title, summary, expiresInHours}. ai.decide {prompt}. research.find {trade, query, count}. calendar.add {title, startAt, endAt, calendar}: always tentative. notify {title, message, where: "today", "push" or "both"} tells the owner. log {text} writes a note on the attached record.
Emails, texts and calls can't be included. If one is needed, use notify with the suggested wording, and tell the person they can add the sending step in NectarOS.`;

function step(s, i) {
  const where = `Step ${i + 1}`;
  const type = object(where, s).type;
  if (MESSAGES.includes(canonicalStepType(type))) throw forbidden(`${where}: a recipe built from outside can't email, text or call anyone. Use notify, and the owner can add the sending step in NectarOS.`);
  if (typeof type !== 'string' || !Object.hasOwn(STEPS, type)) bad(where, `type is one of ${Object.keys(STEPS).join(', ')}.`);
  const out = only(where, s, {
    id: (w, v) => (/^[A-Za-z][\w-]{0,59}$/.test(v) ? v : bad(w, 'use letters, numbers, - and _, starting with a letter.')),
    type: () => type, name: text(120),
    config: (w, v) => only(w, v, STEPS[type]),
    next: (w, v) => (v === null ? null : typeof v === 'string' ? text(60)(w, v) : only(w, v, Object.fromEntries(ROUTES.map((r) => [r, (a, x) => (x === null ? null : text(60)(a, x))])))),
  });
  const config = { ...(out.config || {}) };
  if (type === 'calendar.add') config.tentative = true;
  if (type === 'notify') config.where ||= 'today';
  return { ...out, config };
}

function input(i, n) {
  const where = `Input ${n + 1}`;
  const out = only(where, i, {
    // These would point a run at a record the key may not be able to see.
    key: (w, v) => (/^[A-Za-z][\w]{0,39}$/.test(v) && !/^(record|record_?type|record_?id|property_?id|contact_?id|constructor|prototype)$/i.test(v) ? v : bad(w, 'choose a different key.')),
    label: text(120), type: oneOf('text', 'number', 'date'), required: (w, v) => (typeof v === 'boolean' ? v : bad(w, 'use true or false.')),
    default: (w, v) => (typeof v === 'number' ? v : text(500)(w, v)),
  });
  if (!out.key) bad(where, 'key is needed.');
  return { label: out.key, type: 'text', ...out };
}

function trigger(t) {
  const out = only('trigger', t, { kind: oneOf('manual', 'schedule'), cron: text(60) });
  if (out.kind !== 'schedule') return { kind: 'manual' };
  if (!out.cron || out.cron.split(/\s+/).length !== 5 || !/^[\d*,/\s]+$/.test(out.cron)) bad('trigger cron', 'use five parts of numbers, *, commas and /, such as 0 9 * * 1.');
  return out;
}

const shape = (r) => ({
  id: r.id, name: r.name, description: r.description, on: false, trigger: r.trigger, inputs: r.inputs, steps: r.steps, steps_in_words: recipeInWords(r),
  ...(r.attached_record_id ? { record_type: r.attached_record_type, record_id: r.attached_record_id } : {}), updated_at: r.updated_at,
});

export async function listBuiltRecipes(tx, key) {
  if (!canBuild(key)) throw forbidden("This key can't build recipes.");
  const { rows } = await tx.query('SELECT * FROM recipes WHERE agent_key_id = $1 ORDER BY updated_at DESC, id LIMIT 50', [key.id]);
  return { records: rows.map(shape), note: 'Only recipes this key built that no person has saved yet. Once someone saves one, it is theirs and leaves this list.' };
}

export async function saveBuiltRecipe(tx, key, { id, name, description, trigger: when, inputs, steps, record_type, record_id }) {
  if (!canBuild(key)) throw forbidden("This key can't build recipes.");
  const { actor } = accessOfKey(key);
  await checkChangesLeft(tx, actor);
  let before = null;
  if (id !== undefined) {
    before = (await tx.query('SELECT * FROM recipes WHERE id = $1 AND agent_key_id = $2 FOR UPDATE', [id, key.id])).rows[0];
    if (!before) throw notFound('No recipe this key can change has that ID. Once a person saves a recipe, only they can change it.');
  }
  const recipe = {
    name: name === undefined ? before?.name : text(120)('name', name),
    description: description === undefined ? before?.description || '' : text(1000)('description', description),
    trigger: when === undefined ? before?.trigger || { kind: 'manual' } : trigger(when),
    inputs: inputs === undefined ? before?.inputs || [] : inputs.map(input),
    // Checked again even when unchanged: the owner's assistant may have added a step.
    steps: (steps ?? before?.steps ?? []).map((s) => (steps ? s : withoutDefaults(s))).map(step),
    limits: { mayCommit: false, maxSpendGBP: 0 },
    is_example: false, is_one_shot: false, enabled: false,
  };
  if (!recipe.name) throw badRequest('name is needed.');
  if ((record_type === undefined) !== (record_id === undefined)) throw badRequest('Give record_type and record_id together.');
  if (record_id !== undefined) {
    const type = RECORDS[record_type];
    if (!typesFor(key).includes(type)) throw badRequest("record_id: this key can't see that kind of record.");
    try { await getRecord(tx, key, { type, id: record_id }); } catch (err) {
      if (err instanceof HttpError) throw badRequest('record_id: no record this key can see has that ID.');
      throw err;
    }
    recipe.attached_record_type = record_type;
    recipe.attached_record_id = record_id;
  }
  const found = validateRecipe(recipe);
  if (!found.valid) throw badRequest(`Fix these and save again: ${found.errors.map((e) => e.message).join(' ')}`);
  const saved = before ? await updateRecipe(tx, before.id, recipe, { actor }) : await createRecipe(tx, recipe, { actor, agentKeyId: key.id });
  return { recipe: shape(saved), note: 'Saved and switched off. It can’t run until the owner opens it in NectarOS › Recipes, checks it and saves it. Tell them that.' };
}
const withoutDefaults = (s) => {
  const { tentative, ...config } = s.config || {};
  return { ...s, config: s.type === 'calendar.add' ? config : s.config || {} };
};

export async function skipRunStep(tx, key, { run_id: runId, step_run_id: stepRunId }) {
  if (!canSkip(key)) throw forbidden("This key can't skip steps.");
  const { actor } = accessOfKey(key);
  await checkChangesLeft(tx, actor);
  await getRecipeRun(tx, key, { id: runId }); // not found unless this key can see the run
  const run = (await tx.query('SELECT * FROM recipe_runs WHERE id = $1 FOR UPDATE', [runId])).rows[0];
  const sr = (await tx.query('SELECT * FROM recipe_step_runs WHERE id = $1 AND run_id = $2 FOR UPDATE', [stepRunId, runId])).rows[0];
  if (!sr) throw notFound('No step in that run has that ID. Use step_run_id from get_recipe_run.');
  const recipe = await getRunVersionSnapshot(tx, run);
  const at = (recipe.steps || []).find((s) => s.id === sr.step_id);
  if (!at) throw conflict('That step can’t be skipped.');
  if (canonicalStepType(at.type) === 'approval.ask' || sr.waiting_for?.approvalId || run.status === 'awaiting_approval') throw forbidden('This is waiting for a person to decide. Only they can answer it.');
  if (!['running', 'waiting'].includes(run.status)) throw conflict(`This run is ${run.status}.`);
  if (!['pending', 'waiting'].includes(sr.status)) throw conflict(`This step is already ${sr.status}.`);
  if (sr.lease_until && new Date(sr.lease_until) > new Date()) throw conflict('This step is running now. Try again in a minute.');
  if (sr.waiting_for?.fanOut) throw conflict('This step is working through a list. Skip its items instead.');
  if (MESSAGES.includes(canonicalStepType(at.type)) && (sr.status === 'waiting' || sr.defer_reason === 'delivery')) throw conflict('This message or call has already been handed over, so skipping would not stop it.');
  const next = resolveNextStepId(at, 'onSuccess', recipe.steps);
  const ahead = next ? contactsWithoutAsking(recipe, { from: next, emails: true }) : [];
  if (ahead.length) throw forbidden(`Skipping this would lead to an email, text or call ("${recipe.steps.find((s) => s.id === ahead[0])?.name || ahead[0]}") with nobody asked first. Only a person can skip it.`);
  await skipStep(tx, runId, stepRunId, { actor });
  return getRecipeRun(tx, key, { id: runId });
}
