import { describe, expect, it } from 'vitest';
import { dropIndex, makeRoom, moveItem, reorderRanks } from './reorder.js';
import { moveStage, projectStages, stageMatches } from './projectStages.js';

const rows = [0, 40, 80, 120].map((start) => ({ start, size: 40 }));

describe('drag to reorder', () => {
  it('finds where a dragged row lands, and holds it in place for small moves', () => {
    expect(dropIndex(rows, 0, 10)).toBe(0);
    expect(dropIndex(rows, 0, 25)).toBe(1);
    expect(dropIndex(rows, 0, 500)).toBe(3);
    expect(dropIndex(rows, 3, -70)).toBe(1);
    expect(dropIndex(rows, 2, -500)).toBe(0);
  });

  it('moves the rows in between aside, gaps included', () => {
    expect([0, 1, 2, 3].map((i) => makeRoom(rows, 0, 2, i))).toEqual([0, -40, -40, 0]);
    expect([0, 1, 2, 3].map((i) => makeRoom(rows, 3, 1, i))).toEqual([0, 40, 40, 0]);
    const spaced = [{ start: 0, size: 30 }, { start: 40, size: 90 }];
    expect(makeRoom(spaced, 0, 1, 1)).toBe(-40);
    expect(makeRoom(spaced, 1, 0, 0)).toBe(100);
  });

  const apply = (ranks, from, to) => {
    const next = reorderRanks(ranks, from, to);
    return ranks.map((rank, i) => ({ i, rank: next.get(i) ?? rank })).sort((a, b) => a.rank - b.rank).map((x) => x.i);
  };
  it('saves only the moved row when there is room', () => {
    expect([...reorderRanks([10, 20, 30], 2, 1)]).toEqual([[2, 15]]);
    expect(apply([10, 20, 30], 0, 2)).toEqual([1, 2, 0]);
    expect(apply([10, 20, 30], 2, 0)).toEqual([2, 0, 1]);
    expect(reorderRanks([10, 20], 1, 1).size).toBe(0);
  });
  it('numbers the list again when tasks share a creation time', () => {
    const same = [5, 5, 5, 5];
    for (let from = 0; from < 4; from += 1) {
      for (let to = 0; to < 4; to += 1) expect(apply(same, from, to)).toEqual(moveItem([0, 1, 2, 3], from, to));
    }
  });
});

describe('project stages', () => {
  const template = { body: { stages: [{ name: 'Survey' }, { name: 'Works' }, { name: 'Sign off' }] } };
  const tasks = [{ stage: 'Works' }, { stage: 'Snagging' }, { stage: null }];
  it('uses the saved order, then the template, then new stages', () => {
    expect(projectStages({ template, tasks })).toEqual(['Survey', 'Works', 'Sign off', 'Snagging']);
    expect(projectStages({ template, tasks, order: ['Snagging', 'Gone', 'Works'] })).toEqual(['Snagging', 'Works', 'Survey', 'Sign off']);
  });
  it('keeps hidden stages when the visible ones are dragged', () => {
    const all = ['A', 'hidden', 'B', 'C'];
    expect(moveStage(all, ['A', 'B', 'C'], 2, 0)).toEqual(['C', 'A', 'hidden', 'B']);
    expect(moveStage(all, ['A', 'B', 'C'], 0, 2)).toEqual(['hidden', 'B', 'C', 'A']);
    expect(moveStage(all, ['A', 'B', 'C'], 1, 1)).toEqual(all);
  });
  it('offers existing stages while typing and a new one only when none is the same', () => {
    expect(stageMatches(['Survey', 'Damp works'], 'damp')).toEqual({ matches: ['Damp works'], exact: null, create: 'damp' });
    expect(stageMatches(['Survey', 'Damp works'], ' survey ')).toMatchObject({ exact: 'Survey', create: null });
    expect(stageMatches(['Survey'], '')).toEqual({ matches: ['Survey'], exact: null, create: null });
  });
});
