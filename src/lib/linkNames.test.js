import { expect, it } from 'vitest';
import { linkNames, nameFinder } from './linkNames.js';

const records = [
  { type: 'property', id: 'p1', name: '12 Sample Street' },
  { type: 'project', id: 'j1', name: '12 Sample Street refurb' },
  { type: 'recipe', id: 'r 1', name: 'Rent chaser' },
  { type: 'project', id: 'j2', name: 'Maintenance' },
  { type: 'contact', id: 'c1', name: 'Sam Agent' },
  { type: 'contact', id: 'c2', name: 'Sam Agent' },
  { type: 'company', id: 'co', name: 'Acme (UK) Ltd' },
];
const links = (text) => linkNames(text, nameFinder(records)).filter((p) => p.href);

it('links the longest name, once, to its own page', () => {
  expect(linkNames('12 Sample Street refurb is late. 12 Sample Street refurb needs a date.', nameFinder(records)))
    .toEqual([{ text: '12 Sample Street refurb', href: '#/project/j1' }, ' is late. 12 Sample Street refurb needs a date.']);
  expect(links('Rent chaser ran at 12 Sample Street for Acme (UK) Ltd.').map((l) => l.href)).toEqual(['#/recipes/r%201', '#/property/p1', '#/company/co']);
});

it('leaves ordinary words, part words and names two records share', () => {
  expect(links('Maintenance costs rose. Sam Agent called about 112 Sample Streets.')).toEqual([]);
  expect(linkNames('Nothing here', null)).toEqual(['Nothing here']);
  expect(linkNames('', nameFinder(records))).toEqual(['']);
});
