import { describe, expect, it } from 'vitest';
import { contactRecipes } from './contactRecipes.js';

const keys = (list) => list.map((i) => i.key);

describe('recipes on a contact page', () => {
  const recipe = { id: 'r1', name: 'Yearly check-in', is_one_shot: false };
  const shot = { id: 's1', name: 'Call about the boiler', is_one_shot: true };

  it('files a finished one shot under complete, and nowhere else', () => {
    const out = contactRecipes([recipe, shot], [{ id: 'a', recipe_id: 's1', status: 'completed' }]);
    expect(keys(out.active)).toEqual(['recipe:r1']);
    expect(keys(out.complete)).toEqual(['run:a']);
    expect(out.complete[0].recipe).toBe(shot);
  });

  it('keeps a one shot that has only been practised as not run yet', () => {
    const out = contactRecipes([shot], [{ id: 'a', recipe_id: 's1', status: 'completed', dry_run: true }]);
    expect(keys(out.active)).toEqual(['recipe:s1']);
  });

  it('shows a recipe in progress once, as its run', () => {
    const out = contactRecipes([recipe, shot], [
      { id: 'b', recipe_id: 's1', status: 'waiting' },
      { id: 'c', recipe_id: 'r1', status: 'awaiting_approval' },
      { id: 'd', recipe_id: 'other', status: 'failed' },
    ]);
    expect(keys(out.active)).toEqual(['run:b', 'run:c']);
    expect(keys(out.complete)).toEqual(['run:d']);
  });
});
