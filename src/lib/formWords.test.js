import { describe, expect, it } from 'vitest';
import { filledIn, needsOwnFields, stillNeeds, thingIn } from './formWords.js';

describe('what a popup says about itself', () => {
  it('names what is missing in one sentence, and says nothing when nothing is', () => {
    expect(stillNeeds(['a name', false, 'a date'])).toBe('Still needs a name and a date');
    expect(stillNeeds(['a name', 'a date', 'an owner'])).toBe('Still needs a name, a date and an owner');
    expect(stillNeeds('a name')).toBe('Still needs a name');
    expect(stillNeeds([false, null, ''])).toBe(null);
    expect(stillNeeds(undefined)).toBe(null);
  });
  it('counts what is filled in, a nought included', () => {
    expect(filledIn(['', null, undefined, false, [], 0, 'x', ['y'], true])).toBe(4);
    expect(filledIn()).toBe(0);
  });
  it('asks for a required custom field that is empty, never a yes or no or an archived one', () => {
    const defs = [
      { key: 'a', label: 'Key safe', required: true }, { key: 'b', label: 'Garden', required: true, type: 'boolean' },
      { key: 'c', label: 'Old', required: true, archived: true }, { key: 'd', label: 'Colour' }, { key: 'e', label: 'Meter', required: true },
    ];
    expect(needsOwnFields(defs, { e: '12' })).toEqual(['Key safe']);
    expect(needsOwnFields(undefined)).toEqual([]);
  });
  it('knows what a button is about', () => {
    expect(['Add loan', 'Add a rent', 'Edit property', 'Record visit · 12 Sample Street'].map(thingIn)).toEqual(['loan', 'rent', 'property', 'visit']);
  });
});
