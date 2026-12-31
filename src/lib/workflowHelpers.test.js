import { describe, expect, it } from 'vitest';
import {
  applyValueTransform,
  computeDateWake,
  computeScheduleWake,
  diffRecipeSnapshots,
  isBlackoutDay,
  nextNonBlackoutDate,
} from './workflowHelpers.js';

describe('workflowHelpers', () => {
  it('shifts dates past blackout days', () => {
    const blackout = ['2026-12-25', '2026-12-26'];
    expect(isBlackoutDay('2026-12-25T12:00:00Z', blackout)).toBe(true);
    expect(isBlackoutDay('2026-12-27', blackout)).toBe(false);
    const shifted = nextNonBlackoutDate(new Date('2026-12-25T09:00:00.000Z'), blackout);
    expect(shifted.toISOString().slice(0, 10)).toBe('2026-12-27');
  });

  it('computes property-date and schedule wakes respecting blackout dates', () => {
    const dateWake = computeDateWake({
      baseDate: '2026-12-28',
      offsetDays: -3,
      timeOfDay: '10:30',
      blackoutDates: ['2026-12-25'],
    });
    expect(dateWake.toISOString()).toBe('2026-12-26T10:30:00.000Z');

    const schedWake = computeScheduleWake(new Date('2026-12-26T10:00:00.000Z'), {
      dayOfWeek: 1, // Monday 2026-12-28
      timeOfDay: '09:00',
    });
    expect(schedWake.toISOString()).toBe('2026-12-28T09:00:00.000Z');
  });

  it('applies string and numeric transforms cleanly', () => {
    expect(applyValueTransform('  hello world  ', 'trim')).toBe('hello world');
    expect(applyValueTransform('hello', 'upper')).toBe('HELLO');
    expect(applyValueTransform('HELLO', 'lower')).toBe('hello');
    expect(applyValueTransform('hello world', 'title')).toBe('Hello World');
    expect(applyValueTransform(10, 'add', 5)).toBe(15);
    expect(applyValueTransform(10, 'subtract', 3)).toBe(7);
    expect(applyValueTransform(4, 'multiply', 2.5)).toBe(10);
    expect(applyValueTransform(3.7, 'round')).toBe(4);
  });

  it('diffs recipe version snapshots accurately', () => {
    const diff = diffRecipeSnapshots(
      { name: 'Old', steps: [{ id: 'a', name: 'A', type: 'log', config: { text: '1' } }, { id: 'b', name: 'B', type: 'log' }] },
      { name: 'New', steps: [{ id: 'a', name: 'A', type: 'log', config: { text: '2' } }, { id: 'c', name: 'C', type: 'task.add' }] },
    );
    expect(diff.metaChanges.map((m) => m.field)).toEqual(['name']);
    expect(diff.added.map((s) => s.id)).toEqual(['c']);
    expect(diff.removed.map((s) => s.id)).toEqual(['b']);
    expect(diff.modified).toEqual([{ id: 'a', name: 'A', type: 'log', fields: ['config'] }]);
  });
});
