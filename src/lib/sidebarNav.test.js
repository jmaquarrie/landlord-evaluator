import {DESTINATIONS} from "./destinations.js";
import {currentLayout} from "./sidebarNav.js";
import { describe, expect, it } from 'vitest';
import {
  entriesToPreference,
  moveEntry,
  resolveEditableSidebarEntries,
  resolveVisibleSidebarEntries,
  sanitizeSidebarNav,
} from './sidebarNav.js';

const BY_ID = {
  today: { id: 'today', label: 'Today' },
  dashboards: { id: 'dashboards', label: 'Dashboards' },
  deals: { id: 'deals', label: 'Deals' },
  viewings: { id: 'viewings', label: 'Calendar' },
  projects: { id: 'projects', label: 'Projects & Tasks' },
};

const GROUPS = [
  { label: null, ids: ['today', 'dashboards'] },
  { label: 'Deals', ids: ['deals', 'viewings'] },
  { label: 'Deliver', ids: ['projects'] },
];

describe('sidebarNav helpers', () => {
  it('returns default entries when no preference is set', () => {
    const visible = resolveVisibleSidebarEntries(GROUPS, BY_ID, null);
    expect(visible.map((e) => e.key)).toEqual(['today', 'dashboards', 'group:Deals', 'group:Deliver']);
    expect(visible[2].items.map((i) => i.id)).toEqual(['deals', 'viewings']);
  });

  it('reorders top-level entries and items inside groups while keeping new defaults', () => {
    const pref = {
      order: ['group:Deliver', 'today'],
      hidden: [],
      itemOrder: { Deals: ['viewings', 'deals'] },
    };
    const visible = resolveVisibleSidebarEntries(GROUPS, BY_ID, pref);
    expect(visible.map((e) => e.key)).toEqual(['group:Deliver', 'today', 'dashboards', 'group:Deals']);
    expect(visible[3].items.map((i) => i.id)).toEqual(['viewings', 'deals']);
  });

  it('hides items, hides groups, and omits groups whose children are all hidden', () => {
    const pref = {
      order: [],
      hidden: ['dashboards', 'deals', 'viewings'],
      itemOrder: {},
    };
    const editable = resolveEditableSidebarEntries(GROUPS, BY_ID, pref);
    expect(editable.find((e) => e.key === 'dashboards').hidden).toBe(true);
    const visible = resolveVisibleSidebarEntries(GROUPS, BY_ID, pref);
    expect(visible.map((e) => e.key)).toEqual(['today', 'group:Deliver']);
  });

  it('keeps hidden pages but not positions from a menu whose groups have gone', () => {
    const groups = [{ label: null, ids: ['today'] }, { label: 'Portfolio', ids: ['areas'] }, { label: 'Work', ids: ['projects', 'viewings'] }];
    const saved = { order: ['group:Deliver', 'dashboards', 'today'], hidden: ['group:Research', 'viewings'], itemOrder: { Deliver: ['projects'] } };
    const visible = resolveVisibleSidebarEntries(groups, BY_ID, saved);
    expect(visible.map((e) => e.key)).toEqual(['today', 'group:Work']);
    expect(visible[1].items.map((i) => i.id)).toEqual(['projects']);
  });

  it('never allows settings to be hidden and drops invalid preference shapes', () => {
    expect(sanitizeSidebarNav('bad')).toBeNull();
    expect(sanitizeSidebarNav({ hidden: ['settings', 'history'] })).toEqual({
      order: [],
      hidden: ['history'],
      itemOrder: {},
    });
  });

  it('moves entries cleanly and serialises back to preferences', () => {
    const entries = resolveEditableSidebarEntries(GROUPS, BY_ID, null);
    const moved = moveEntry(entries, 0, 1);
    expect(moved[0].key).toBe('dashboards');
    expect(moved[1].key).toBe('today');
    moved[2].items = moveEntry(moved[2].items, 0, 1);
    moved[0].hidden = true;
    const saved = entriesToPreference(moved);
    expect(saved.order[0]).toBe('dashboards');
    expect(saved.hidden).toEqual(['dashboards']);
    expect(saved.itemOrder.Deals).toEqual(['viewings', 'deals']);
  });
});

it('keeps personal order and hidden data tools across the navigation change',()=>{
  const prefs=currentLayout({order:['group:Deals','today','group:Data','queue'],hidden:['group:Data','group:Inbox'],itemOrder:{Deals:['areas','deals','deal-inbox']}},DESTINATIONS);
  expect(prefs.order).toEqual(['group:Opportunities','deals','today','group:Automations']);
  expect(prefs.hidden).toEqual(['tables','data-automation','group:Inbox','viewings']);
  expect(prefs.itemOrder.Opportunities).toEqual(['areas','deal-inbox']);
});
