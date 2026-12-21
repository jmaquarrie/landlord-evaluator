import { describe, expect, it } from 'vitest';
import { doorAt, locationName, overlaps, removeItem, snap, targetAt, unplacedTasks, validOpenings, withOpeningIds } from './floorPlan.js';

const wall = { id: 'one', a: { x: 1, y: 1 }, b: { x: 5, y: 1 }, openings: [] };
describe('metre plans', () => {
  it('snaps to endpoints, edges and quarter metres', () => {
    expect(snap({ x: 1.13, y: 1 }, [wall], 0.25, 0.2)).toEqual(wall.a);
    expect(snap({ x: 2.7, y: 1.2 }, [wall], 0.25, 0.3)).toEqual({ x: 2.75, y: 1 });
    expect(snap({ x: 1.77, y: 4.76 }, [], 0.25, 0.2)).toEqual({ x: 1.75, y: 4.75 });
  });
  it('allows joins but rejects retracing a wall', () => {
    expect(overlaps(wall, { a: wall.b, b: { x: 6, y: 1 } })).toBe(false);
    expect(overlaps(wall, { a: wall.b, b: { x: 4, y: 1 } })).toBe(true);
    expect(overlaps(wall, { a: { x: 2, y: 1 }, b: { x: 2, y: 2 } })).toBe(false);
  });
  it('keeps openings apart and within the wall', () => {
    const valid = (...positions) => validOpenings({ ...wall, openings: positions.map((t) => ({ t, width: 1 })) });
    expect(valid(0.75, 0.25)).toBe(true);
    expect(valid(0.2, 0.3)).toBe(false);
    expect(valid(0.95)).toBe(false);
  });
  it('requires an existing wall or canonical in-bounds square', () => {
    const floor = { walls: [wall] };
    expect(locationName(floor, 'wall-one')).toContain('4.00 m');
    expect(locationName(floor, 'cell-49-0')).toBe('Square 50, 1');
    for (const key of ['wall-two', 'cell-00-1', 'cell-50-3', 'cell-1--1']) expect(locationName(floor, key)).toBeNull();
  });
});

describe('removing things and keeping their maintenance', () => {
  const door = { id: 'd', type: 'door', t: 0.5, width: 1 };
  const floor = {
    id: 'ground',
    walls: [{ ...wall, openings: [door] }],
    rooms: [],
    notes: { 'wall-one': { description: 'White', colour: null }, 'opening-d': { description: 'Oak', colour: null }, 'cell-1-1': { description: 'Tiles', colour: null } },
  };
  const job = (key, more) => ({ id: key, plan_location: { floorId: 'ground', key }, ...more });
  const tasks = [job('wall-one'), job('opening-d'), job('cell-1-1'), job('opening-d', { done_at: '2026-01-01' })];

  it('gives old doors and windows stable, unique ids', () => {
    const old = [{ ...floor, walls: [{ ...wall, openings: [{ type: 'door', t: 0.2, width: 1 }, { id: 'one-0', type: 'window', t: 0.7, width: 1 }] }] }];
    const ids = withOpeningIds(old)[0].walls[0].openings.map((o) => o.id);
    expect(ids).toEqual(['one-1', 'one-0']);
    expect(withOpeningIds(old)).toEqual(withOpeningIds(old));
  });
  it('removes a door with its finish and leaves its open job to place', () => {
    const next = removeItem(floor, 'opening-d');
    expect(next.walls[0].openings).toEqual([]);
    expect(Object.keys(next.notes)).toEqual(['wall-one', 'cell-1-1']);
    expect(unplacedTasks(floor, tasks)).toEqual([]);
    expect(unplacedTasks(next, tasks)).toEqual([tasks[1]]);
  });
  it('removes a wall with its doors, leaving jobs on both to place', () => {
    const next = removeItem(floor, 'wall-one');
    expect(next.walls).toEqual([]);
    expect(Object.keys(next.notes)).toEqual(['cell-1-1']);
    expect(unplacedTasks(next, tasks)).toEqual(tasks.slice(0, 2));
  });
  it('finds the door, wall or square under the pointer', () => {
    expect(targetAt(floor, { x: 3, y: 1.1 }, 0.3).key).toBe('opening-d');
    expect(targetAt(floor, { x: 1.5, y: 1.1 }, 0.3).key).toBe('wall-one');
    expect(targetAt(floor, { x: 1.5, y: 2.5 }, 0.3).key).toBe('cell-1-2');
  });
  it('finds a door by the side it swings to', () => {
    const below = { x: 2.8, y: 1.6 }, above = { x: 2.8, y: 0.4 };
    expect(doorAt(floor, below, 0.3)?.key).toBe('opening-d');
    expect(doorAt(floor, above, 0.3)).toBeNull();
    const flipped = { ...floor, walls: [{ ...wall, openings: [{ ...door, flip: true }] }] };
    expect(doorAt(flipped, above, 0.3)?.key).toBe('opening-d');
    expect(doorAt(flipped, below, 0.3)).toBeNull();
  });
});
