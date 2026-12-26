// "Who gets it?" on an email, text or call. One choice sets both the address and whether everyone on a list gets
// their own, so nobody has to know about loops. The engine still reads config.to and config.forEach.
import { canonicalType } from './recipeTypes.js';
import { listAround } from './recipeLists.js';
import { describeDetail, plainDetails, stepName } from './recipeDetails.js';

const FIELD = { 'email.send': 'email', 'sms.send': 'phone', 'call.place': 'phone' };
export const sendsTo = (step) => FIELD[canonicalType(step?.type)];
const tag = (path) => `{{${path}}}`;
const tidy = (text) => String(text || '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, '{{$1}}').trim();
const listOf = (step) => step?.config?.forEach ?? step?.forEach ?? '';

const OWN = {
  contact: { label: 'The contact this is for', path: 'contact' },
  company: { label: 'The company this is for', path: 'company' },
  deal: { label: 'The agent selling it', path: 'deal', email: 'agentEmail', phone: 'agentPhone', name: 'agentName' },
  email: { label: 'Whoever sent the email', path: 'email', email: 'from_address', name: 'from_name' },
};

/** Everyone this step could go to: [{ key, label, to, forEach, name }]. `name` is who a caller asks for. */
export function peopleChoices(step, earlier = [], inputs = [], recordType = null, steps = earlier) {
  const field = sendsTo(step);
  if (!field) return [];
  const type = recordType ? String(recordType).replaceAll('-', '_') : '';
  const kind = (s) => canonicalType(s.type);
  const searches = earlier.filter((s) => ['research.find', 'research.web'].includes(kind(s)));
  const each = (key, label, list) => ({ key, label, to: tag(`item.${field}`), name: tag('item.name'), forEach: tag(list) });
  const own = OWN[type];
  const choices = [];
  const around = step.id ? listAround(steps, step.id) : null;
  if (around) choices.push({ key: 'each', label: `Each person in “${stepName(around)}”`, to: tag(`item.${field}`), name: tag('item.name'), forEach: '' });
  if (own && !(type === 'email' && field === 'phone')) choices.push({ key: 'record', label: own.label, to: tag(`${own.path}.${own[field] || field}`), name: tag(`${own.path}.${own.name || 'name'}`), forEach: '' });
  // With no contact attached, an email to "the contact" goes to everyone a search found, so it isn't offered beside one.
  else if (!searches.length || type === 'email') choices.push({ key: 'person', label: 'The person chosen at the start', to: tag(`contact.${field}`), name: tag('contact.name'), forEach: '' });
  for (const s of searches) choices.push(each(`found:${s.id}`, `Everyone found by “${stepName(s)}”`, `steps.${s.id}.output.items`));
  for (const s of earlier.filter((x) => kind(x) === 'wait.event' && (!x.config?.kind || x.config.kind === 'email.reply'))) choices.push(each(`quiet:${s.id}`, `Everyone who hasn’t replied (${stepName(s)})`, `steps.${s.id}.output.noReply`));
  for (const s of earlier.filter((x) => kind(x) === 'approval.ask' && (x.config?.choicesFrom || x.config?.options?.some((o) => o && typeof o === 'object')))) {
    choices.push({ key: `picked:${s.id}`, label: `The one I pick in “${stepName(s)}”`, to: tag(`steps.${s.id}.output.selected.${field}`), name: tag(`steps.${s.id}.output.selected.name`), forEach: '' });
  }
  for (const s of earlier.filter((x) => kind(x) === 'ask.choice' && typeof x.config?.options === 'string' && x.config.options)) {
    choices.push({ key: `picked:${s.id}`, label: `The one I pick in “${stepName(s)}”`, to: tag(`steps.${s.id}.output.choice.${field}`), name: tag(`steps.${s.id}.output.choice.name`), forEach: '' });
  }
  if (field === 'email') choices.push({ key: 'me', label: 'Me', to: tag('owner.email'), name: tag('owner.name'), forEach: '' });
  for (const i of inputs) {
    const label = i.label || describeDetail(`inputs.${i.key}`);
    if (i.type === 'contacts') choices.push(each(`list:${i.key}`, `Everyone in “${label}”`, `inputs.${i.key}`));
    else if (i.type === 'contact') choices.push({ key: `answer:${i.key}`, label: `“${label}”`, to: tag(`inputs.${i.key}.${field}`), name: tag(`inputs.${i.key}.name`), forEach: '' });
    else if (i.type === field || new RegExp(field === 'email' ? 'e-?mail' : 'phone|mobile|number to call', 'i').test(`${i.key} ${i.label || ''}`)) choices.push({ key: `answer:${i.key}`, label: `The answer to “${label}”`, to: tag(`inputs.${i.key}`), name: '', forEach: '' });
  }
  return choices;
}

/** Which choice the saved step matches. 'other' when it was typed in or set another way; that is kept as it is. */
export function chosenPerson(step, choices, earlier = []) {
  const field = sendsTo(step);
  const to = tidy(step.config?.to);
  const list = tidy(listOf(step));
  // An empty box in a list step means the person on the list, as the engine reads it.
  const same = choices.find((c) => tidy(c.forEach) === list && (c.to === to || (list && !to)));
  if (same) return same.key;
  const searches = earlier.filter((s) => canonicalType(s.type) === 'research.find');
  if (!list && field === 'email' && searches.length === 1 && ['{{item.email}}', '{{contact.email}}'].includes(to)) return choices.find((c) => c.key === `found:${searches[0].id}`)?.key || 'other';
  return 'other';
}

/** The step, now going to this choice. */
export function withPerson(step, choice) {
  const { forEach: _list, ...config } = step.config || {};
  const { forEach: _older, ...rest } = step;
  const next = { ...config, to: choice?.to || '' };
  if (choice?.forEach) next.forEach = choice.forEach;
  if (canonicalType(step.type) === 'call.place') next.contactName = choice?.name || '';
  return { ...rest, config: next };
}

/** Who a new step should go to: whoever the last search found, else the person the recipe is for. */
export function firstChoice(step, earlier, inputs, recordType, steps = earlier) {
  const choices = peopleChoices(step, earlier, inputs, recordType, steps);
  return choices.find((c) => c.key === 'each') || choices.filter((c) => c.key.startsWith('found:')).at(-1) || choices[0] || null;
}

/** Who gets it, for the step card. */
export function peopleText(step, steps = [], { inputs = [], recordType = null } = {}) {
  const at = steps.findIndex((s) => s.id === step.id);
  const earlier = at > 0 ? steps.slice(0, at) : [];
  const type = recordType || tidy(step.config?.to).match(/^\{\{(contact|company|deal|email)\./)?.[1] || null;
  const choices = peopleChoices(step, earlier, inputs, type, steps);
  const key = chosenPerson(step, choices, earlier);
  const found = choices.find((c) => c.key === key);
  const text = found ? found.label : plainDetails(step.config?.to, { steps, inputs });
  return text ? text.replace(/^(The|Everyone|Each|Whoever|Me)\b/, (w) => w.toLowerCase()) : '';
}
