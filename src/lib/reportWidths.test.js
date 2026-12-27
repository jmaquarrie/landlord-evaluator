import { describe, expect, it } from 'vitest';
import { isWide, widthAfterDrag } from './reportWidths.js';

const row = { left: 100, width: 1000 };
const left = { left: 100, width: 492 };
const right = { left: 608, width: 492 };
const full = { left: 100, width: 1000 };

describe('making a report half or full width (F-590)', () => {
  it('keeps what you chose, or how the report starts', () => {
    expect(isWide({ a: 2 }, 'a')).toBe(true);
    expect(isWide({ a: 1 }, 'a', true)).toBe(false);
    expect(isWide(undefined, 'a', true)).toBe(true);
    expect(isWide({}, 'a')).toBe(false);
  });
  it('needs more than a nudge, then follows the pointer', () => {
    expect(widthAfterDrag({ box: left, row, wide: false, by: 40 })).toEqual({ left: 100, width: 532, wide: false });
    expect(widthAfterDrag({ box: left, row, wide: false, by: 200 })).toEqual({ left: 100, width: 692, wide: true });
    expect(widthAfterDrag({ box: full, row, wide: true, by: -60 }).wide).toBe(true);
    expect(widthAfterDrag({ box: full, row, wide: true, by: -300 })).toEqual({ left: 100, width: 700, wide: false });
  });
  it('never leaves its row', () => {
    expect(widthAfterDrag({ box: left, row, wide: false, by: 5000 }).width).toBe(1000);
    expect(widthAfterDrag({ box: left, row, wide: false, by: -300 })).toEqual({ left: 100, width: 492, wide: false });
    expect(widthAfterDrag({ box: full, row, wide: true, by: -5000 }).width).toBe(500);
    expect(widthAfterDrag({ box: full, row, wide: true, by: 90 }).width).toBe(1000);
  });
  it('grows the one on the right to the left', () => {
    expect(widthAfterDrag({ box: right, row, wide: false, by: 200 })).toEqual({ left: 408, width: 692, wide: true });
    expect(widthAfterDrag({ box: right, row, wide: false, by: -200 })).toEqual({ left: 408, width: 692, wide: true });
  });
});
