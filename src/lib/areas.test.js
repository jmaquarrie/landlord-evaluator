import { describe, expect, it } from 'vitest';
import { AREAS, AREA_GROUPS, AREA_IDS, boxArea, canOpenPage, getsAlert } from './areas.js';
import { DESTINATIONS } from './destinations.js';
import { NOTIFICATION_TYPE_IDS } from './notifications.js';
import { EXTRA_BOXES, PROFIT_THIS_MONTH } from './todayBoxes.js';

const PAGES = [...DESTINATIONS.flatMap((d) => d.ids), 'chat', 'ask', 'history', 'settings'];
const opens = (who) => PAGES.filter((p) => canOpenPage(who, p));

describe('areas a manager can be given', () => {
  it('puts every menu page in one area, or leaves it to owners on purpose', () => {
    const inAreas = AREAS.flatMap((a) => a.pages);
    expect(new Set(inAreas).size).toBe(inAreas.length);
    expect([...new Set(PAGES)].filter((p) => !inAreas.includes(p)).sort()).toEqual(['ask', 'chat', 'history', 'lists', 'settings', 'today', 'workflows', 'workshop']);
    expect(AREA_GROUPS.flatMap((g) => g.areas.map((a) => a.id)).sort()).toEqual([...AREA_IDS].sort());
  });

  it('opens only the pages switched on, whatever the areas', () => {
    expect(opens({ role: 'manager', areas: [] }).sort()).toEqual(['settings', 'today']);
    expect(opens({ role: 'manager', areas: ['work'] })).toEqual(expect.arrayContaining(['projects', 'maintenance']));
    const all = opens({ role: 'manager', areas: AREA_IDS });
    for (const page of ['history', 'chat', 'ask', 'workflows', 'workshop']) expect(all).not.toContain(page);
    expect(canOpenPage({ role: 'manager', areas: AREA_IDS }, 'data-automation')).toBe(false);
    expect(opens({ role: 'owner', areas: [] })).toEqual(PAGES);
  });

  it('knows the area of every alert and every figure on Today', () => {
    const all = (area) => AREA_IDS.includes(area);
    expect(NOTIFICATION_TYPE_IDS.filter((t) => !getsAlert(all, t))).toEqual(['backup_late']);
    expect(NOTIFICATION_TYPE_IDS.filter((t) => getsAlert(() => false, t))).toEqual(['approval']); // each decision is checked by what it does
    expect([PROFIT_THIS_MONTH, ...EXTRA_BOXES.map((b) => b.id)].filter((id) => !all(boxArea(id)))).toEqual([]);
  });
});
