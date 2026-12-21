import { describe, it, expect } from 'vitest';
import { decisionPresets, decisionTime, decisionReason } from './decisions.js';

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
