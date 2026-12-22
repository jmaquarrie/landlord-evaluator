import { expect, it } from 'vitest';
import { recordTags, withRecordTags } from './recipeTags.js';

const find = { type: 'research.find' };

it('names tags after the attached record (F-309)', () => {
  expect(recordTags('contact')).toEqual(['{{contact.name}}', '{{contact.email}}', '{{contact.phone}}', '{{contact.company}}', '{{property.address}}']);
  expect(recordTags('company')).toContain('{{company.phone}}');
  expect(recordTags('company').join()).not.toMatch(/item|contact/);
  expect(recordTags('rent-comparable')).toContain('{{rent_comparable.name}}');
});

it('keeps item for each person found when a contact is attached too', () => {
  expect(recordTags('contact', [find])).toEqual(expect.arrayContaining(['{{contact.name}}', '{{item.name}}']));
  expect(recordTags('property', [find])).toContain('{{contact.email}}');
  expect(recordTags(null)).toContain('{{contact.name}}');
});

it('starts a new step with the right recipient', () => {
  const config = { to: '{{contact.email}}', count: 3 };
  expect(withRecordTags(config, 'contact')).toEqual(config);
  expect(withRecordTags(config, 'company').to).toBe('{{company.email}}');
  expect(withRecordTags(config, 'deal').to).toBe('{{deal.agentEmail}}');
  expect(withRecordTags(config, 'contact', [find]).to).toBe('{{item.email}}');
  expect(withRecordTags(config, 'property', [find]).to).toBe('{{contact.email}}');
});
