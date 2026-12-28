import { describe, expect, it } from 'vitest';
import { READY_MADE, byGroup, readyMadeHref } from './reportLibrary.js';
import { ALL_CARDS, reportCard } from './todayCards.js';

describe('the report library', () => {
  it('lists every card the app comes with, once, with a name', () => {
    const ids = READY_MADE.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of READY_MADE) expect(r.name).toBe(reportCard(r.id).title);
    // One owner's card needs an owner after its id, so those are added from the report itself.
    expect(ALL_CARDS.filter((id) => !id.endsWith('/entity')).sort()).toEqual([...ids].sort());
  });
  it('says where each is shown in full', () => {
    expect(readyMadeHref('finance:pnl/figures')).toBe('#/finance/pnl');
    expect(readyMadeHref('finance:pnl/entity/e1')).toBe('#/finance/pnl');
    expect(readyMadeHref('dashboard:pipeline')).toBe('#/dashboards/sales');
  });
  it('groups in order', () => {
    expect(byGroup([{ id: 1, group: 'a' }, { id: 2, group: 'b' }, { id: 3, group: 'a' }]).map(([g, rows]) => [g, rows.length])).toEqual([['a', 2], ['b', 1]]);
  });
});
