// The details a recipe can fill in by itself, in everyday words. A recipe still stores {{contact.email}},
// which the engine, the Marketplace and outside agents all read. People see and pick "Contact’s email".
import { recordTagFields } from './recipeTags.js';
import { listAround } from './recipeLists.js';
import { canonicalType } from './recipeTypes.js';

export const TAG = /\{\{\s*([^{}]+?)\s*\}\}/g;
const words = (key) => String(key ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());
export const stepName = (step) => step?.name || step?.label || words(step?.id) || 'a step';

const FIELD_WORDS = {
  from_name: 'sender’s name', from_address: 'sender’s email', from_number: 'caller’s number', to_number: 'number called', agentName: 'agent’s name', agentEmail: 'agent’s email',
  agentPhone: 'agent’s phone number', phone: 'phone number', due_on: 'due date', listingUrl: 'link to the advert', beds: 'number of bedrooms', price: 'asking price', summary: 'summary',
};
const fieldWords = (key) => FIELD_WORDS[key] || words(String(key).replace(/(.)(_id|Id)$/, '$1'));

// What each step leaves behind for the steps after it: [part of the output, in words].
const RESULTS = {
  'research.find': [['items', 'everyone found'], ['count', 'how many were found']],
  'research.web': [['items', 'everyone found'], ['count', 'how many were found']],
  for_each: [['items', 'everyone in the list'], ['summary', 'who has replied']],
  'wait.all': [['items', 'everyone in the list'], ['summary', 'who has replied'], ['missing', 'people who haven’t answered']],
  'ask.choice': [['choice.name', 'name of the one you picked'], ['choice.email', 'email of the one you picked'], ['choice.phone', 'phone number of the one you picked'], ['label', 'what you picked'], ['text', 'what you typed']],
  'call.place': [['summary', 'what was said'], ['priceGBP', 'price they gave'], ['startAt', 'date and time agreed'], ['availability', 'when they are free']],
  'wait.event': [['reply.body', 'their reply'], ['reply.subject', 'subject of their reply'], ['reply.summary', 'what was said on the call'], ['noReply', 'people who haven’t answered']],
  'approval.ask': [['choice', 'your answer'], ['selected.name', 'name of the one you picked']],
  'ai.decide': [['summary', 'the answer']],
  'data.read': [['value', 'what was found']],
  'data.process': [['value', 'the result']],
  'calendar.add': [['event.start_at', 'date and time']],
  log: [['text', 'the note']],
};
const RESULT_WORDS = Object.fromEntries([...Object.values(RESULTS).flat(), ['which', 'how it ended'], ['rows', 'the list'], ['booked', 'whether it was booked'], ['reply.from', 'who replied'],
  ['selected.email', 'email of the one you picked'], ['selected.phone', 'phone number of the one you picked'], ['selected.priceGBP', 'price of the one you picked'], ['withinLimits', 'whether it is within budget'], ['needsOwner', 'whether it needs you'], ['output', 'the result']]);
RESULT_WORDS.summary = 'summary';

function resultWords(step, path) {
  const own = (RESULTS[canonicalType(step?.type)] || []).find(([key]) => key === path)?.[1];
  if (own) return own;
  if (RESULT_WORDS[path]) return RESULT_WORDS[path];
  const last = path.replace(/^value\./, '');
  return last ? fieldWords(last.split('.').at(-1)) : 'the result';
}

const ALONE = { 'owner.name': 'My name', 'josh.name': 'My name', now: 'Today’s date and time', 'lastCall.summary': 'Last call: what was said', 'lastCall.actionItems': 'Last call: things to do', 'lastCall.at': 'Last call: when it was',
  'run.id': 'This run’s number' };

/**
 * One detail in words: 'contact.email' is "Contact’s email".
 * @param {{ steps?: object[], inputs?: object[] }} [recipe] for the names of its steps and questions
 */
export function describeDetail(path, { steps = [], inputs = [], tables = [] } = {}) {
  const clean = String(path || '').trim();
  if (ALONE[clean]) return ALONE[clean];
  const [root, ...rest] = clean.split('.');
  if (root === 'tables') {
    const used = steps.find((s) => s.config?.tableId === rest[0] || s.config?.saveTo === rest[0]);
    const name = tables.find((t) => t.id === rest[0])?.name || (used?.config.saveTo === rest[0] ? used.config.saveToName : used?.config.tableName) || 'Your table';
    return `${name}: ${rest[1] === 'run' ? 'what this recipe added' : 'every row'}`;
  }
  if (root === 'steps') {
    const [id, , ...output] = rest;
    const step = steps.find((s) => s.id === id);
    return `${step ? stepName(step) : capital(words(id))}: ${resultWords(step, output.join('.') || 'output')}`;
  }
  if (root === 'inputs') {
    const question = inputs.find((i) => i.key === rest[0]);
    const name = question?.label || capital(words(rest[0]));
    return rest.length > 1 ? `${name}: ${fieldWords(rest.at(-1))}` : name;
  }
  if (root === 'item') return rest.length ? `Their ${fieldWords(rest.at(-1))}` : 'This person';
  // The simple builder names its details without a dot: name, record_address, custom_budget.
  if (!rest.length) {
    if (clean === 'record_last_call') return 'What was said on the last call';
    if (['name', 'email', 'phone'].includes(clean)) return `Their ${fieldWords(clean)}`;
    return capital(words(clean.replace(/^(record|custom)_/, '')));
  }
  return `${root === 'record' ? 'The record' : capital(words(root))}’s ${fieldWords(rest.at(-1))}`;
}

/** Text with every {{tag}} in words, for reading. `name` stands in for the record’s own name where it is known. */
export function plainDetails(text, recipe, name) {
  return String(text ?? '').replace(TAG, (_, path) => (name && /^(record|contact|property|deal|company|project|task|inputs)\.(name|address|title)$/.test(path) ? name : describeDetail(path, recipe)));
}

const option = (path, recipe) => ({ tag: `{{${path}}}`, label: describeDetail(path, recipe) });
const RECORD_NAMES = { contact: 'This contact', company: 'This company', property: 'This property', deal: 'This deal', project: 'This project', task: 'This task', email: 'This email', call: 'This call' };

/** A step's name with any details in it named, for a sentence or a menu. */
export const plainName = (step, steps = []) => plainDetails(stepName(step), { steps });

/** Does this step run once for each person on a list? Then “their” name and email make sense in it. */
export function goesToMany(step, earlier = []) {
  if (step?.config?.forEach || step?.forEach) return true;
  return canonicalType(step?.type) === 'email.send' && /^\{\{\s*(item|contact)\.email\s*\}\}$/.test(step.config?.to || '')
    && earlier.filter((s) => canonicalType(s.type) === 'research.find').length === 1;
}

/** Leaves out results a step can't have, such as a subject line on a text. */
function fits(step, kind, key) {
  const cfg = step.config || {};
  if (kind === 'ask.choice') return key === 'text' ? cfg.allowText === true : Boolean(cfg.options?.length) && (typeof cfg.options === 'string' || key === 'label');
  if (kind === 'approval.ask') return key === 'choice' || Boolean(cfg.choicesFrom || cfg.options?.some((o) => o && typeof o === 'object'));
  if (kind !== 'wait.event') return true;
  if (String(cfg.kind || '').startsWith('result.')) return false;
  if (cfg.kind === 'call.completed') return key === 'reply.summary';
  return cfg.kind === 'sms.inbound' ? key === 'reply.body' : key !== 'reply.summary';
}

/** Everything a step can fill in by itself, in short named groups: [{ name, options: [{ tag, label }] }]. */
export function detailGroups({ step = null, earlier = [], inputs = [], recordType = null, steps = earlier, tables = [] } = {}) {
  const recipe = { steps, inputs, tables };
  const type = recordType ? String(recordType).replaceAll('-', '_') : '';
  const around = step?.id ? listAround(steps, step.id) : null;
  const many = goesToMany(step, earlier) || Boolean(around);
  // A whole list reads as code in a message, so only the steps that work on lists offer one.
  const lists = String(canonicalType(step?.type)).startsWith('data.');
  const groups = [];
  const add = (name, paths) => { if (paths.length) groups.push({ name, options: paths.map((p) => option(p, recipe)) }); };
  if (many) add('Each person', ['item.name', 'item.email', 'item.phone', 'item.company']);
  if (type) add(RECORD_NAMES[type] || `This ${words(type)}`, (recordTagFields(type).length ? recordTagFields(type) : ['name']).map((f) => `${type}.${f}`));
  if (!many && !['contact', 'company', 'email', 'deal'].includes(type)) add('The person', ['contact.name', 'contact.email', 'contact.phone']);
  if (type !== 'property') add('Property', ['property.address']);
  add('Answers to your questions', inputs.filter((i) => lists || !['contacts', 'timeslots'].includes(i.type)).flatMap((i) => (i.type === 'contact' ? ['name', 'email', 'phone'].map((f) => `inputs.${i.key}.${f}`) : [`inputs.${i.key}`])));
  add('From earlier steps', earlier.flatMap((s) => {
    const kind = canonicalType(s.type);
    const asked = kind === 'ai.decide' && s.config?.schema && typeof s.config.schema === 'object' ? Object.keys(s.config.schema) : [];
    const found = (RESULTS[kind] || []).map(([key]) => key).filter((key) => fits(s, kind, key) && (lists || !['items', 'noReply', 'missing'].includes(key)));
    return [...new Set([...asked, ...found])].map((key) => `steps.${s.id}.output.${key}`);
  }));
  const filled = new Set(earlier.flatMap((s) => [s.config?.saveTo, s.config?.tableId]).filter(Boolean));
  add('Tables', [...[...filled].map((id) => `tables.${id}.run`), ...tables.map((t) => `tables.${t.id}.all`)]);
  add('Last call', ['lastCall.summary', 'lastCall.actionItems', 'lastCall.at']);
  add('Me and today', ['owner.name', 'now']);
  return groups;
}

/** An exact check, such as `steps.wait.output.which == 'timeout'`, as a sentence. */
export function plainCheck(expression, recipe) {
  let text = String(expression || '').trim();
  text = text.replace(/steps\.([\w-]+)\.output\.which\s*(==|!=)=?\s*['"](timeout|event)['"]/g, (_, id, op, value) => {
    const step = recipe?.steps?.find((s) => s.id === id);
    return `“${step ? stepName(step) : words(id)}” ${(value === 'timeout') === (op === '==') ? 'ran out of time' : 'got an answer'}`;
  });
  const pieces = text.split(/(“[^”]*”(?: ran out of time| got an answer)|'[^']*'|"[^"]*")/);
  return pieces.map((piece, i) => {
    if (i % 2) return /^['"]/.test(piece) ? `“${piece.slice(1, -1)}”` : piece;
    return piece
      .replace(/!\s*([a-z_]\w*(?:\.[\w-]+)+)/gi, (_, path) => `there is no ${lower(path, recipe)}`)
      .replace(/(^|[^\w.-])((?:inputs|steps|contact|property|deal|company|project|task|record|item|lastCall|email|call|owner)(?:\.[\w-]+)+)(\s*(?:[=!<>]=?=?))?/g, (_, before, path, op) => {
        const size = path.endsWith('.length');
        const name = lower(size ? path.slice(0, -7) : path, recipe);
        return `${before}${op ? '' : 'there is '}${size ? 'the number of ' : ''}${name}${op || ''}`;
      })
      .replace(/\s*(?:===?)\s*true\b/g, ' is yes').replace(/\s*(?:===?)\s*false\b/g, ' is no')
      .replace(/\s*!==?\s*/g, ' is not ').replace(/\s*===?\s*/g, ' is ')
      .replace(/\s*>=\s*/g, ' is at least ').replace(/\s*<=\s*/g, ' is at most ').replace(/\s*>\s*/g, ' is more than ').replace(/\s*<\s*/g, ' is less than ')
      .replace(/\s*&&\s*/g, ' and ').replace(/\s*\|\|\s*/g, ' or ');
  }).join('').replace(/\s+/g, ' ').trim();
}
const lower = (path, recipe) => (/^(steps|inputs)\./.test(path) ? `“${describeDetail(path, recipe)}”` : describeDetail(path, recipe).replace(/^./, (c) => c.toLowerCase()));
