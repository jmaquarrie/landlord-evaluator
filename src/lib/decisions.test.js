import { describe, it, expect } from 'vitest';
import { decisionPresets, decisionTime, decisionReason, decisionHref, decisionVerb } from './decisions.js';

const presets = (iso) =>
  decisionPresets(Date.parse(iso)).map((p) => p.time && new Date(p.time).toISOString().slice(0, 16));
describe('Today decision reminders', () => {
  it('uses the following Monday even on a Monday and rolls into January', () => {
    expect(presets('2026-12-28T12:00Z')).toEqual([
      '2026-12-28T18:00',
      '2026-12-29T06:00',
      '2027-01-04T06:00',
      '2027-01-01T06:00',
    ]);
  });
  it('handles the UK summer time change and past presets', () => {
    expect(presets('2026-03-28T18:00Z')).toEqual([null, '2026-03-29T05:00', '2026-03-30T05:00', '2026-04-01T05:00']);
    expect(presets('2026-06-30T23:30Z')[0]).toBe('2026-07-01T17:00');
    expect(decisionTime('2026-03-29T01:30', 0)).toBeNull();
    expect(decisionTime('2026-10-25T01:30', Date.parse('2026-10-25T00:45Z'))).toBe(Date.parse('2026-10-25T01:30Z'));
  });
  it('prefers supplied reasons and explains specific actions without guessing', () => {
    expect(decisionReason({ payload: { reasons: ['No reply', 'Call dropped'] } })).toBe('No reply Call dropped');
    expect(decisionReason({ kind: 'task', payload: { action: 'start_maintenance' } })).toContain('repair');
    expect(decisionReason({ dedupe_key: 'repair:123', summary: 'Over budget' })).toBe('Over budget');
    expect(decisionReason({ kind: 'email', payload: { to: ['agent@example.test'] } })).toContain('agent@example.test');
    expect(decisionReason({ kind: 'email' })).toContain('draft');
    expect(decisionReason({ kind: 'other' })).toContain('no further reason');
  });
});

describe('opening the record behind a decision (F-282)', () => {
  it('opens the email for an attachment, statement or reply', () => {
    expect(decisionHref({ record_type: 'email', record_id: 'e1', payload: { action: 'file_document', property_id: 'p1' } })).toBe('#/email/e1');
  });
  it('uses the named record, then ids in the payload, then the owning entity', () => {
    expect(decisionHref({ record_type: 'recipe_run', record_id: 'r 1' })).toBe('#/recipes/runs/r%201');
    expect(decisionHref({ record_type: 'engagement', record_id: 'x', payload: { contactId: 'c1' } })).toBe('#/contact/c1');
    expect(decisionHref({ payload: { action: 'record_change', path: '#/tasks/p/t' } })).toBe('#/tasks/p/t');
    expect(decisionHref({ payload: { action: 'record_change', references: { property_id: { id: 'p1' } } } })).toBe('#/property/p1');
    expect(decisionHref({ record_type: 'mystery', record_id: 'x', entity_id: 'en' })).toBe('#/entity/en');
    expect(decisionHref({ payload: {} })).toBeNull();
  });
});

describe('decisionVerb', () => {
  it('names what the button leads to', () => {
    expect(decisionVerb({ kind: 'other', payload: { action: 'file_document' } })).toBe('File it');
    expect(decisionVerb({ kind: 'email', payload: { to: 'a@example.com' } })).toBe('Check email');
    expect(decisionVerb({ kind: 'recipe', payload: { mustChoose: true } })).toBe('Answer');
    expect(decisionVerb({ kind: 'other' })).toBe('Review');
  });
});
