import { describe, expect, it } from 'vitest';
import { startsByHand, stepsNaming } from './duplicateRecipe.js';

describe('duplicating for another record (F-431)', () => {
  const recipe = { steps: [
    { id: 'a', name: 'Call them', config: { to: '+44 7700 900123' } },
    { id: 'b', name: 'Email them', config: { to: '{{record.email}}' } },
    { id: 'c', label: 'Note', config: { text: 'Ask sam@example.com' } },
  ] };
  it('finds steps with the old record typed in', () => {
    expect(stepsNaming(recipe, { id: 'contact-1', phone: '07700 900123', email: 'Sam@example.com' })).toEqual(['Call them', 'Note']);
    expect(stepsNaming(recipe, { id: 'contact-2', phone: '07700 900999', email: 'alex@example.com' })).toEqual([]);
    expect(stepsNaming(recipe, null)).toEqual([]);
  });
  it('only leaves a copy on when it starts by hand', () => {
    expect(startsByHand({ trigger: { kind: 'manual' } })).toBe(true);
    expect(startsByHand({ trigger: { kind: 'cron' } })).toBe(false);
  });
});
