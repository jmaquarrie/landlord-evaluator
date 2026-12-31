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

it('keeps a portal hash route after path snippets', () => {
  const pattern = 'https://www.entwistlegreen.co.uk/lancashire/{postcode}/sales/tag-house/from-{minBeds}-bed/up-to-{maxBeds}-bed/up-to-{maxPrice}/within-{radius}-miles#/';
  expect(renderSites({pattern}, {postcode:'pr1',rules:{beds:{min:2,max:4},askingPrice:{max:150000},distance:{max:5}}})[0])
    .toBe('https://www.entwistlegreen.co.uk/lancashire/PR1/sales/tag-house/from-2-bed/up-to-4-bed/up-to-150000/within-5-miles#/');
});
