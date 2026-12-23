import { expect, it } from 'vitest';
import { pageOf, rememberSearch, searchFor } from './lastSearch.js';

it('keeps a search on the record it opened and forgets it anywhere else (F-411)', () => {
  expect(pageOf('#/project/p1?task=t1')).toBe('project/p1');
  const search = { query: 'gas', types: ['tasks'] };
  rememberSearch(search, '/property/a');
  expect(searchFor('#/property/a')).toEqual(search);
  expect(searchFor('#/property/a/compliance')).toEqual(search);
  expect(searchFor('#/email')).toBeNull();
  expect(searchFor('#/property/a')).toBeNull();
});
