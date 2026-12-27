import { describe, expect, it } from 'vitest';
import { cleanColumns, readValue, showValue, sortRows, tableCsv, tableText, tablesIn } from './dataTables.js';
import { describeDetail, detailGroups } from './recipeDetails.js';
import { routeOf } from './recipeRoutes.js';
import { summariseStep } from './recipeSteps.js';

describe('values', () => {
  it('reads what people write and never guesses', () => {
    expect(['£4,200', '4200.50', '-£5', '4,20', '£4,200 + VAT', 'four', '', null].map((v) => readValue('money', v))).toEqual([4200, 4200.5, -5, null, null, null, null, null]);
    expect(['2027-01-12', '12/1/2027', '2027-02-30', 'Monday'].map((v) => readValue('date', v))).toEqual(['2027-01-12', '2027-01-12', null, null]);
    expect([true, 'Yes', 'no', 'maybe'].map((v) => readValue('yesno', v))).toEqual([true, true, false, null]);
    expect(readValue('text', { a: 1 })).toBe(null);
  });
  it('shows them plainly', () => {
    expect([showValue('money', 4200), showValue('money', -5.5), showValue('date', '2027-01-12'), showValue('yesno', false), showValue('text', null)]).toEqual(['£4,200', '−£5.50', '12 Jan 2027', 'No', '—']);
  });
});

describe('columns and rows', () => {
  it('keeps a key through a rename and gives new columns their own', () => {
    expect(cleanColumns([{ key: 'price', label: 'Quote', type: 'money' }, { label: 'Price', type: 'odd' }])).toEqual([{ key: 'price', label: 'Quote', type: 'money' }, { key: 'price_2', label: 'Price', type: 'text' }]);
    expect(() => cleanColumns([])).toThrow('at least one');
    expect(() => cleanColumns([{ label: ' ' }])).toThrow('a name');
  });
  it('sorts with empty values last both ways', () => {
    const rows = [{ values: { p: 2 } }, { values: {} }, { values: { p: 10 } }];
    expect(sortRows(rows, 'p').map((r) => r.values.p)).toEqual([2, 10, undefined]);
    expect(sortRows(rows, 'p', true).map((r) => r.values.p)).toEqual([10, 2, undefined]);
  });
  it('writes the table for an email and for a spreadsheet', () => {
    const columns = [{ key: 'p', label: 'Price', type: 'money' }, { key: 'n', label: 'Notes', type: 'text' }];
    const rows = [{ label: 'Sample Ltd', status: 'ready', values: { p: 50, n: '=1+1, "odd"' }, created_at: '2026-12-26T10:00:00Z' }];
    expect(tableText({ name: 'Quotes', columns }, rows, { quiet: [{ name: 'Sam' }] })).toBe('Quotes (1 row)\n\n1. Sample Ltd\n   Price: £50\n   Notes: =1+1, "odd"\n\nNo reply from: Sam');
    expect(tableCsv(columns, rows)).toBe('From,Price,Notes,Added\r\nSample Ltd,50,"\'=1+1, ""odd""",2026-12-26');
  });
});

describe('in the recipe builder', () => {
  const wait = { id: 'wait', type: 'wait.event', config: { kind: 'email.reply', timeoutDays: 5, saveTo: 'T-1', saveToName: 'Roof quotes' } };
  it('offers the table as a detail, by name', () => {
    const groups = detailGroups({ step: { type: 'email.send', config: {} }, earlier: [wait], tables: [{ id: 'T-1', name: 'Roof quotes' }] });
    expect(groups.find((g) => g.name === 'Tables').options).toEqual([
      { tag: '{{tables.T-1.run}}', label: 'Roof quotes: what this recipe added' }, { tag: '{{tables.T-1.all}}', label: 'Roof quotes: every row' }]);
    expect(describeDetail('tables.T-1.run', { steps: [wait] })).toBe('Roof quotes: what this recipe added');
    expect(tablesIn({ body: 'x {{tables.T-1.run}} {{ tables.T-2.all }}' })).toEqual(['T-1', 'T-2']);
  });
  it('says what the wait does, and carries on when time runs out', () => {
    expect(summariseStep(wait, [wait])).toBe('Waits up to 5 days for email replies and saves each one to “Roof quotes”');
    expect(routeOf(wait, 'onTimeout')).toBe('');
    expect(routeOf({ ...wait, config: { timeoutDays: 5 } }, 'onTimeout')).toBe('__end__');
  });
});
