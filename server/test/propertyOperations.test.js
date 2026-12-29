import { describe, expect, it } from 'vitest';
import { needsOwner, operatingProfile } from '../../src/lib/propertyOperations.js';
import { promiseIn } from '../src/domain/operations.js';

describe('property rules', () => {
  it('keeps zero overrides and requires review at the second-quote boundary', () => {
    const values = {account:{authority:200,quotes:150},'entity:owner':{chase:2},'property:home':{authority:0}};
    const profile = operatingProfile(values,'owner','home');
    expect(profile).toMatchObject({chase:2,authority:0,quotes:150});
    expect(needsOwner(profile,1)).toBe(true);
    expect(needsOwner(values.account,150)).toBe(true);
    expect(needsOwner(values.account,149)).toBe(false);
  });
  it('understands a UK date and ignores quoted correspondence', () => {
    const parse = text => promiseIn(text,'2026-06-11',3);
    expect(parse('We will book a visit on 15/06/2026').due).toBe('2026-06-15');
    expect(parse('I’ll send the report by Friday').due).toBe('2026-06-12');
    expect(parse('The agent agreed to check').due).toBe('2026-06-14');
    expect(parse('Thanks\n> We will send tomorrow')).toBeNull();
  });
});
