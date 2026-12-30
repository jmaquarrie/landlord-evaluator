import { randomUUID } from 'node:crypto';
import { HttpError, notFound } from './errors.js';

// Receipts contain no event payload. Losing the process loses the receipt.
// Repeated manual clicks share a job. Edits made after its snapshot need a fresh
// snapshot, so coalesce those edits behind it. Never replay an uncertain send.
export function calendarJobs() {
  const pending = new Map();
  const receipts = new Map();

  function create(work) {
    const receipt = { job: randomUUID(), pending: true };
    receipts.set(receipt.job, receipt);
    return { work, receipt };
  }

  function finish(task, outcome) {
    const { job } = task.receipt;
    receipts.set(job, { pending: false, ...outcome });
    setTimeout(() => receipts.delete(job), 120000).unref();
  }

  async function run(key, task) {
    pending.set(key, task);
    let success = false;
    try {
      const { payload, ...summary } = await Promise.resolve().then(task.work);
      success = summary.ok === true;
      finish(task, { result: summary });
    } catch (error) {
      finish(task, { failure: error instanceof HttpError
        ? error.message : 'Calendar sync failed. Check the NectarOS server log and the last n8n execution before retrying.' });
    }
    pending.delete(key);
    if (task.next) {
      if (success) void run(key, task.next);
      else finish(task.next, { failure: 'An earlier calendar sync was not confirmed. Check n8n before sending the latest edits.' });
    }
  }

  return {
    start(key, work, { changed = false } = {}) {
      const current = pending.get(key);
      if (current) {
        if (changed) current.next ??= create(work);
        return (current.next || current).receipt;
      }
      const first = create(work);
      void run(key, first);
      return first.receipt;
    },
    status(id) {
      if (!receipts.has(id)) throw notFound('Sync status expired or NectarOS restarted. Check the calendar and n8n execution before retrying.');
      return receipts.get(id);
    },
  };
}
