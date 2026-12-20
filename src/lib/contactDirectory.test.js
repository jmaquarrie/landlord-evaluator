import { expect, it } from 'vitest';
import { companyLookup, tradeCounts } from './contactDirectory.js';

it('prefers linked companies and retains missing links without guessing by name', () => {
  const first = {id:'one', name:'Sample'};
  const second = {id:'two', name:'Sample'};
  const lookup = companyLookup([first, second]);
  expect(lookup({company:' SAMPLE  '})).toBe(first);
  expect(lookup({company_id:'two', company:'Sample'})).toBe(second);
  expect(lookup({company_id:'missing',company:'Sample'})).toEqual({id:'missing',name:'Sample'});
  expect(lookup({company:' '})).toBeNull();
});
it('counts contacts once per trade', () => {
  expect([...tradeCounts([{}, {trades:['Plumber','Plumber']}, {trades:['Plumber','Roofer']}])])
    .toEqual([['Plumber',2],['Roofer',1]]);
});
