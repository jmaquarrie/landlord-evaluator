import { expect, it } from 'vitest';
import { financePeriods } from './financePeriods.js';
it('uses continuous UK tax quarters and calendar months including leap days',()=>{
  const { years,quarters,months } = financePeriods('2024-04-05');
  expect(years[1]).toMatchObject({from:'2023-04-06',to:'2024-04-05'});
  expect(quarters[4]).toMatchObject({from:'2024-01-06',to:'2024-04-05'});
  expect(months[2].to).toBe('2024-02-29');
  for(const list of [years,quarters,months]) list.slice(1).forEach((p,i)=>expect(Date.parse(list[i].from)-Date.parse(p.to)).toBe(86400000));
});
