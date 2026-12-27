// Doing a step once for each person or thing on a list (F-552). Messages choose this with "Who gets it?"
// (recipePeople.js); any other step has it under More options. The engine still reads config.forEach.
const nameOf = (s) => s?.name || s?.label || s?.id;

const STEP_LISTS = {
  'research.find': [['items', 'contact found by']],
  'wait.event': [['noReply', 'person who hasn’t answered']],
};

/** Every list this step could go through: contacts chosen at the start, or found by an earlier step. */
export function repeatChoices(step, earlierSteps = [], inputs = []) {
  const current = step.config?.forEach ?? step.forEach ?? '';
  const choices = [
    { value: '', label: 'Just once' },
    ...inputs.filter((i) => ['contacts', 'timeslots'].includes(i.type)).map((i) => ({ value: `{{inputs.${i.key}}}`, label: `Once for each of ${i.label || i.key}` })),
    ...earlierSteps.flatMap((s) => (STEP_LISTS[s.type] || []).map(([key, words]) => ({
      value: `{{steps.${s.id}.output.${key}}}`,
      label: s.type === 'wait.event' ? `Once for each ${words} (${nameOf(s)})` : `Once for each ${words} “${nameOf(s)}”`,
    }))),
  ];
  // Something set by hand or by an example stays as it is until another choice is picked.
  if (typeof current === 'string' && current && !choices.some((c) => c.value === current)) choices.push({ value: current, label: repeatText(current, earlierSteps) });
  return choices;
}

/** The same choice in a few words, for the step card. */
export function repeatText(value, steps = []) {
  const [, id, key] = String(value).match(/steps\.([\w-]+)\.output\.(\w+)/) || [];
  if (id) {
    const step = steps?.find((s) => s.id === id);
    return key === 'noReply' ? 'once for each person who hasn’t answered' : `once for each result of “${nameOf(step) || id}”`;
  }
  const input = String(value).match(/inputs\.([\w-]+)/)?.[1];
  return input ? `once for each of ${input.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()}` : 'once for each item';
}

const RECIPIENT = { 'email.send': '{{item.email}}', email: '{{item.email}}', 'sms.send': '{{item.phone}}', sms: '{{item.phone}}', 'call.place': '{{item.phone}}', call: '{{item.phone}}' };

/** Set the choice. With nobody chosen yet, the message goes to each person on the list. */
export function withRepeat(step, value) {
  const { forEach: _old, ...config } = step.config || {};
  if (value) config.forEach = value;
  const to = RECIPIENT[step.type];
  if (value && to && !String(config.to || '').trim()) config.to = to;
  if (!value && config.to === to) config.to = '';
  const { forEach: _older, ...rest } = step;
  return { ...rest, config };
}
