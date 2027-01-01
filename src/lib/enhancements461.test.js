import { describe, expect, it } from 'vitest';
import { isOpenDeal } from './dealRetention.js';
import { emailAfter } from './emailView.js';
import { dealScoreParts } from './finance/deal.js';
import { hiddenReports, withReport } from './projectReports.js';
import { logText } from './researchLog.js';
import { isAuction } from './signals.js';

describe('after archiving the open email', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  it('goes to the next one, then the one above, then nothing', () => {
    expect(emailAfter(rows, 'b', ['b'])).toBe('c');
    expect(emailAfter(rows, 'b', ['b', 'c'])).toBe('d');
    expect(emailAfter(rows, 'd', ['d', 'c'])).toBe('b');
    expect(emailAfter(rows, 'a', ['a', 'b', 'c', 'd'])).toBeNull();
    expect(emailAfter([], 'a', ['a'])).toBeNull();
    expect(emailAfter(rows, 'elsewhere', ['elsewhere'])).toBe('a');
  });
});

describe('hiding project reports one by one (F-466)', () => {
  it('reads the old switches and keeps the rest of the project', () => {
    expect(hiddenReports({ hideBudget: true })).toEqual(['budget', 'lines']);
    expect(withReport({ hideBudget: true, note: 'x' }, 'lines', true)).toEqual({ note: 'x', hiddenReports: ['budget'] });
    expect(withReport({}, 'review', false)).toEqual({ hiddenReports: ['review'] });
    expect(hiddenReports({ hiddenReports: [], hideReview: true })).toEqual([]);
  });
});

describe('opportunities and deals', () => {
  it('counts deals past Lead that are not closed (F-467)', () => {
    expect([undefined, 'Lead', 'Viewing', 'Dead'].map((stage) => isOpenDeal({ stage }, { Dead: { closed: true } }))).toEqual([false, false, true, false]);
  });
  it('flags auctions from the agent, the words or the site (F-468)', () => {
    expect(isAuction({ auction: true })).toBe(true);
    expect(isAuction({ quote: 'For sale by modern method of auction' })).toBe(true);
    expect(isAuction({ website: 'https://sampleauctions.test' })).toBe(true);
    expect(isAuction({ quote: 'Not for auction. Freehold house' })).toBe(false);
    expect(isAuction({ address: '12 Sample Street' })).toBe(false);
  });
  it('explains the deal score with parts that add up to 100 (F-470)', () => {
    const parts = dealScoreParts({ brr: { cashIn: 50000, moneyLeftIn: 0, icrCover: 1.7 }, monthly: 400, target: 0, ceilingStatus: 'within' });
    expect(parts.reduce((n, p) => n + p.points, 0)).toBe(100);
    expect(parts.every((p) => p.good)).toBe(true);
    expect(dealScoreParts({ brr: { cashIn: 50000, moneyLeftIn: 40000, icrCover: 1 }, monthly: 10, target: 0, ceilingStatus: 'over' }).some((p) => p.good)).toBe(false);
  });
});

it('writes a search log as plain text (F-458)', () => {
  const text = logText({ id: 'r1', search: 'Sample', status: 'failed', trigger: 'manual', version: 1, started_at: 'then', report: { error: 'No gateway' },
    log: [{ at: 't', level: 'info', text: 'Asked', times: 3 }, { at: 't', level: 'error', text: 'Failed', more: ['ECONNREFUSED'] }] });
  expect(text).toContain('error: No gateway');
  expect(text).toContain('Asked (3 times)');
  expect(text).toContain('    ECONNREFUSED');
});

it('includes rejection reasons from completed sites in a partial search log', () => {
  const text = logText({status:'partial',report:{sites:[
    {site:'rightmove',error:'Timeout',diagnostic:{phase:'timeout'}},
    {site:'zoopla',checked:1,filtered:1,reasons:{'missing:distance':1,beds:1}},
  ]}});
  expect(text).toContain('rightmove: Timeout');
  expect(text).toContain('zoopla: 1 read, 1 filtered out');
  expect(text).toContain('Missing Distance from postcode');
  expect(text).toContain('Bedrooms');
});
