import { describe, expect, it } from 'vitest';
import { DESTINATIONS } from './destinations.js';
import { FINANCE_TABS, FINANCE_TAB_LIMIT, MAX_TABS } from './pageSections.js';
import { SECTION_BARS, sectionBarFor } from './sectionNav.js';
import { addAreaSearch, readAreaSearches, removeAreaSearch } from './areaSearches.js';

describe('section bar (F-259)', () => {
  it('shows the section title with every page in it and marks the current one', () => {
    const bar = sectionBarFor('deal-inbox');
    expect(bar.title).toBe('Opportunities');
    expect(bar.tabs.map((t) => t.label)).toEqual(['Opportunities','Research']);
    expect(sectionBarFor('portfolio').tabs.map((t) => t.label)).toEqual(['Properties', 'Strategy', 'Rental rules', 'Owners']);
    expect(bar.page).toBe('Opportunities');
    expect(bar.tabs.find((t) => t.active).label).toBe('Opportunities');
    expect(['areas', 'rents'].map((s) => sectionBarFor(s)).map((b) => [b.tabs.find((t) => t.active).label, b.page])).toEqual([['Research', 'Area finder'], ['Research', 'Rents']]);
    expect(sectionBarFor('assumptions').page).toBe('Buy box');
    expect(bar.extras[0].href).toBe('#/settings/deals');
  });

  it('keeps pages with nothing in them under More, except the one you are on (decision 221)', () => {
    expect(sectionBarFor('viewings').title).toBe('Calendar');
    const unused = new Set(['whatsapp', 'scan', 'outreach']);
    const inbox = sectionBarFor('email', undefined, { unused });
    expect(inbox.tabs.map((t) => t.label)).toEqual(['All messages', 'Email', 'Calls & SMS']);
    expect(inbox.more).toEqual([{ label: 'WhatsApp', href: '#/whatsapp' }, { label: 'Scans', href: '#/scan' }]);
    expect(sectionBarFor('scan', undefined, { unused }).tabs.map((t) => t.label)).toEqual(['All messages', 'Email', 'Calls & SMS', 'Scans']);
    expect(sectionBarFor('deals', undefined, { unused }).tabs.map((t) => t.label)).toContain('Buy box'); // shares its access with Outreach
    expect(sectionBarFor('email', undefined, { unused, canNavigate: (id) => id !== 'whatsapp' }).more.map((p) => p.label)).toEqual(['Scans']);
    expect(sectionBarFor('email').more).toEqual([]);
  });

  it('keeps every recipe page under Automations', () => {
    expect(sectionBarFor('recipes').title).toBe('Automations');
    expect(sectionBarFor('recipes', 'runs').tabs.find((t) => t.active).label).toBe('All runs');
    expect(sectionBarFor('recipes', 'one-shots').tabs.find((t) => t.active).label).toBe('One-shots'); // F-601
    expect([['recipes'], ['recipes', 'some-id'], ['recipes', 'runs'], ['call'], ['engagement']].map((r) => sectionBarFor(...r).page)).toEqual(['Recipes', 'Recipes', 'All runs', 'One-shots', 'Recipes']);
    expect(sectionBarFor('workflows')).toBeNull();
    expect(sectionBarFor('workshop', null, {isOwner:true}).title).toBe('Automations');
  });

  it('keeps old data routes under Automations', () => {
    const bar = sectionBarFor('recipes', 'tables');
    expect(bar.title).toBe('Automations'); expect(bar.page).toBe('Tables');
    expect(sectionBarFor('recipes', 'data').page).toBe('Data automation');
    expect(sectionBarFor('recipes').tabs.map((t) => t.label)).toEqual(['Recipes', 'One-shots', 'All runs', 'Scheduled', 'Agents','Data automation']);
  });

  it('keeps section bars within their tab limits', () => {
    for (const bar of SECTION_BARS) expect([bar.key, bar.tabs.length <= (bar.key === 'finance' ? FINANCE_TAB_LIMIT : MAX_TABS)]).toEqual([bar.key, true]);
  });

  it('lights the Finance tab an address belongs to, old addresses included', () => {
    const tab = (section, id) => sectionBarFor(section, id).tabs.find((t) => t.active).label;
    expect(tab('finance')).toBe('Overview');
    expect(tab('finance', 'goals')).toBe('Overview');
    expect(tab('finance', 'insurance')).toBe('Borrowing');
    expect(tab('finance', 'rent-ledger')).toBe('Rent');
    expect(tab('finance', 'bank')).toBe('Transactions');
    expect(tab('finance', 'balance-sheet')).toBe('Reports');
    expect(tab('dashboards')).toBe('Dashboards');
    expect(sectionBarFor('reports')).toMatchObject({ page: 'Sample reports' });
    expect(sectionBarFor('growth')).toMatchObject({ page: 'Capital and growth' });
  });

  it('keeps old links to owners and people working, under Portfolio (F-607)', () => {
    for (const [s, id] of [['owners'], ['owners', 'people'], ['portfolio', 'entities'], ['portfolio', 'people']]) {
      expect(sectionBarFor(s, id)).toMatchObject({ title: 'Portfolio', page: 'Owners' });
    }
    expect(sectionBarFor('portfolio', 'properties').title).toBe('Portfolio');
  });

  it('gives every menu page a bar named after its destination, with one settings link at most', () => {
    const sections = { projects: 'tasks' };
    const inside = { 'one-shots': ['recipes', 'one-shots'], tables: ['recipes', 'tables'], 'data-automation': ['recipes', 'data'] };
    const barFor = (id) => { const [s, sub] = inside[id] || (id.startsWith('finance-') ? ['finance', FINANCE_TABS.find((t) => t.nav === id).id] : [sections[id] || id]); return sectionBarFor(s, sub); };
    for (const d of DESTINATIONS.filter((x) => x.label)) {
      for (const id of d.ids) {
        const bar = barFor(id);
        expect([id, bar?.title]).toEqual([id, d.label]);
        expect(bar.extras.length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('leaves record pages, Today and Settings to their own headers', () => {
    for (const s of ['deal', 'project', 'property', 'contact', '', 'settings']) expect(sectionBarFor(s, 'x')).toBeNull();
    expect(sectionBarFor('outreach', 'campaign-1')).toBeNull();
  });

  it('hides pages and settings links a member cannot open', () => {
    const member = sectionBarFor('chat', undefined, { isOwner: false });
    expect(member.tabs.map((t) => t.label)).toEqual(['Chat', 'Search documents']);
    expect(member.extras).toEqual([]);
    expect(sectionBarFor('recipes', undefined, { canNavigate: (id) => id !== 'recipes' })).toBeNull();
  });
});

describe('past area searches (F-257)', () => {
  const memory = () => {
    const data = {};
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  };

  it('keeps the newest search first and moves a repeat to the top', () => {
    const storage = memory();
    addAreaSearch({ input: 'wyre', months: 24, type: 'both', sales: 120 }, { storage, now: new Date('2026-12-01') });
    addAreaSearch({ input: 'BLACKPOOL', months: 12, type: 'terraced', sales: 80 }, { storage, now: new Date('2026-12-02') });
    const list = addAreaSearch({ input: 'WYRE', months: 24, type: 'both', sales: 130 }, { storage, now: new Date('2026-12-03') });
    expect(list.map((x) => x.input)).toEqual(['WYRE', 'BLACKPOOL']);
    expect(list[0]).toMatchObject({ sales: 130, at: '2026-12-03T00:00:00.000Z' });
    expect(readAreaSearches(storage)).toHaveLength(2);
    expect(removeAreaSearch(list[1].id, storage).map((x) => x.input)).toEqual(['WYRE']);
  });

  it('ignores empty searches and broken storage', () => {
    const storage = memory();
    expect(addAreaSearch({ input: '  ' }, { storage })).toEqual([]);
    storage.setItem('nectaros:areaSearches', '{bad json');
    expect(readAreaSearches(storage)).toEqual([]);
  });
});
