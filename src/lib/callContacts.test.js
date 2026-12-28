import { expect, it } from 'vitest';
import { matchCallContacts } from './callContacts.js';

const people = [
  { name: 'Ana Sample', company: 'Sample Lettings', kind: 'Letting agent', phone: '+44 7700 900123' },
  { name: 'Ben Example', company: 'Example Plumbing', kind: 'Tradesperson', phone: '' },
  { name: 'Cara Sample', kind: 'Tradesperson', phone: '07700 900456' },
];
const names = (q) => matchCallContacts(people, q).map((c) => c.name.split(' ')[0]);

it('finds people by name, company or type, with those you can ring first', () => {
  expect(names({})).toEqual(['Ana', 'Cara', 'Ben']);
  expect(names({ text: 'sample' })).toEqual(['Ana', 'Cara']);
  expect(names({ text: 'lettings ana' })).toEqual(['Ana']);
  expect(names({ kind: 'Tradesperson' })).toEqual(['Cara', 'Ben']);
  expect(names({ text: 'nobody' })).toEqual([]);
});

it('finds a number however it was written', () => {
  for (const text of ['07700 900123', '+447700900123', '0044 7700 900 123', '900123']) expect(names({ text })).toEqual(['Ana']);
  expect(names({ text: '07700 9' })).toEqual(['Ana', 'Cara']);
  expect(names({ text: '01632 960001' })).toEqual([]);
});
