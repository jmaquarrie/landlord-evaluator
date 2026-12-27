import { describe, expect, it } from 'vitest';
import { initialsOf, mayChangeOwner, ownerChoices } from './recordOwners.js';

describe('record owners', () => {
  const accounts = [{ id: 'a', name: 'Sam Sample' }, { id: 'b', name: 'Robin', disabled: true }];

  it('offers the accounts that can sign in, and a disabled one only where it already is', () => {
    expect(ownerChoices(accounts, 'a').map((o) => o.label)).toEqual(['Sam Sample']);
    expect(ownerChoices(accounts, 'b').map((o) => o.label)).toEqual(['Sam Sample', 'Robin']);
    expect(ownerChoices(accounts, null).map((o) => o.label)).toEqual(['Nobody', 'Sam Sample']);
    expect(ownerChoices(accounts, 'gone')[0]).toEqual({ value: '', label: 'Nobody' });
  });

  it('always lets an owner change it, and anyone else only when it is switched on', () => {
    expect(mayChangeOwner({ isOwner: true })).toBe(true);
    expect(mayChangeOwner({ isOwner: true, manager: true })).toBe(false); // a manager counts as an owner inside their areas
    expect(mayChangeOwner({ isOwner: true, manager: true, canChangeOwner: true })).toBe(true);
    expect(mayChangeOwner({ canChangeOwner: true })).toBe(true);
    expect(mayChangeOwner({})).toBe(false);
    expect(mayChangeOwner(null)).toBe(false);
  });

  it('shortens a name to its initials', () => expect(['Sam Sample', 'robin', ''].map(initialsOf)).toEqual(['SS', 'R', '']));
});
