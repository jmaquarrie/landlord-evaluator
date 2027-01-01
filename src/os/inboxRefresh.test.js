import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setStreamConnected } from './refreshFallback.js';
import { watchEmailChanges, watchInbox } from './inboxRefresh.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
});
afterEach(() => {
  setStreamConnected(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function hide(hidden) {
  document.hidden = hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

it('slows safety checks while connected and resumes on disconnect or visibility', () => {
  const email = vi.fn();
  const stop = watchInbox(email, false);
  setStreamConnected(true);
  vi.advanceTimersByTime(299999);
  expect(email).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(email).toHaveBeenCalledOnce();
  hide(true);
  vi.advanceTimersByTime(300000);
  expect(email).toHaveBeenCalledOnce();
  hide(false);
  setStreamConnected(false);
  vi.advanceTimersByTime(60000);
  expect(email).toHaveBeenCalledTimes(3);
  stop();
  vi.advanceTimersByTime(300000);
  expect(email).toHaveBeenCalledTimes(3);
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

it('suspends the email long poll while live and keeps reminder checks on time', () => {
  setStreamConnected(true);
  const read = vi.fn(() => new Promise(() => {}));
  const refresh = vi.fn();
  const stop = watchEmailChanges(read, vi.fn(), vi.fn());
  const stopCounts = watchInbox(refresh, false, true);
  vi.advanceTimersByTime(60000);
  expect(refresh).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
  setStreamConnected(false);
  expect(read).toHaveBeenCalledOnce();
  stop();
  stopCounts();
});
