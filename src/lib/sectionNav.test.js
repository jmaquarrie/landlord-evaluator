import { describe, expect, it } from 'vitest';
import { DESTINATIONS } from './destinations.js';
import { sectionBarFor } from './sectionNav.js';
import { addAreaSearch, readAreaSearches, removeAreaSearch } from './areaSearches.js';

describe('section bar (F-259)', () => {
  it('shows the section title with every page in it and marks the current one', () => {
    const bar = sectionBarFor('deal-inbox');
    expect(bar.title).toBe('Portfolio');
    expect(bar.tabs.map((t) => t.label)).toEqual(['Properties', 'Pipeline', 'Opportunities', 'Buy box & assumptions', 'Outreach', 'Area finder', 'Rents', 'Rental rules']);
    expect(sectionBarFor('portfolio').tabs.map((t) => t.label)).toEqual(['Properties', 'Pipeline', 'Opportunities', 'Area finder', 'Rents', 'Rental rules']);
    expect(bar.tabs.find((t) => t.active).label).toBe('Opportunities');
    expect(bar.extras[0].href).toBe('#/settings/research');
  });

  it('puts recipes in Work and workflows in Assistant', () => {
    expect(sectionBarFor('recipes').title).toBe('Work');
    expect(sectionBarFor('recipes', 'runs').tabs.find((t) => t.active).label).toBe('Recipes');
    expect(sectionBarFor('workflows').title).toBe('Assistant');
  });

  it('gives every menu page a bar named after its destination, with one settings link at most', () => {
    const sections = { projects: 'tasks' };
    for (const d of DESTINATIONS.filter((x) => x.label)) {
      for (const id of d.ids) {
        const bar = sectionBarFor(sections[id] || id);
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
    const member = sectionBarFor('chat', undefined, { canNavigate: (id) => id !== 'workshop' && id !== 'workflows', isOwner: false });
    expect(member.tabs.map((t) => t.label)).toEqual(['Chat', 'Ask Docs']);
    expect(member.extras).toEqual([]);
    expect(sectionBarFor('workflows', undefined, { canNavigate: (id) => id !== 'workflows' })).toBeNull();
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
