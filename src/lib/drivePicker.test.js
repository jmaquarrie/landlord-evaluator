import { expect, it } from 'vitest';
import { googlePickerBlocked } from './drivePicker.js';

it('spots the browsers that block Google’s file picker (F-453)', () => {
  expect(googlePickerBlocked({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
  expect(googlePickerBlocked({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.1 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
  expect(googlePickerBlocked({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131 Safari/537.36', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
  expect(googlePickerBlocked({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36', platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false);
});
