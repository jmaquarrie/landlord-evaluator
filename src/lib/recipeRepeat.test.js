import { expect, it } from 'vitest';
import { repeatChoices, repeatText, withRepeat } from './recipeRepeat.js';
import { chooserRows, plainTags } from './oneShotChoices.js';

const find = { id: 'find', type: 'research.find', name: 'Find plumbers', config: {} };
const wait = { id: 'wait', type: 'wait.event', name: 'Wait for quotes', config: {} };

it('offers the lists a step can go through, by name', () => {
  const step = { id: 'mail', type: 'email.send', config: {} };
  expect(repeatChoices(step, [find, wait], [{ key: 'people', type: 'contacts', label: 'People to ask' }, { key: 'job', type: 'text' }]).map((c) => c.label)).toEqual([
    'Once', 'Once for each of People to ask', 'Once for each contact found by “Find plumbers”', 'Once for each person who hasn’t answered (Wait for quotes)',
  ]);
  expect(repeatChoices(step, [])).toHaveLength(1);
});

it('keeps a list set by hand', () => {
  const step = { type: 'email.send', config: { forEach: '{{steps.other.output.rows}}' } };
  expect(repeatChoices(step, []).at(-1).value).toBe('{{steps.other.output.rows}}');
  expect(repeatText('{{inputs.potentialBuyers}}')).toBe('once for each of potential buyers');
});

it('sends to each person on the list unless someone is already chosen', () => {
  const list = '{{steps.find.output.items}}';
  const step = withRepeat({ type: 'email.send', config: {} }, list);
  expect(step.config).toEqual({ forEach: list, to: '{{item.email}}' });
  expect(withRepeat(step, '').config).toEqual({ to: '' });
  expect(withRepeat({ type: 'email.send', config: { to: '{{contact.email}}' } }, list).config.to).toBe('{{contact.email}}');
});

it('lists recipes that suit the record, yours first', () => {
  const mine = [{ id: 'a', name: 'Chase a quote', enabled: true, steps: [] }, { id: 'b', name: 'Off', enabled: false }, { id: 'c', name: 'For deals', enabled: true, attached_record_type: 'deal' }];
  const market = [{ key: 'm', name: 'Arrange a repair', description: 'Asks three trades', target: 'task', group: 'Repairs', steps: [{ name: 'Find trades' }] }];
  expect(chooserRows({ mine, market, type: 'task' }).map((r) => r.key)).toEqual(['a', 'm']);
  expect(chooserRows({ mine, market, type: 'task', search: 'trades repair' }).map((r) => r.key)).toEqual(['m']);
  expect(chooserRows({ mine, market, where: 'mine' }).map((r) => r.key)).toEqual(['a', 'c']);
});

it('puts tags into words', () => {
  expect(plainTags('To: {{item.email}}, {{record.name}}', { name: 'Sample contact' })).toBe('To: the email, Sample contact');
});
