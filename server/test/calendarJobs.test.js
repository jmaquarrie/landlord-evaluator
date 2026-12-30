import { expect, it, vi } from 'vitest';
import { calendarJobs } from '../src/domain/calendarJobs.js';
import { HttpError } from '../src/domain/errors.js';

it('returns immediately, shares an in-flight webhook and discards event details', async () => {
  const jobs = calendarJobs();
  let finish;
  const work = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  const first = jobs.start('out', work);
  await Promise.resolve();
  expect(jobs.start('out', work)).toEqual(first);
  expect(jobs.status(first.job).pending).toBe(true);
  finish({ ok: true, tasks: 3, payload: { private: true } });
  await new Promise(setImmediate);
  expect(work).toHaveBeenCalledTimes(1);
  expect(jobs.status(first.job)).toEqual({ pending: false, result: { ok: true, tasks: 3 } });
  expect(() => jobs.status('lost')).toThrow('Check the calendar');
});

it('keeps the n8n explanation even when a gateway would replace the 502 body', async () => {
  const jobs = calendarJobs();
  const receipt = jobs.start('in', () => { throw new HttpError(502, 'Workflow is off'); });
  await new Promise(setImmediate);
  expect(jobs.status(receipt.job)).toEqual({ pending: false, failure: 'Workflow is off' });
});

it('queues one fresh snapshot for changes made during delivery', async () => {
  const jobs = calendarJobs();
  let finish;
  const send = vi.fn(() => ({ ok: true, tasks: 2 }));
  const first = jobs.start('out', () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  const next = jobs.start('out', send, { changed: true });
  expect(next.job).not.toBe(first.job);
  expect(jobs.start('out', send, { changed: true })).toEqual(next);
  expect(send).not.toHaveBeenCalled();
  finish({ ok: true });
  await new Promise(setImmediate);
  expect(send).toHaveBeenCalledOnce();
  expect(jobs.status(next.job).result.tasks).toBe(2);
});

it('does not resend after an unconfirmed delivery, even when edits are queued', async () => {
  const jobs = calendarJobs();
  const send = vi.fn();
  jobs.start('out', async () => ({ ok: false, status: 502 }));
  const later = jobs.start('out', send, { changed: true });
  await new Promise(setImmediate);
  expect(send).not.toHaveBeenCalled();
  expect(jobs.status(later.job).failure).toContain('Check n8n');
});
