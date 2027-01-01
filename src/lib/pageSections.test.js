import { describe, expect, it } from 'vitest';
import { COMPANY_TABS, CONTACT_TABS, DEAL_TABS, FINANCE_TABS, FINANCE_TAB_LIMIT, GROWTH_SECTIONS, MAX_TABS, OWNERS_SECTIONS, PROJECT_TABS, PROPERTY_TABS, PROPERTY_TAB_LIMIT, RENTAL_RULES_SECTIONS, SECTION_LINKS, findSection, tabsFor } from './pageSections.js';
import { DESTINATIONS, EARLIER_GROUPS, destinationOf } from './destinations.js';

// Every address these pages had when each was its own tab. Emails, calendar entries and saved chats
// still use them, so none may ever be dropped.
const OLD = {
  property: [PROPERTY_TABS, ['overview', 'floor-plan', 'maintenance', 'tenancy', 'compliance', 'value', 'loans', 'insurance', 'money', 'invoices', 'emails', 'area', 'sell', 'documents', 'activity']],
  finance: [FINANCE_TABS, ['overview', 'transactions', 'pnl', 'balance-sheet', 'cashflow', 'goals', 'loans', 'insurance', 'invoices', 'statements', 'agents', 'rent-ledger', 'capital', 'incorporation']],
  deal: [DEAL_TABS, ['brr', 'strategy', 'value-add', 'cashflow', 'long-term', 'viewing', 'evidence', 'files', 'notes', 'who-buys']],
};

describe('tabs and their sections', () => {
  it('keeps a deal’s emails and calls together, and old links still open (F-503)', () => {
    expect(DEAL_TABS.map((t) => t.label)).toEqual(['Numbers', 'Options', 'Viewing', 'Messages', 'Notes', 'Files']);
    expect(findSection(DEAL_TABS, 'evidence')).toMatchObject({ tab: { id: 'numbers' }, section: 'evidence' });
  });

  it('keeps six record tabs and allows a separate Insurance page in Finance', () => {
    expect(FINANCE_TABS.length).toBeLessThanOrEqual(FINANCE_TAB_LIMIT);
    expect(PROPERTY_TABS.length).toBeLessThanOrEqual(PROPERTY_TAB_LIMIT);
    expect(DEAL_TABS.length).toBeLessThanOrEqual(MAX_TABS);
  });

  it('still opens every old address, on a tab that has it', () => {
    for (const [name, [tabs, ids]] of Object.entries(OLD)) {
      for (const id of ids) {
        const { tab } = findSection(tabs, id);
        expect([name, id, tab.sections.some((s) => s.id === id)]).toEqual([name, id, true]);
      }
    }
    expect(findSection(FINANCE_TABS, 'networth').section).toBe('balance-sheet');
    expect(findSection(FINANCE_TABS, 'bank').tab.id).toBe('transactions');
    expect(findSection(FINANCE_TABS, 'ledger').tab.id).toBe('transactions');
    expect(findSection(FINANCE_TABS, 'guarantees')).toMatchObject({ tab: { id: 'borrowing' }, section: 'loans' });
  });

  it('calls the same thing the same name on every record, and still opens the old addresses', () => {
    const of = (tabs, id) => tabs.find((t) => t.sections.some((s) => s.id === id))?.label;
    for (const tabs of [PROPERTY_TABS, DEAL_TABS, CONTACT_TABS]) expect([of(tabs, 'emails'), of(tabs, 'calls')]).toEqual(['Messages', 'Messages']);
    for (const [tabs, id] of [[PROPERTY_TABS, 'documents'], [DEAL_TABS, 'files'], [CONTACT_TABS, 'files'], [COMPANY_TABS, 'files'], [PROJECT_TABS, 'files']]) expect(of(tabs, id)).toBe('Files');
    expect(findSection(PROPERTY_TABS, 'timeline')).toMatchObject({ tab: { id: 'overview' }, section: 'activity' });
    expect(findSection(DEAL_TABS, 'paperwork').tab.id).toBe('notes');
    expect(findSection(FINANCE_TABS, 'performance').tab.id).toBe('overview');
  });

  it('names the section to open, but not one that always shows', () => {
    expect(findSection(PROPERTY_TABS, 'loans')).toMatchObject({ tab: { id: 'finances' }, section: 'loans' });
    expect(findSection(PROPERTY_TABS, 'finances').section).toBeNull();
    expect(findSection(PROPERTY_TABS, 'tenancy').section).toBeNull();
    expect(findSection(PROPERTY_TABS, 'nonsense').tab.id).toBe('overview');
    expect(findSection(PROPERTY_TABS, undefined).tab.id).toBe('overview');
  });

  it('gives every section one home, and every tab something to show on arrival', () => {
    for (const tabs of [PROPERTY_TABS, FINANCE_TABS, DEAL_TABS]) {
      const ids = tabs.flatMap((t) => t.sections.map((s) => s.id));
      expect(new Set(ids).size).toBe(ids.length);
      for (const t of tabs) expect([t.id, t.sections.some((s) => s.main || s.open)]).toEqual([t.id, true]);
      // A tab and a section with the same id must be the same place.
      for (const t of tabs) if (ids.includes(t.id)) expect(t.sections.find((s) => s.id === t.id).main).toBe(true);
    }
    for (const list of [RENTAL_RULES_SECTIONS, OWNERS_SECTIONS]) expect(list.some((s) => s.main || s.open)).toBe(true);
  });

  it('puts what the tab is for first, with the closed rows under it', () => {
    expect(PROPERTY_TABS[0].sections.map((s) => s.id)).toEqual(['overview', 'floor-plan', 'area', 'activity']);
    expect(PROPERTY_TABS.find((t) => t.id === 'finances').sections.at(-1)).toMatchObject({ id: 'invoices' });
    expect(DEAL_TABS[0].sections.map((s) => s.id)).toEqual(['numbers', 'brr', 'cashflow', 'long-term', 'evidence']);
    const lists = [PROPERTY_TABS, FINANCE_TABS, DEAL_TABS].flatMap((tabs) => tabs.map((t) => t.sections)).concat([RENTAL_RULES_SECTIONS, OWNERS_SECTIONS, GROWTH_SECTIONS]);
    for (const list of lists) {
      const closed = list.map((s) => !(s.main || s.open));
      expect([list.map((s) => s.id), closed]).toEqual([list.map((s) => s.id), [...closed].sort()]);
    }
  });

  it('hides owner-only parts from members', () => {
    const tabs = tabsFor(PROPERTY_TABS, { isOwner: false, isAdmin: false, can: () => true });
    expect(tabs.map((t) => t.id)).not.toContain('messages');
    expect(tabs[0].sections.map((s) => s.id)).not.toContain('activity');
    expect(findSection(tabs, 'sell').tab.id).toBe('overview');
    expect(findSection(tabs, 'loans').section).toBe('loans');
  });

  it('gives a manager the parts in their areas', () => {
    const manager = (...areas) => tabsFor(PROPERTY_TABS, { isOwner: true, isAdmin: false, can: (a) => areas.includes(a) }).map((t) => t.id);
    expect(manager('properties')).toEqual(['overview', 'tenancy', 'documents', 'signatures']);
    expect(manager('properties', 'work', 'email')).toEqual(['overview', 'tenancy', 'projects', 'maintenance', 'messages', 'documents', 'signatures']);
  });

  it('lets search jump to a section', () => {
    expect(SECTION_LINKS.find((s) => s.title === 'Equity release')).toMatchObject({ path: '/finance/capital', sub: 'Finance › Borrowing' });
    for (const s of SECTION_LINKS) expect(DESTINATIONS.some((d) => d.ids.includes(s.nav))).toBe(true);
  });
});

describe('the main menu', () => {
  it('keeps groups to six, and the dashboards on their own above Inbox (F-415)', () => {
    for (const d of DESTINATIONS) expect(d.ids.length).toBeLessThanOrEqual(6);
    expect(DESTINATIONS.find((d) => d.label === 'Finance').ids).toEqual(FINANCE_TABS.map((t) => t.nav));
    expect(DESTINATIONS.slice(0, 2)).toMatchObject([{ label: null, ids: ['today', 'dashboards'] }, { label: 'Inbox' }]);
  });
  it('finds a home for pages that left the menu, and for groups that have gone', () => {
    expect(['deal-inbox', 'rents', 'growth'].map((id) => destinationOf(id).label)).toEqual(['Deals', 'Deals', 'Finance']);
    expect(destinationOf('reports')).toBeNull();
    const all = DESTINATIONS.flatMap((d) => d.ids);
    for (const ids of Object.values(EARLIER_GROUPS)) for (const id of ids) expect(all).toContain(id);
  });
});
