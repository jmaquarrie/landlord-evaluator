import { describe, expect, it } from 'vitest';
import { locationName, overlaps, snap, validOpenings } from './floorPlan.js';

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
