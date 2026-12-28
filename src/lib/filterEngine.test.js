import { describe, expect, it } from 'vitest';
import { describeRule, evaluateFilterRules, groupListRows, matchesRule } from './filterEngine.js';

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'kind', label: 'Type', type: 'select', options: [{ value: 'Estate agent', label: 'Estate agent' }, { value: 'Solicitor', label: 'Solicitor' }] },
  { key: 'asking', label: 'Asking', type: 'number' },
  { key: 'due_on', label: 'Due', type: 'date' },
  { key: 'core_team', label: 'Core team', type: 'boolean' },
  { key: 'trades', label: 'Trades', type: 'text' },
];

const ROWS = [
  { id: '1', name: 'Priya Agent', kind: 'Estate agent', asking: 120000, due_on: '2026-01-10', core_team: true, trades: ['Gas', 'Electric'] },
  { id: '2', name: 'Sam Solicitor', kind: 'Solicitor', asking: 250000, due_on: '2026-02-20', core_team: false, trades: [] },
  { id: '3', name: 'Alex Builder', kind: '', asking: null, due_on: '', core_team: true, trades: ['Roofing'] },
];

describe('filterEngine', () => {
  it('evaluates text, select, number, date, boolean, and empty rules', () => {
    expect(matchesRule(ROWS[0], { field: 'name', op: 'contains', value: 'priya' }, { name: FIELDS[0] })).toBe(true);
    expect(matchesRule(ROWS[1], { field: 'kind', op: 'is_not', value: 'Estate agent' }, { kind: FIELDS[1] })).toBe(true);
    expect(matchesRule(ROWS[1], { field: 'asking', op: 'gt', value: '150000' }, { asking: FIELDS[2] })).toBe(true);
    expect(matchesRule(ROWS[0], { field: 'due_on', op: 'before', value: '2026-02-01' }, { due_on: FIELDS[3] })).toBe(true);
    expect(matchesRule(ROWS[2], { field: 'due_on', op: 'is_empty' }, { due_on: FIELDS[3] })).toBe(true);
    expect(matchesRule(ROWS[0], { field: 'core_team', op: 'is', value: 'true' }, { core_team: FIELDS[4] })).toBe(true);
    expect(matchesRule(ROWS[0], { field: 'trades', op: 'contains', value: 'elec' }, { trades: FIELDS[5] })).toBe(true);
  });

  it('supports All (and) and Any (or) logic and ignores incomplete binary rules', () => {
    const andRows = evaluateFilterRules(ROWS, {
      logic: 'and',
      rules: [
        { field: 'core_team', op: 'is', value: 'true' },
        { field: 'kind', op: 'is', value: 'Estate agent' },
      ],
    }, FIELDS);
    expect(andRows.map((r) => r.id)).toEqual(['1']);

    const orRows = evaluateFilterRules(ROWS, {
      logic: 'or',
      rules: [
        { field: 'kind', op: 'is', value: 'Solicitor' },
        { field: 'due_on', op: 'is_empty' },
        { field: 'name', op: 'contains', value: '' },
      ],
    }, FIELDS);
    expect(orRows.map((r) => r.id)).toEqual(['2', '3']);
  });

  it('groups rows sorted alphabetically with empty bucket last', () => {
    const grouped = groupListRows(ROWS, 'kind', { emptyLabel: 'No type' });
    expect(grouped.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Estate agent', ['1']],
      ['Solicitor', ['2']],
      ['No type', ['3']],
    ]);
  });

  it('formats human-readable rule descriptions', () => {
    expect(describeRule({ field: 'due_on', op: 'is_empty' }, FIELDS)).toBe('Due is empty');
    expect(describeRule({ field: 'core_team', op: 'is', value: 'true' }, FIELDS)).toBe('Core team is Yes');
  });
});
