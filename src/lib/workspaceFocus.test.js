import { expect, it } from 'vitest';
import { inWorkspace, mobileDefaults } from './workspaceFocus.js';
it('keeps existing menus and restores everything when cleared', () => {
  for (const ids of [undefined, []]) {
    expect(inWorkspace(ids, 'workshop')).toBe(true);
    expect(mobileDefaults(ids)).toBeUndefined();
  }
});
it('combines goals across phone, sidebar and Today', () => {
  const ids = ['money', 'build'];
  expect(mobileDefaults(ids)).toEqual(['today', 'projects', 'finance', 'email']);
  expect(inWorkspace(ids, 'deal-inbox')).toBe(false);
  expect(inWorkspace(ids, 'finance-reports')).toBe(true);
  expect(inWorkspace(ids, 'maintenance')).toBe(true);
});
