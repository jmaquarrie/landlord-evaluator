import { describe, expect, it } from 'vitest';
import { arrangeReports, reportSize, isGridSize, snapSize, gridStyle } from './reportWidths.js';
it('reserves the moved position and shifts collisions sideways then down',()=>{
  const size={columns:6,rows:4,x:6,y:0,moved:20};
  expect(reportSize(JSON.parse(JSON.stringify(size)))).toEqual(size);
  expect(isGridSize({...size,x:7})).toBe(false);
  const old={...size,moved:1,height:192};
  const slots=arrangeReports([old,{...old,moved:2},{...size,height:192}]);
  expect(slots.map(r=>[r.x,r.top])).toEqual([[6,192],[0,0],[6,0]]);
});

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
