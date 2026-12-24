import { expect, it } from 'vitest';
import { asksForNew } from './router.js';

it('opens a form only from a link that asks for it, never from going to a page (F-523, F-524)', () => {
  expect(asksForNew('contact', 'contact')).toBe(true);
  expect(asksForNew('contact', 'deal')).toBe(false);
  expect(asksForNew('contact', undefined)).toBe(false);
  expect(asksForNew(undefined, undefined)).toBe(false);
});
