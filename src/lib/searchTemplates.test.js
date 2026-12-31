import { expect, it } from 'vitest';
import { renderSites, suggestSnippets } from './searchTemplates.js';

it('suggests snippets without changing a portal identifier', () => {
  expect(suggestSnippets('https://homes.test/321/2bed/1-bath?maxPrice=140000&region=123')).toBe(
    'https://homes.test/321/{beds}bed/{baths}-bath?maxPrice={maxPrice}&region=123',
  );
});
it('encodes user values, handles portal locations and fails closed on missing values', () => {
  const t = { pattern: 'https://homes.test/{locationId}?q={keywords}', locations: { Blackpool: 'region:3' } };
  expect(renderSites(t, { location: 'blackpool', keywords: 'A & B' })).toEqual([
    'https://homes.test/region%3A3?q=A%20%26%20B',
  ]);
  expect(() => renderSites(t, { location: 'Other' })).toThrow(/locationId/);
  expect(() => renderSites({ pattern: 'https://{location}/' }, {})).toThrow();
});
