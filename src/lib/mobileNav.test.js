import { describe, expect, it } from 'vitest';
import {
  availableMobileNavItems,
  DEFAULT_MOBILE_NAV,
  MAX_MOBILE_NAV_ITEMS,
  MOBILE_NAV_BY_ID,
  resolveMobileNavIds,
} from './mobileNav.js';

describe('mobileNav helpers', () => {
  it('renames Projects & Tasks to Projects on mobile only', () => {
    expect(MOBILE_NAV_BY_ID.projects.label).toBe('Projects & Tasks');
    expect(MOBILE_NAV_BY_ID.projects.mobileLabel).toBe('Projects');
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

  it('filters out owner-only items for non-owner accounts', () => {
    const memberAvailable = availableMobileNavItems(false).map((i) => i.id);
    expect(memberAvailable).not.toContain('recipes');
    expect(memberAvailable).not.toContain('workflows');
    expect(memberAvailable).not.toContain('workshop');
    expect(
      resolveMobileNavIds(['today', 'recipes', 'workflows', 'portfolio'], { isOwner: false }),
    ).toEqual(['today', 'portfolio']);
  });
});
