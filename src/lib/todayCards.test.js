import { describe, expect, it } from 'vitest';
import { DEFAULT_CARDS, HIDDEN_AT_FIRST, cardsInOrder, moveCard, readCards, reportCard, wholeReport } from './todayCards.js';

const OWNER = { isOwner: true, can: () => true };
const ids = (cards, who = OWNER) => cardsInOrder(cards, who).map((c) => c.id);

describe('cards on Today (F-397, F-401)', () => {
  it('starts with the standard cards and drops retired ids from saved state', () => {
    const cards = readCards({ day: '2026-12-23', hidden: ['weekly', 'Coming up'], removed: ['weekly', 'Calendar'] });
    expect(HIDDEN_AT_FIRST).toEqual([]);
    expect(cards).toEqual({ folded: ['Coming up'], figures: [], removed: ['Calendar'], reports: [], order: [], boxes: [], filters: {}, widths: {} });
    expect(ids(cards)).toEqual(DEFAULT_CARDS.map((c) => c.id));
    expect(DEFAULT_CARDS.find((c) => c.id === 'Business briefing')).toMatchObject({ wide: true, ownerOnly: true, area: 'finance' });
    expect(ids(cards, { isOwner: false, can: () => true })).not.toContain('Business briefing');
    const manager = ids(readCards({ reports: ['finance:costs'] }), { isOwner: true, can: (area) => area === 'work' });
    expect(manager).toContain('Coming up');
    for (const id of ['Calendar', 'Business briefing', 'weekly', 'finance:costs']) expect(manager).not.toContain(id);
    expect(readCards({ removed: [] }).removed).toEqual([]);
  });
  it('adds a report at the end, and keeps the order you dragged cards into', () => {
    expect(ids(readCards({ reports: ['finance:costs', 'custom:r1', 'gone:x'] })).slice(-2)).toEqual(['finance:costs', 'custom:r1']);
    const cards = readCards({ reports: ['finance:costs', 'custom:r1'], order: ['finance:costs', 'Coming up', 'figures', 'Do these first', 'From your recipes', 'Business briefing', 'weekly'] });
    expect(ids(cards).slice(0, 4)).toEqual(['finance:costs', 'Coming up', 'Calendar', 'figures']); // Calendar was part of Coming up
    expect(cards.order).not.toContain('weekly');
    expect(ids(cards).at(-1)).toBe('custom:r1');
  });
  it('turns a saved Net worth card into Balance sheet, once', () => {
    const cards = readCards({ reports: ['finance:networth', 'finance:balance-sheet'], order: ['finance:networth', 'figures'] });
    expect(cards.reports).toEqual(['finance:balance-sheet/figures']);
    expect(ids(cards)[0]).toBe('finance:balance-sheet/figures');
  });
  it('adds one card of a longer report, never the whole page (F-605)', () => {
    const cards = readCards({ reports: ['finance:balance-sheet/loans', 'finance:cashflow/entity/e1', 'finance:pnl/gone'] });
    expect(ids(cards).slice(-2)).toEqual(['finance:balance-sheet/loans', 'finance:cashflow/entity/e1']);
    expect(reportCard('finance:balance-sheet/loans')).toMatchObject({ title: 'Loans and liabilities' });
    expect([wholeReport('finance:cashflow/entity/e1'), wholeReport('finance:costs')]).toEqual(['finance:cashflow', 'finance:costs']);
  });
  it('turns a whole report added before into its main card, with its width and filter', () => {
    const cards = readCards({ reports: ['finance:pnl'], order: ['finance:pnl'], widths: { 'finance:pnl': 2 }, filters: { 'finance:pnl': { period: '2026' } } });
    expect(cards).toMatchObject({ reports: ['finance:pnl/figures'], order: ['finance:pnl/figures'], widths: { 'finance:pnl/figures': 2 }, filters: { 'finance:pnl/figures': { period: '2026' } } });
  });
  it('moves a card either way', () => {
    expect(moveCard(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveCard(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveCard(['a', 'b'], 'a', 'x')).toEqual(['a', 'b']);
  });
  it('knows your own reports from the built-in ones', () => {
    expect(reportCard('custom:r1')).toMatchObject({ added: true });
    expect(reportCard('nope')).toBeNull();
  });
});
