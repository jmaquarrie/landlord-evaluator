import { expect, it } from 'vitest';
import { canOpenPage } from './areas.js';
import { goals, inWorkspace, mobileDefaults, showTool } from './workspaceFocus.js';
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

it.each(goals.map(([id]) => id))('keeps data tools in the %s workspace without granting member access', goal => {
  for (const page of ['data-automation', 'tables']) {
    const visible = role => canOpenPage({ role, areas: [] }, page) && inWorkspace([goal], page);
    expect(visible('owner')).toBe(true);
    expect(visible('member')).toBe(false);
  }
  expect(inWorkspace([goal], 'workshop')).toBe(false);
});

it('keeps saved links usable and excludes data tools from specialist switches',()=>{
  expect(showTool({},'capital')).toBe(false);
  expect(showTool({},'capital','capital')).toBe(true);
  expect(showTool({workspaceTools:['capital']},'capital')).toBe(true);
  expect(showTool({},'tables')).toBe(true);
  expect(showTool({},'data-automation')).toBe(true);
});
