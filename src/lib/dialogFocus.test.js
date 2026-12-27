import { expect, it } from 'vitest';
import { wrapTab } from './dialogFocus.js';

it('Tab goes round inside a panel and never out of it', () => {
  const [a, b, c] = [{}, {}, {}];
  expect(wrapTab([a, b, c], c, false)).toBe(a);
  expect(wrapTab([a, b, c], a, true)).toBe(c);
  expect(wrapTab([a, b, c], b, false)).toBeNull();
  // From the panel itself, or after what had focus has gone.
  expect(wrapTab([a, b, c], {}, true)).toBe(c);
  expect(wrapTab([a, b, c], null, false)).toBe(a);
  expect(wrapTab([], null, false)).toBeNull();
});
