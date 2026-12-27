// Recipes an outside agent can build, and steps it can skip, each when an owner has allowed it on its key.
//
// - What it builds is saved switched off. startRun and a database rule both refuse it until a person saves it.
// - It can hold an email, text or call only with a further choice on the key. Each one then gets an approval in front
//   of it, written from the message itself, and goes only to the attached contact, a saved one or an input.
// - Steps and their settings are listed by name below. recipe_options gives the agent the same list in words.
// - It can change only recipes it built that no person has saved since, and see only those.
// - It can't start a run, answer an approval, or skip when an email, text or call would follow with nobody asked.
import { MAX_RETRIES } from '../../../src/lib/callRetries.js';
import { MAX_LIST, MAX_STEPS } from '../../../src/lib/recipeLimits.js';
import { branchSteps } from '../../../src/lib/recipeLists.js';
import { COLUMN_TYPES, MAX_COLUMNS } from '../../../src/lib/dataTables.js';
import { forbidden } from '../domain/access.js';
import { HttpError, badRequest, conflict, notFound } from '../domain/errors.js';
import { recipeInWords } from '../domain/assistant.js';
import { emailAccounts, emailSettings, senderFor } from '../domain/email.js';
import { normalizePhone } from '../domain/phone.js';
import { askFirst, contactsWithoutAsking } from '../domain/recipes/askFirst.js';
import { createRecipe, getRunVersionSnapshot, resolveNextStepId, skipStep, updateRecipe } from '../domain/recipes/engine.js';
import { autoFixRecipeApprovals, canonicalStepType, validateRecipe } from '../domain/recipes/validation.js';
import { getRecipeRun } from './activity.js';
import { accessOfKey, getRecord, typesFor } from './data.js';
import { checkChangesLeft } from './edit.js';

export const RECIPE_RIGHTS = [
  { id: 'build_recipes', label: 'Build recipes', area: 'recipes', does: true, hint: 'Saved switched off. Nothing runs until you open one and save it' },
  { id: 'build_messages', label: 'Put emails, texts and calls in recipes', area: 'recipes', does: true, hint: 'Needs Build recipes. Each one stops and shows you the message, and goes only if you approve it' },
  { id: 'skip_steps', label: 'Skip recipe steps', area: 'recipes', does: true, hint: 'Never an approval, and never when a message or call would follow without asking you' },
];
export const canBuild = (key) => key.edits.includes('build_recipes') && key.areas.includes('recipes');
export const canMessage = (key) => canBuild(key) && key.edits.includes('build_messages');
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
const schema = (where, v) => {
  const fields = Object.entries(object(where, v));
  if (!fields.length || fields.length > 12 || fields.some(([k]) => !/^[A-Za-z]\w{0,39}$/.test(k) || ['constructor', 'prototype'].includes(k))) bad(where, 'use 1 to 12 plain field names, each with what it should hold.');
  return Object.fromEntries(fields.map(([k, x]) => [k, text(300)(`${where} ${k}`, x)]));
};
const yesNo = (where, v) => (typeof v === 'boolean' ? v : bad(where, 'use true or false.'));
const list = (max, each) => (where, v) => (Array.isArray(v) && v.length && v.length <= max ? v.map((x, i) => each(`${where} ${i + 1}`, x)) : bad(where, `use a list of 1 to ${max}.`));
const optionList = (where, v) => (typeof v === 'string' ? text(200)(where, v) : list(30, text(200))(where, v));
const tableRow = (where, v) => {
  const fields = Object.entries(object(where, v));
  if (!fields.length || fields.length > MAX_COLUMNS) bad(where, `use 1 to ${MAX_COLUMNS} columns, each with its value.`);
  return Object.fromEntries(fields.map(([k, x]) => [text(60)(`${where} column`, k), ['number', 'boolean'].includes(typeof x) ? x : text(2000)(`${where} ${k}`, x)]));
};
const column = (where, v) => only(where, v, { label: text(60), type: oneOf(...COLUMN_TYPES.map((c) => c.value)) });
export const STEPS = {
  'email.send': { to: text(200), subject: text(200), body: text(5000), account: text(200), replyTo: text(60) },
  'sms.send': { to: text(200), body: text(600) },
  'call.place': { to: text(200), contactName: text(120), brief: text(2000), retries: number(0, MAX_RETRIES), retryHours: number(1, 168) },
  'wait.event': { kind: oneOf('email.reply'), matchThreadsFrom: text(60), timeoutDays: number(1, 60), timeoutHours: number(1, 1440) },
  'wait.duration': { days: number(0, 730), hours: number(0, 8760), minutes: number(0, 100000), until: text(100), offsetDays: number(-365, 365) },
  if: choose,
  branch: choose,
  // Long enough for the approvals made from a whole email, which come back when a recipe is changed.
  'approval.ask': { title: text(300), summary: text(6000), expiresInHours: number(1, 720) },
  'ai.decide': { prompt: text(2000), schema },
  'research.find': { trade: text(100), query: text(200), count: number(1, 20) },
  'research.web': { what: text(200), near: text(60), withinMiles: number(1, 200), count: number(1, 20), needEmail: yesNo, saveAsContacts: yesNo },
  for_each: { items: text(200), table: text(120), as: text(40), start: text(60), waitForAll: yesNo, timeoutDays: number(1, 60) },
  'wait.all': { for: text(60), until: oneOf('replied', 'finished'), timeoutDays: number(1, 60), timeoutHours: number(1, 1440) },
  'ask.choice': { title: text(200), summary: text(3000), options: optionList, optionLabel: text(300), allowText: yesNo, remindEveryDays: number(0, 60), expiresInHours: number(1, 2160) },
  'table.write': { table: text(120), columns: list(MAX_COLUMNS, column), key: text(60), row: tableRow, label: text(200) },
  'calendar.add': { title: text(200), startAt: text(100), endAt: text(100), durationMinutes: number(5, 10080), calendar: oneOf('work', 'personal'), tentative: yesNo, reminders: list(5, number(0, 40320)) },
  notify: { title: text(200), message: text(2000), where: oneOf('today', 'push', 'both') },
  log: { text: text(2000) },
};
const NEEDED = { 'email.send': ['to', 'subject', 'body'], 'sms.send': ['to', 'body'], 'call.place': ['to', 'brief'], 'wait.event': ['matchThreadsFrom'], 'research.web': ['what'], for_each: ['start'], 'wait.all': ['for'], 'ask.choice': ['title'], 'table.write': ['table', 'row'] };

/** What each step does, in words. A test keeps the settings here the same as in STEPS. */
export const STEP_HELP = {
  'email.send': { does: 'Emails one person, after the owner approves it.', settings: { to: '{{contact.email}}, {{inputs.x}}, the address of a saved contact, {{item.email}} inside a for_each, or {{steps.ID.output.choice.email}} from an ask.choice', subject: 'One line', body: 'The whole message', account: 'One of send_from. Leave out for the usual one', replyTo: 'The id of an earlier email.send or wait.event, to answer in the same conversation' },
    note: 'Inside a for_each, the owner approves everyone at once. If the wording is fixed (only inputs, the item, or what the owner chose), that approval also covers later runs. Wording from ai.decide asks each time.' },
  'sms.send': { does: 'Texts one person, after the owner approves it.', settings: { to: '{{contact.phone}}, {{inputs.x}} or the number of a saved contact', body: 'The whole message' } },
  'call.place': { does: 'An AI phones one person, after the owner approves it. It finishes when the call does, so no wait is needed after it.', settings: { to: 'As for sms.send', contactName: 'Who to ask for', brief: 'What to say and find out', retries: `How many more times to ring if nobody answers, 0 to ${MAX_RETRIES}. The one approval covers them`, retryHours: 'Hours between tries. Leave out for the gap in Settings, usually 4' }, gives: 'steps.ID.output.summary and .status' },
  'wait.event': { does: 'Waits for a reply to an email sent earlier in the recipe. Use next {onSuccess, onTimeout}: without onTimeout, no reply ends the run.', settings: { kind: 'email.reply', matchThreadsFrom: 'The id of the email.send step', timeoutDays: 'Give this or timeoutHours', timeoutHours: 'Give this or timeoutDays' }, gives: 'steps.ID.output.reply.body, .subject and .from' },
  'wait.duration': { does: 'Waits for a time.', settings: { days: 'Number', hours: 'Number', minutes: 'Number', until: 'A date and time, instead of a length', offsetDays: 'Days to add to until' } },
  if: { does: 'Goes to the step of the first rule that is true, or to else.', settings: { rules: '[{condition: "plain words, checked by AI", or when: "steps.x.output.outcome == \'YES\'", goto: "stepId"}]', else: 'A step id or __end__' } },
  branch: { does: 'The same as if.', settings: { rules: 'As for if', else: 'A step id or __end__' } },
  'approval.ask': { does: 'Stops until the owner answers. next {onSuccess, onFailure, onExpired}. One is added by itself before every email, text and call.', settings: { title: 'The question', summary: 'What they need to know', expiresInHours: 'Number' } },
  'ai.decide': { does: 'AI reads the inputs and every earlier step, replies included, and works something out. It can draft wording too.', settings: { prompt: 'What to work out', schema: 'The fields to give back: {outcome: "YES or NO", draft: "A reply to send"}' }, gives: 'steps.ID.output.FIELD for each field in schema' },
  'research.web': { does: 'Finds businesses online through the owner’s research agent: rating, reviews, distance, website and email, best first. It can take a few minutes.', settings: { what: 'What to look for, such as electrician for a full house rewire', near: 'A UK postcode or {{inputs.x}}', withinMiles: 'Number', count: '1 to 20', needEmail: 'false to keep ones with no email address', saveAsContacts: 'true to add them to Contacts' }, gives: 'steps.ID.output.items, each with name, email, phone, rating, reviews, miles, website, why and sources' },
  for_each: { does: `Does the same steps for everyone in a list of up to ${MAX_LIST}, each at their own pace. Put those steps straight after it, end the last with next "__end__", and give this step a next for what comes after the list. Give items or table.`, settings: { items: '{{inputs.x}} from an input of type contacts, or {{steps.ID.output.items}} from research.web or research.find', table: 'Or the name of a data table, one row at a time', as: 'A name for each one, such as electrician, used as {{electrician.email}}. {{item.email}} always works', start: 'The id of the first step for each one', waitForAll: 'false to carry on at once and use wait.all later. Usually true', timeoutDays: 'Carry on after this long. Their own steps keep going' }, gives: 'steps.ID.output.results (item, name, replied, status, and steps for what each found), .items, .replied, .missing and .summary' },
  'wait.all': { does: 'Waits for a for_each that has waitForAll false. It carries on when time runs out unless next.onTimeout says otherwise.', settings: { for: 'The id of the for_each step', until: 'replied (everyone answered or finished) or finished', timeoutDays: 'Give this or timeoutHours', timeoutHours: 'Give this or timeoutDays' }, gives: 'The same as for_each' },
  'ask.choice': { does: 'Asks the owner to pick one, or to type an answer, on Today and by notification. It stays open and reminds them until they answer. next.onFailure is for None of these.', settings: { title: 'The question', summary: 'What they need to know', options: '{{steps.ID.output.items}}, {{inputs.x}} or a list of words', optionLabel: 'How each one reads, such as {{item.name}}', allowText: 'true to let them type an answer', remindEveryDays: 'Usually 7. 0 for never', expiresInHours: 'Leave out to keep it open' }, gives: 'steps.ID.output.choice (the whole thing picked, so .choice.email works), .label and .text' },
  'table.write': { does: 'Adds a row to a data table, or updates the one with the same key in this run. The table is made if there isn’t one.', settings: { table: 'Its name', columns: `[{label, type}] where type is ${COLUMN_TYPES.map((c) => c.value).join(', ')}. For a new table or column`, key: 'The column that tells one row from another, such as Email', row: '{Column: "value or fill-in"}', label: 'What the row is called' }, gives: 'steps.ID.output.values and .didNotFit' },
  'research.find': { does: 'Finds saved contacts.', settings: { trade: 'Such as plumber', query: 'Words to look for', count: '1 to 20' }, gives: 'steps.ID.output.items and .count' },
  'calendar.add': { does: 'Adds a calendar entry. A confirmed one needs an approval or an answer from the owner before it, and then goes to their Google Calendar if bookings are synced.', settings: { title: 'Words', startAt: 'Date and time, UK time unless it says otherwise', endAt: 'Date and time', durationMinutes: 'Instead of endAt. Usually 60', calendar: 'work or personal', tentative: 'false for a confirmed entry. Usually true', reminders: 'Minutes before, such as [1440] for the day before' } },
  notify: { does: 'Tells the owner. It reaches nobody else.', settings: { title: 'Words', message: 'Words', where: 'today, push or both' } },
  log: { does: 'Writes a note on the attached record.', settings: { text: 'Words' } },
};
export const STEP_GUIDE = `Call recipe_options first for every step, its settings and what it gives to later steps. Steps run in order. Each is {id, type, name, config, next?}. next is a step id, or {onSuccess, onFailure, onTimeout, onExpired}, with "__end__" to finish.`;
export const messageGuide = (key) => (canMessage(key)
  ? 'Emails, texts and calls can be included. An approval showing the owner the message is put before each one, and can\'t be left out.'
  : "This key can't include emails, texts or calls. If one is needed, use notify with the suggested wording, and tell the person they can add the sending step in NectarOS, or allow it for this key in Settings › Outside agents.");

/** Everything a recipe from this key can hold. */
export async function recipeOptions(tx, key) {
  if (!canBuild(key)) throw forbidden("This key can't build recipes.");
  const allowed = Object.keys(STEPS).filter((t) => canMessage(key) || !MESSAGES.includes(t));
  // The owner's own addresses are shared only with a key that can already read people.
  const senders = canMessage(key) && key.areas.includes('contacts') ? emailAccounts(await emailSettings(tx)).map((a) => ({ address: a.address, ...(a.label ? { name: a.label } : {}) })) : null;
  return {
    steps: allowed.map((type) => ({ type, ...STEP_HELP[type], ...(NEEDED[type] ? { needed: NEEDED[type] } : {}) })),
    messages: messageGuide(key), ...(senders ? { send_from: senders } : {}),
    record_types: Object.keys(RECORDS).filter((r) => typesFor(key).includes(RECORDS[r])),
    fill_ins: ['{{inputs.KEY}}: something asked when it is run', '{{contact.name}}, {{contact.email}}, {{contact.phone}}: the attached contact. Other records work the same way, such as {{property.name}} or {{deal.address}}',
      '{{steps.ID.output.FIELD}}: what an earlier step gave', '{{owner.name}}, {{now}}'],
    one_shot: 'one_shot: true makes a recipe for one record that is run once. It needs record_type, record_id and a manual trigger.',
    triggers: ['manual', 'schedule'], max_steps: MAX_STEPS,
    input_types: 'text, number, date, contact (one saved contact) and contacts (several, for a for_each)',
    record_type_only: 'Give record_type without record_id and the owner chooses the record when they run it.',
    never: 'You can\'t switch on or run a recipe, or approve anything.',
  };
}

const step = (key) => (s, i) => {
  const where = `Step ${i + 1}`;
  const type = object(where, s).type;
  if (MESSAGES.includes(canonicalStepType(type)) && !canMessage(key)) throw forbidden(`${where}: a recipe from this key can't email, text or call anyone. Use notify, and the owner can add the sending step in NectarOS, or allow it for this key in Settings › Outside agents.`);
  if (typeof type !== 'string' || !Object.hasOwn(STEPS, type)) bad(where, `type is one of ${Object.keys(STEPS).join(', ')}.`);
  const out = only(where, s, {
    id: (w, v) => (/^[A-Za-z][\w-]{0,59}$/.test(v) ? v : bad(w, 'use letters, numbers, - and _, starting with a letter.')),
    type: () => type, name: text(140),
    // Which email an approval is for is worked out again each time a recipe is saved.
    config: (w, v) => { const { approves: _which, ...rest } = object(w, v); return only(w, type === 'approval.ask' ? rest : v, STEPS[type]); },
    next: (w, v) => (v === null ? null : typeof v === 'string' ? text(60)(w, v) : only(w, v, Object.fromEntries(ROUTES.map((r) => [r, (a, x) => (x === null ? null : text(60)(a, x))])))),
  });
  const config = { ...(out.config || {}) };
  if (type === 'calendar.add') config.tentative ??= true;
  if (type === 'for_each' && Boolean(config.items) === Boolean(config.table)) bad(where, 'give items or table, not both.');
  if (type === 'wait.all' && Boolean(config.timeoutDays) === Boolean(config.timeoutHours)) bad(where, 'give timeoutDays or timeoutHours, not both.');
  if (type === 'notify') config.where ||= 'today';
  if (type === 'wait.event') {
    config.kind = 'email.reply';
    if (Boolean(config.timeoutDays) === Boolean(config.timeoutHours)) bad(where, 'give timeoutDays or timeoutHours, not both.');
  }
  for (const k of NEEDED[type] || []) if (!config[k]) bad(where, `${k} is needed.`);
  if (/[\r\n]/.test(config.subject || '')) bad(where, 'put the subject on one line.');
  return { ...out, config };
};

/** Steps that name another step have to name a real one, or the run would quietly wait for nothing or say nothing. */
function checkLinks(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  steps.forEach((s, i) => {
    if (s.type === 'wait.event' && byId.get(s.config.matchThreadsFrom)?.type !== 'email.send') bad(`Step ${i + 1}`, 'matchThreadsFrom is the id of an email.send step in this recipe.');
    if (s.type === 'email.send' && s.config.replyTo && !['email.send', 'wait.event'].includes(byId.get(s.config.replyTo)?.type)) bad(`Step ${i + 1}`, 'replyTo is the id of an email.send or wait.event step in this recipe.');
    for (const [, id] of JSON.stringify(s.config).matchAll(/\{\{\s*steps\.([\w-]+)/g)) if (!byId.has(id)) bad(`Step ${i + 1}`, `there is no step called ${id}.`);
  });
}

/** Lists whose people are known: chosen when it is run, found by a search step, or kept in a table. Never worked out by AI. */
function peopleFrom(value, recipe, seen = new Set()) {
  const [, root, id, field] = /^\{\{\s*(inputs|steps)\.([\w-]+)(?:\.output\.(items|results))?\s*\}\}$/.exec(String(value ?? '').trim()) || [];
  if (root === 'inputs') return ['contacts', 'contact'].includes(recipe.inputs.find((i) => i.key === id)?.type);
  if (root !== 'steps' || !field || seen.has(id)) return false;
  seen.add(id);
  const s = recipe.steps.find((x) => x.id === id);
  if (['research.find', 'research.web'].includes(s?.type)) return field === 'items';
  const each = s?.type === 'wait.all' ? recipe.steps.find((x) => x.id === s.config.for) : s;
  return each?.type === 'for_each' && (Boolean(each.config.table) || peopleFrom(each.config.items, recipe, seen));
}

/** Who a message goes to is plain before it is ever run: the attached contact, an input, or somebody already saved. */
async function checkRecipient(tx, key, s, recipe) {
  const where = `Step "${s.id}"`;
  const email = canonicalStepType(s.type) === 'email.send';
  const field = email ? 'email' : 'phone';
  const saved = async (value) => {
    if (!typesFor(key).includes('contacts')) bad(where, `this key can't see contacts, so attach the contact and use {{contact.${field}}}, or ask for it with an input.`);
    const known = email
      ? (await tx.query('SELECT 1 FROM contacts WHERE deleted_at IS NULL AND lower(email) = lower($1) LIMIT 1', [value])).rows.length
      : (await tx.query("SELECT phone FROM contacts WHERE deleted_at IS NULL AND phone <> ''")).rows.some((r) => normalizePhone(value) && normalizePhone(r.phone) === normalizePhone(value));
    if (!known) bad(where, `to is not the ${email ? 'email address' : 'phone number'} of a saved contact.`);
  };
  const to = s.config.to;
  if (!to.includes('{{')) await saved(to);
  else {
    const [, from, name] = /^\{\{\s*(contact|inputs)\.(\w+)\s*\}\}$/.exec(to) || [];
    const [, one, part] = /^\{\{\s*(\w+)\.(\w+)\s*\}\}$/.exec(to) || [];
    const [, asked, picked] = /^\{\{\s*steps\.([\w-]+)\.output\.choice\.(?:item\.)?(\w+)\s*\}\}$/.exec(to) || [];
    const each = recipe.steps.find((x) => x.type === 'for_each' && branchSteps(recipe.steps).get(x.id).has(s.id));
    const input = from === 'inputs' ? null : /^\{\{\s*inputs\.(\w+)\.(\w+)\s*\}\}$/.exec(to);
    if (each && one && part && [each.config.as, 'item'].filter(Boolean).includes(one)) {
      if (part !== field && !each.config.table) bad(where, `use {{${one}.${field}}}.`);
      if (!each.config.table && !peopleFrom(each.config.items, recipe)) bad(where, 'the list has to come from an input of type contacts, research.web, research.find or a table.');
    } else if (asked) {
      const question = recipe.steps.find((x) => x.id === asked);
      if (question?.type !== 'ask.choice' || picked !== field || !peopleFrom(question.config.options, recipe)) bad(where, `{{steps.ID.output.choice.${field}}} needs an ask.choice whose options are people: an input of type contacts, or the items of a search or for_each.`);
    } else if (input) {
      if (input[2] !== field || recipe.inputs.find((i) => i.key === input[1])?.type !== 'contact') bad(where, `{{inputs.${input[1]}.${field}}} needs an input of type contact.`);
    } else if (from === 'contact') {
      if (name !== field || recipe.attached_record_type !== 'contact') bad(where, `{{contact.${field}}} needs a contact attached with record_type.`);
    } else if (from === 'inputs') {
      const asked = recipe.inputs.find((i) => i.key === name);
      if (!asked) bad(where, `there is no input called ${name}.`);
      if (asked.default !== undefined && asked.default !== '') await saved(String(asked.default));
    } else bad(where, `to is {{contact.${field}}}, one input, a saved contact, {{item.${field}}} inside a for_each, or {{steps.ID.output.choice.${field}}}.`);
  }
  if (email && s.config.account) {
    const settings = await emailSettings(tx);
    const own = emailAccounts(settings).map((a) => a.address.toLowerCase());
    if (!key.areas.includes('contacts') || !own.includes(senderFor(settings, s.config.account))) bad(where, 'account is one of send_from in recipe_options.');
  }
}

function input(i, n) {
  const where = `Input ${n + 1}`;
  const out = only(where, i, {
    // These would point a run at a record the key may not be able to see.
    key: (w, v) => (/^[A-Za-z][\w]{0,39}$/.test(v) && !/^(record|record_?type|record_?id|property_?id|contact_?id|constructor|prototype)$/i.test(v) ? v : bad(w, 'choose a different key.')),
    label: text(120), type: oneOf('text', 'number', 'date', 'contact', 'contacts'), required: (w, v) => (typeof v === 'boolean' ? v : bad(w, 'use true or false.')),
    default: (w, v) => (typeof v === 'number' ? v : text(500)(w, v)),
  });
  if (!out.key) bad(where, 'key is needed.');
  if (['contact', 'contacts'].includes(out.type) && out.default !== undefined) bad(where, 'the owner chooses contacts when they run it, so give no default.');
  return { label: out.key, type: 'text', ...out };
}

function trigger(t) {
  const out = only('trigger', t, { kind: oneOf('manual', 'schedule'), cron: text(60) });
  if (out.kind !== 'schedule') return { kind: 'manual' };
  if (!out.cron || out.cron.split(/\s+/).length !== 5 || !/^[\d*,/\s]+$/.test(out.cron)) bad('trigger cron', 'use five parts of numbers, *, commas and /, such as 0 9 * * 1.');
  return out;
}

const shape = (r) => ({
  id: r.id, name: r.name, description: r.description, on: false, one_shot: r.is_one_shot, trigger: r.trigger, inputs: r.inputs, steps: r.steps, steps_in_words: recipeInWords(r),
  ...(r.attached_record_type ? { record_type: r.attached_record_type, ...(r.attached_record_id ? { record_id: r.attached_record_id } : {}) } : {}), updated_at: r.updated_at,
});

export async function listBuiltRecipes(tx, key) {
  if (!canBuild(key)) throw forbidden("This key can't build recipes.");
  const { rows } = await tx.query('SELECT * FROM recipes WHERE agent_key_id = $1 ORDER BY updated_at DESC, id LIMIT 50', [key.id]);
  return { records: rows.map(shape), note: 'Only recipes this key built that no person has saved yet. Once someone saves one, it is theirs and leaves this list.' };
}

export async function saveBuiltRecipe(tx, key, { id, name, description, trigger: when, inputs, steps, record_type, record_id, one_shot: once }) {
  if (!canBuild(key)) throw forbidden("This key can't build recipes.");
  const { actor } = accessOfKey(key);
  await checkChangesLeft(tx, actor);
  let before = null;
  if (id !== undefined) {
    before = (await tx.query('SELECT * FROM recipes WHERE id = $1 AND agent_key_id = $2 FOR UPDATE', [id, key.id])).rows[0];
    if (!before) throw notFound('No recipe this key can change has that ID. Once a person saves a recipe, only they can change it.');
  }
  let recipe = {
    name: name === undefined ? before?.name : text(120)('name', name),
    description: description === undefined ? before?.description || '' : text(1000)('description', description),
    trigger: when === undefined ? before?.trigger || { kind: 'manual' } : trigger(when),
    inputs: inputs === undefined ? before?.inputs || [] : inputs.map(input),
    // Checked again even when unchanged: the owner's assistant may have added a step.
    steps: (steps ?? before?.steps ?? []).map((s) => (steps ? s : withoutDefaults(s))).map(step(key)),
    limits: { mayCommit: false, maxSpendGBP: 0 },
    is_example: false, is_one_shot: once ?? before?.is_one_shot ?? false, enabled: false,
    attached_record_type: before?.attached_record_type ?? null, attached_record_id: before?.attached_record_id ?? null,
  };
  if (!recipe.name) throw badRequest('name is needed.');
  if (record_type === undefined && record_id !== undefined) throw badRequest('Give record_type with record_id.');
  if (record_type !== undefined && record_id === undefined) {
    // The kind alone: the owner is asked which one when they run it.
    if (!typesFor(key).includes(RECORDS[record_type])) throw badRequest("record_type: this key can't see that kind of record.");
    recipe.attached_record_type = record_type;
    recipe.attached_record_id = null;
  }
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
  if (recipe.is_one_shot) {
    if (!recipe.attached_record_id) throw badRequest('A one shot needs the record it is for: give record_type and record_id.');
    if (recipe.trigger.kind !== 'manual') throw badRequest('A one shot has a manual trigger.');
    recipe.hidden_after = before?.hidden_after ?? new Date(Date.now() + 90 * 86400000).toISOString();
  } else recipe.hidden_after = null;
  checkLinks(recipe.steps);
  for (const s of recipe.steps) if (MESSAGES.includes(s.type)) await checkRecipient(tx, key, s, recipe);
  // Written from the step each time it is saved, so an approval can't say one thing and send another.
  recipe = autoFixRecipeApprovals(askFirst(recipe));
  if (recipe.steps.length > MAX_STEPS) throw badRequest(`Use up to ${MAX_STEPS} steps, counting the approval added before each email, text and call. This has ${recipe.steps.length}.`);
  const found = validateRecipe(recipe);
  if (!found.valid) throw badRequest(`Fix these and save again: ${found.errors.map((e) => e.message).join(' ')}`);
  if (contactsWithoutAsking(recipe, { emails: true }).length) throw badRequest('Every email, text and call needs an approval before it.');
  const saved = before ? await updateRecipe(tx, before.id, recipe, { actor }) : await createRecipe(tx, recipe, { actor, agentKeyId: key.id });
  return { recipe: shape(saved), note: 'Saved and switched off. It can’t run until the owner opens it in NectarOS › Recipes, checks it and saves it. Tell them that.' };
}
const withoutDefaults = (s) => {
  const { approves: _approves, ...config } = s.config || {};
  return { ...s, config };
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
  if (['approval.ask', 'ask.choice'].includes(canonicalStepType(at.type)) || sr.waiting_for?.approvalId || run.status === 'awaiting_approval') throw forbidden('This is waiting for a person to decide. Only they can answer it.');
  if (!['running', 'waiting'].includes(run.status)) throw conflict(`This run is ${run.status}.`);
  if (!['pending', 'waiting'].includes(sr.status)) throw conflict(`This step is already ${sr.status}.`);
  if (sr.lease_until && new Date(sr.lease_until) > new Date()) throw conflict('This step is running now. Try again in a minute.');
  if (sr.waiting_for?.fanOut || sr.waiting_for?.branchesOf) throw conflict('This step is working through a list. Skip its items instead.');
  if (MESSAGES.includes(canonicalStepType(at.type)) && (sr.status === 'waiting' || sr.defer_reason === 'delivery')) throw conflict('This message or call has already been handed over, so skipping would not stop it.');
  const next = resolveNextStepId(at, 'onSuccess', recipe.steps);
  const ahead = next ? contactsWithoutAsking(recipe, { from: next, emails: true }) : [];
  if (ahead.length) throw forbidden(`Skipping this would lead to an email, text or call ("${recipe.steps.find((s) => s.id === ahead[0])?.name || ahead[0]}") with nobody asked first. Only a person can skip it.`);
  await skipStep(tx, runId, stepRunId, { actor });
  return getRecipeRun(tx, key, { id: runId });
}
