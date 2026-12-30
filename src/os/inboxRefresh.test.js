import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchEmailChanges, watchInbox } from './inboxRefresh.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function hide(hidden) {
  document.hidden = hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

it('coalesces live bursts per permitted channel, suspends in background and cleans up', () => {
  const email = vi.fn();
  const calls = vi.fn();
  const stop = watchInbox(email, calls);
  const live = event => window.dispatchEvent(new CustomEvent('nectar:live-event', { detail: { event } }));
  for (let i = 0; i < 50; i++) live('email');
  vi.advanceTimersByTime(350);
  expect(email).toHaveBeenCalledTimes(1);
  expect(calls).not.toHaveBeenCalled();
  live('call');
  hide(true);
  vi.advanceTimersByTime(120000);
  expect(calls).not.toHaveBeenCalled();
  hide(false);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(email).toHaveBeenCalledTimes(2);
  stop();
  live('call');
  expect(vi.getTimerCount()).toBe(0);
});

it('ignores a late response after hiding, catches up on return and stops after leaving Email', async () => {
  const pending = [];
  const read = vi.fn(signal => new Promise(resolve => pending.push({ signal, resolve })));
  const changed = vi.fn();
  const resume = vi.fn();
  const stop = watchEmailChanges(read, changed, resume);
  hide(true);
  expect(pending[0].signal.aborted).toBe(true);
  hide(false);
  expect(resume).toHaveBeenCalledOnce();
  pending[0].resolve({ changed: true });
  await vi.advanceTimersByTimeAsync(5000);
  expect(changed).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(2);
  pending[1].resolve({ changed: true });
  await vi.advanceTimersByTimeAsync(110);
  expect(changed).toHaveBeenCalledOnce();
  stop();
  expect(pending[2].signal.aborted).toBe(true);
  hide(false);
  expect(read).toHaveBeenCalledTimes(3);
});

it('refreshes only the channel a manager can use', () => {
  const calls = vi.fn();
  const stop = watchInbox(false, calls);
  vi.advanceTimersByTime(60000);
  expect(calls).toHaveBeenCalledOnce();
  stop();
});
