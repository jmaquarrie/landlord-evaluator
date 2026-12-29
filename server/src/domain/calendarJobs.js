import { randomUUID } from 'node:crypto';
import { HttpError, notFound } from './errors.js';

// Short-lived receipts for interactive syncs. Losing the process loses the receipt.
// Never replay a POST just because the browser lost contact with the gateway.
export function calendarJobs() {
  const pending = new Map();
  const receipts = new Map();
  return {
    start(key, work) {
      if (pending.has(key)) return pending.get(key);
      const receipt = { job: randomUUID(), pending: true };
      pending.set(key, receipt);
      receipts.set(receipt.job, receipt);
      Promise.resolve().then(work).then((result) => {
        const { payload, ...summary } = result;
        receipts.set(receipt.job, { pending: false, result: summary });
      }).catch((error) => {
        receipts.set(receipt.job, { pending: false, failure: error instanceof HttpError
          ? error.message : 'Calendar sync failed. Check the NectarOS server log and the last n8n execution before retrying.' });
      }).finally(() => {
        pending.delete(key);
        setTimeout(() => receipts.delete(receipt.job), 120000).unref();
      });
      return receipt;
    },
    status(id) {
      if (!receipts.has(id)) throw notFound('Sync status expired or NectarOS restarted. Check the calendar and n8n execution before retrying.');
      return receipts.get(id);
    },
  };
}
