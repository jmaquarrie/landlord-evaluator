import { describe, expect, it } from 'vitest';
import {
  availableMobileNavItems,
  DEFAULT_MOBILE_NAV,
  MAX_MOBILE_NAV_ITEMS,
  MOBILE_NAV_BY_ID,
  resolveMobileNavIds,
} from './mobileNav.js';
import { activeTab } from './destinations.js';

describe('mobileNav helpers', () => {
  it('uses the short destination names on phones only', () => {
    expect(MOBILE_NAV_BY_ID.projects.label).toBe('Projects & Tasks');
    expect(MOBILE_NAV_BY_ID.projects.mobileLabel).toBe('Work');
    expect(MOBILE_NAV_BY_ID.email.mobileLabel).toBe('Inbox');
  });

  it('offers the four main places, beside Menu, by default and lights the right one', () => {
    expect(DEFAULT_MOBILE_NAV).toEqual(['today', 'email', 'portfolio', 'deals']);
    expect(activeTab(DEFAULT_MOBILE_NAV, 'calls')).toBe('email');
    expect(activeTab(DEFAULT_MOBILE_NAV, 'deals')).toBe('deals');
    expect(activeTab(DEFAULT_MOBILE_NAV, 'viewings')).toBe('email');
    expect(activeTab(['today', 'finance'], 'finance-borrowing')).toBe('finance');
    expect(activeTab(DEFAULT_MOBILE_NAV, 'deal-inbox')).toBe('deals');
    expect(activeTab(DEFAULT_MOBILE_NAV, 'owners')).toBe('portfolio');
    expect(activeTab(['today', 'dashboards'], 'reports')).toBe('dashboards');
    expect(activeTab(['today', 'deals', 'portfolio'], 'deals')).toBe('deals');
    expect(activeTab(DEFAULT_MOBILE_NAV, 'settings')).toBeNull();
    expect(activeTab(['today', 'deals', 'deal-inbox'], 'deal-inbox')).toBe('deal-inbox');
  });

  it('falls back to default items when saved prefs are empty or invalid', () => {
    expect(resolveMobileNavIds(null)).toEqual(DEFAULT_MOBILE_NAV);
    expect(resolveMobileNavIds([])).toEqual(DEFAULT_MOBILE_NAV);
    expect(resolveMobileNavIds(['unknown'])).toEqual(DEFAULT_MOBILE_NAV);
  });

  it('deduplicates, preserves order, and enforces the max item cap', () => {
    expect(
      resolveMobileNavIds(['today', 'deals', 'deals', 'finance', 'portfolio', 'contacts', 'settings']),
    ).toEqual(['today', 'deals', 'finance', 'portfolio', 'contacts']);
    expect(MAX_MOBILE_NAV_ITEMS).toBe(5);
  });

  it('offers only the pages this person can open', () => {
    const pages = new Set(['today', 'portfolio', 'settings']);
    expect(availableMobileNavItems(pages).map((i) => i.id)).toEqual(['today', 'portfolio', 'settings']);
    expect(
      resolveMobileNavIds(['today', 'recipes', 'workflows', 'portfolio'], pages),
    ).toEqual(['today', 'portfolio']);
    expect(resolveMobileNavIds(['today', 'workflows', 'workshop', 'finance'])).toEqual(['today', 'finance']); // now in Settings
  });
});
