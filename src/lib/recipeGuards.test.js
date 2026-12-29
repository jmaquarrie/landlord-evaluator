import { describe, expect, it } from 'vitest';
import { callHoursText, hoursText, mergeChecks, recipeGuards, safetyScore, stepsToContinue } from './recipeGuards.js';

const guard = (list, label) => list.find((g) => g.label === label)?.detail;

describe('recipe guards (F-307)', () => {
  it('lists only what the steps can do', () => {
    const quiet = recipeGuards({ steps: [{ type: 'log' }], limits: { maxSpendGBP: 0 } });
    expect(guard(quiet, 'Call hours')).toBeUndefined();
    expect(guard(quiet, 'Money')).toBe('No spending. It cannot agree a price or booking.');
    expect(guard(quiet, 'Your approval')).toBe('Nothing in it needs your answer.');
    const texts = { steps: [{ type: 'sms.send' }] };
    expect(recipeGuards(texts)[0]).toMatchObject({ value: 'Before each message', look: false });
    expect(recipeGuards({ ...texts, send_override: { by: 'owner' } })[0]).toMatchObject({ value: 'Sends without asking', look: true });
  });

  it('uses the stricter of the recipe and Settings', () => {
    const list = recipeGuards(
      { steps: [{ type: 'call.place' }, { type: 'approval.ask' }], limits: { maxCallsPerRun: 9, maxCallMinutes: 4, maxSpendGBP: 2 } },
      { settings: { defaultMaxCallsPerRun: 3, defaultMaxCallMinutes: 8, callAnyTime: true } },
    );
    expect(guard(list, 'Call limits')).toContain('Up to 3 calls, 4 minutes each');
    expect(guard(list, 'Call hours')).toBe('Any time. The hours are off in Settings.');
    expect(guard(list, 'Money')).toContain('£2');
    expect(guard(list, 'Your approval')).toContain('1 step ');
  });

  it('describes hours and scores problems', () => {
    expect(hoursText({ start: '08:00', end: '20:00', days: [1, 2, 3, 4, 5, 6, 7] })).toBe('08:00–20:00, every day');
    expect(callHoursText({}, { callHours: { start: '10:00', end: '12:00', days: [2, 4] } })).toBe('10:00–12:00, Tue, Thu, and within 09:00–18:00, Mon–Sat');
    expect(safetyScore({ errors: [1], warnings: [1] })).toBe(70);
    expect(safetyScore(null)).toBe(100);
  });
});

it('finds the steps added below a finished run (F-304)', () => {
  const s = (id) => ({ id });
  expect(stepsToContinue([s('a'), s('b'), s('c')], [s('a')]).map((x) => x.id)).toEqual(['b', 'c']);
  expect(stepsToContinue([s('new'), s('a')], [s('a')])).toEqual([]);
});

it('scores a run the same as the editor does (F-428)', () => {
  const local = { errors: [], warnings: [{ message: 'No duration set' }] };
  expect(safetyScore(mergeChecks({ valid: true, errors: [], warnings: [] }, local))).toBe(90);
  expect(mergeChecks({ errors: ['Bad'], warnings: [] }, local).errors).toEqual([{ message: 'Bad' }]);
});
