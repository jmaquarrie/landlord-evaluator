import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { afterHold } from './holdToDrag.js';

let on;
const press = (pointerType) => ({ pointerId: 1, pointerType, clientX: 10, clientY: 10 });
const fire = (type, e) => (on[type] || []).slice().forEach((f) => f({ pointerId: 1, preventDefault() {}, ...e }));
beforeEach(() => {
  vi.useFakeTimers();
  on = {};
  vi.stubGlobal('window', {
    addEventListener: (t, f) => (on[t] ||= []).push(f),
    removeEventListener: (t, f) => { on[t] = (on[t] || []).filter((x) => x !== f); },
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('starts at once with a mouse and after a whole second with a finger', () => {
  const begin = vi.fn();
  afterHold(press('mouse'), begin);
  expect(begin).toHaveBeenCalledTimes(1);
  afterHold(press('touch'), begin);
  vi.advanceTimersByTime(990);
  expect(begin).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(20);
  expect(begin).toHaveBeenCalledTimes(2);
});

it('gives up when the finger lifts or swipes first', () => {
  const begin = vi.fn();
  afterHold(press('touch'), begin);
  fire('pointerup');
  vi.advanceTimersByTime(2000);
  afterHold(press('touch'), begin);
  fire('pointermove', { clientX: 10, clientY: 60 });
  vi.advanceTimersByTime(2000);
  expect(begin).not.toHaveBeenCalled();
});
