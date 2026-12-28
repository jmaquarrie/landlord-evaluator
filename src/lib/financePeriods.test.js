import { expect, it } from 'vitest';
import { financePeriods, periodOfKind, presetPeriod } from './financePeriods.js';
it('uses continuous UK tax quarters and calendar months including leap days',()=>{
  const { years,quarters,months } = financePeriods('2024-04-05');
  expect(years[1]).toMatchObject({from:'2023-04-06',to:'2024-04-05'});
  expect(quarters[4]).toMatchObject({from:'2024-01-06',to:'2024-04-05'});
  expect(months[2].to).toBe('2024-02-29');
  for(const list of [years,quarters,months]) list.slice(1).forEach((p,i)=>expect(Date.parse(list[i].from)-Date.parse(p.to)).toBe(86400000));
});
it('keeps the dates in view when the kind of period changes (F-498)',()=>{
  const today='2026-12-24';
  const groups=financePeriods(today);
  const now=groups.years.find(p=>p.label==='2026/27');
  expect(periodOfKind(groups,'quarters',now,today).label).toBe('2026/27 Q3');
  expect(periodOfKind(groups,'months',now,today).key).toBe('2026-12');
  const old=groups.years.find(p=>p.label==='2024/25');
  expect(periodOfKind(groups,'months',old,today).key).toBe('2025-04');
  expect(periodOfKind(groups,'years',groups.months.find(p=>p.key==='2024-08'),today).label).toBe('2024/25');
});
it('turns a choice on a dashboard into dates for the app\'s own reports',()=>{
  const dates = (preset) => { const p = presetPeriod(preset, '2026-11-15', 'x'); return p && [p.from, p.to]; };
  expect(dates('last_7_days')).toEqual(['2026-11-09', '2026-11-15']);
  expect(dates('this_quarter')).toEqual(['2026-10-01', '2026-12-31']);
  expect(dates('this_year')).toEqual(['2026-01-01', '2026-12-31']);
  expect(dates('last_month')).toEqual(['2026-10-01', '2026-10-31']);
  expect(presetPeriod('uk_tax_year', '2026-11-15').key).toBe('2026');
  expect(dates('all_time')).toBeNull();
});
