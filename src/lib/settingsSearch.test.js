import { describe, expect, it } from 'vitest';
import index from 'virtual:settings-index';
import { SETTINGS_GROUPS } from './settingsMenu.js';
import { placesOf, searchSettings, termsIn } from './settingsSearch.js';

const ids = (query, who) => searchSettings(index, query, who).map((p) => p.id);

describe('settings search (F-527)', () => {
  it('knows the wording of every settings page', () => {
    for (const { id } of SETTINGS_GROUPS.flatMap((g) => g.items)) expect(index.filter((e) => e.page === id).length, id).toBeGreaterThan(2);
    // Text in a card, a label, a hover hint, and a setting kept as data.
    expect(index).toContainEqual({ page: 'recipes', card: 'Guidance for AI calls', text: 'How should the agent sound and act?' });
    expect(index).toContainEqual({ page: 'finance', card: 'Letting agent fee', text: 'Fee as % of rent' });
    expect(index.some((e) => e.page === 'email' && e.card === 'What counts as urgent mail')).toBe(true);
  });

  it('finds each rule on the page of what it changes, and only there', () => {
    const at = (card) => [...new Set(index.filter((e) => e.card === card).map((e) => e.page))];
    expect(['Compliance rules', 'Outreach letters', 'Following repairs', 'Cashflow forecast', 'What needs attention, and when', 'Follow-up cadence by contact type (days)', 'AI spending cap', 'Reading photos and scans (OCR)'].map(at))
      .toEqual([['portfolio'], ['deals'], ['work'], ['finance'], ['notifications'], ['fields'], ['usage'], ['drive']]);
  });

  it('finds pages by name and by the words on them', () => {
    expect(ids('freeagent')[0]).toBe('finance');
    expect(ids('fee as %')).toEqual(['finance']);
    expect(ids('Lists')).toContain('lists');
    expect(ids('x')).toEqual([]);
    expect(ids('zebra crossing')).toEqual([]);
  });

  it('links each result to its card, with the words to mark', () => {
    const [page] = searchSettings(index, 'how should the agent sound');
    expect(page).toMatchObject({ id: 'recipes', hits: [{ card: 'Guidance for AI calls' }] });
    expect(page.href).toBe('#/settings/recipes?find=how+should+the+agent+sound&card=Guidance+for+AI+calls');
  });

  it('leaves out the pages a member has nothing on', () => {
    expect(ids('domain', { isAdmin: true })).toContain('domain');
    expect(ids('domain', { isAdmin: false })).not.toContain('domain');
  });

  it('marks the words together, or each one when they are apart', () => {
    expect(termsIn('Fee as % of rent', 'FEE as')).toEqual(['fee as']);
    expect(termsIn('Fee as % of rent', 'rent fee')).toEqual(['rent', 'fee']);
    expect(termsIn('Fee as % of rent', 'rent cat')).toEqual([]);
    expect(placesOf('Fee and fee', ['fee'])).toEqual([[0, 3], [8, 11]]);
  });
});
