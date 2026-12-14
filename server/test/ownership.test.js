import { describe, expect, it } from 'vitest';
import { incomeTaxSplit, lookThrough, sharesAt, splitAmount, validateShares } from '../src/domain/ownership.js';
import { scheduleTemplate } from '../src/domain/projects.js';
import { validateCustom } from '../src/domain/customFields.js';

const wife95 = [
  { person_id: 'wife', share: 0.95, effective_from: '2020-01-01', effective_to: null, form17_signed_on: null },
  { person_id: 'josh', share: 0.05, effective_from: '2020-01-01', effective_to: null, form17_signed_on: null },
];
const joint = { kind: 'joint', married_couple: true };

describe('ownership', () => {
  it('finds shares in force on a date', () => {
    const rows = [
      { person_id: 'a', share: 1, effective_from: '2020-01-01', effective_to: '2023-12-31' },
      { person_id: 'a', share: 0.5, effective_from: '2024-01-01', effective_to: null },
      { person_id: 'b', share: 0.5, effective_from: '2024-01-01', effective_to: null },
    ];
    expect(sharesAt(rows, '2023-06-01')).toHaveLength(1);
    expect(sharesAt(rows, '2024-06-01')).toHaveLength(2);
    expect(validateShares(rows, '2024-06-01')).toEqual([]);
    expect(validateShares(rows.slice(1, 2), '2024-06-01')[0]).toMatch(/50.00%/);
  });

  it('splits a married couple 50/50 for income tax without a Form 17', () => {
    const split = incomeTaxSplit(joint, wife95, '2026-06-01');
    expect(split.map((s) => s.share)).toEqual([0.5, 0.5]);
    expect(split[0].basis).toBe('married_50_50');
    // ...but the economic look-through is still 95/5
    expect(lookThrough(wife95, '2026-06-01').map((s) => s.share)).toEqual([0.95, 0.05]);
  });

  it('uses beneficial shares once a Form 17 is in place, from its date', () => {
    const withForm17 = wife95.map((s) => ({ ...s, form17_signed_on: '2025-05-01' }));
    expect(incomeTaxSplit(joint, withForm17, '2025-04-30').map((s) => s.share)).toEqual([0.5, 0.5]);
    expect(incomeTaxSplit(joint, withForm17, '2025-05-01').map((s) => s.share)).toEqual([0.95, 0.05]);
  });

  it('keeps company income in the company', () => {
    const shares = [
      { person_id: 'josh', share: 0.5, effective_from: '2022-01-01' },
      { person_id: 'wife', share: 0.5, effective_from: '2022-01-01' },
    ];
    expect(incomeTaxSplit({ kind: 'ltd_company' }, shares, '2026-01-01')).toEqual([]);
    expect(lookThrough(shares, '2026-01-01')).toHaveLength(2);
  });

  it('splits money to the penny', () => {
    const parts = splitAmount(100.01, [{ person_id: 'a', share: 0.95 }, { person_id: 'b', share: 0.05 }]);
    expect(parts.reduce((t, p) => t + p.amount, 0)).toBeCloseTo(100.01, 10);
    expect(parts[1].amount).toBe(5);
  });
});

describe('project templates', () => {
  it('dates tasks from their dependencies', () => {
    const tasks = scheduleTemplate({
      stages: [{ name: 'S', tasks: [
        { key: 'a', name: 'A', offsetDays: 2 },
        { key: 'b', name: 'B', offsetDays: 10 },
        { key: 'c', name: 'C', dependsOn: ['a', 'b'], offsetDays: 3 },
      ] }],
    }, '2026-01-01');
    expect(tasks.map((t) => t.dueOn)).toEqual(['2026-01-03', '2026-01-11', '2026-01-14']);
  });

  it('rejects loops and unknown dependencies', () => {
    expect(() => scheduleTemplate({ stages: [{ name: 'S', tasks: [{ key: 'a', dependsOn: ['b'] }, { key: 'b', dependsOn: ['a'] }] }] }, '2026-01-01')).toThrow(/loop/);
    expect(() => scheduleTemplate({ stages: [{ name: 'S', tasks: [{ key: 'a', dependsOn: ['x'] }] }] }, '2026-01-01')).toThrow(/unknown/);
  });
});

describe('custom fields', () => {
  const defs = [
    { key: 'gas_due', type: 'date', required: true },
    { key: 'rating', type: 'select', options: ['A', 'B'] },
    { key: 'old', type: 'text', archived: true },
  ];
  it('accepts valid values and enforces required on create', () => {
    expect(validateCustom({ gas_due: '2026-01-01', rating: 'A' }, defs, { creating: true })).toBeTruthy();
    expect(() => validateCustom({ rating: 'A' }, defs, { creating: true })).toThrow(/Invalid/);
    expect(validateCustom({ rating: 'B' }, defs)).toBeTruthy();
  });
  it('rejects unknown, archived and wrongly typed fields', () => {
    for (const bad of [{ nope: 1 }, { old: 'x' }, { gas_due: 'tomorrow' }, { rating: 'C' }]) {
      expect(() => validateCustom(bad, defs)).toThrow(/Invalid/);
    }
  });
});

describe('settings dates', async () => {
  const { addMonths } = await import('../src/domain/settings.js');
  it('adds months without overflowing short months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-15', 12)).toBe('2027-03-15');
    expect(addMonths('2024-02-29', 60)).toBe('2029-02-28');
  });
});
