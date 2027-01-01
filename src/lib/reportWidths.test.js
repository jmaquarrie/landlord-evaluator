import { describe, expect, it } from 'vitest';
import { reportSize, isGridSize, snapSize, gridStyle } from './reportWidths.js';

describe('report grid', () => {
  it('preserves legacy half and full layouts and automatic height', () => {
    expect(reportSize(1,true)).toEqual({columns:6,rows:0});
    expect(reportSize(2)).toEqual({columns:12,rows:0});
    expect(reportSize(undefined,true)).toEqual(reportSize(2));
  });
  it('snaps each axis independently and accounts for the gutter', () => {
    const size = snapSize(reportSize(1),224,2,0);
    expect(size).toEqual({columns:8,rows:0});
    expect(snapSize(size,224,-4,1)).toEqual({columns:4,rows:6});
    expect(gridStyle(snapSize(size,224,0,-1))['--report-height']).toBe('176px');
    expect(snapSize(size,224,-100,-100)).toEqual({columns:3,rows:3});
    expect(snapSize(size,224,100,100)).toEqual({columns:12,rows:60});
  });
  it('validates saved sizes', () => {
    expect(isGridSize({columns:4,rows:0})).toBe(true);
    for (const columns of [null,1,5.5,13,'6']) expect(isGridSize({columns,rows:4})).toBe(false);
    for (const rows of [-1,1,2,4.5,61]) expect(isGridSize({columns:8,rows})).toBe(false);
  });
});
