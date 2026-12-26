import { describe, expect, it } from 'vitest';
import { isProjectOfKind, latestDue, templatesOfKind } from './projectKinds.js';

const templates = [
  { id: 'a1', name: 'New tenancy', version: 1, body: {} },
  { id: 'a2', name: 'New tenancy', version: 2, body: { type: 'move-in' } },
  { id: 'b', name: 'Tenant departure', version: 1, body: { type: 'move-out' } },
  { id: 'c', name: 'Maintenance', version: 1, body: { type: 'maintenance' } },
];

describe('project kinds (F-567)', () => {
  it('finds tenant projects by type, or by the template name when it had no type', () => {
    const is = (p) => isProjectOfKind('tenant', p, templates);
    expect(is({ data: { type: 'move-in' } })).toBe(true);
    expect(is({ data: { type: 'move-out' } })).toBe(true);
    expect(is({ data: {}, template_id: 'a1' })).toBe(true);
    expect(is({ data: { type: 'maintenance' }, template_id: 'c' })).toBe(false);
    expect(is({ data: {}, template_id: null, name: 'New tenancy ideas' })).toBe(false);
  });
  it('offers the newest version of each template', () => {
    expect(templatesOfKind('tenant', templates).map((t) => t.id)).toEqual(['a2', 'b']);
    expect(templatesOfKind('maintenance', templates).map((t) => t.id)).toEqual(['c']);
  });
});

it('takes the latest due date from open tasks only (F-578)', () => {
  expect(latestDue([{ due_on: '2027-01-05' }, { due_on: '2027-02-01' }, { due_on: '2027-03-01', done_at: 'x' }, {}])).toBe('2027-02-01');
  expect(latestDue([{ due_on: '2027-03-01', done_at: 'x' }])).toBeNull();
});
