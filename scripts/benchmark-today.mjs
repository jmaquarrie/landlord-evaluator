// Synthetic only. Compare the former full report path with the single Today tile.
import assert from 'node:assert/strict';
import { connectMemory, migrate } from '../server/src/db.js';
import { FULL_ACCESS } from '../server/src/domain/access.js';
import { booksReport } from '../server/src/domain/books.js';
import { todayBoxes } from '../server/src/domain/todayBoxes.js';
import { PROFIT_THIS_MONTH } from '../src/lib/todayBoxes.js';

const db = await connectMemory();
const now = new Date('2026-06-15T12:00:00Z');
try {
  await migrate(db);
  await db.query("INSERT INTO entities(id,name,kind) VALUES ('bench','Sample','ltd_company')");
  async function measure(run) {
    let queries = 0, rows = 0;
    const value = await run({
      async query(...args) {
        const result = await db.query(...args);
        queries++;
        rows += result.rows.length;
        return result;
      },
    });
    return { value, queries, rows };
  }
  let inserted = 0;
  for (const size of [10, 100, 1000]) {
    while (inserted < size) {
      const batch = Array.from({ length: Math.min(50, size - inserted) }, () => {
        const n = ++inserted;
        return `('line-${n}', 'bench', '2026-06-01', ${n % 2 ? 100 : -25}, 'Sample', '${n % 5 ? 'revenue' : 'capital'}', 'manual')`;
      });
      await db.query(`INSERT INTO ledger_lines(id, entity_id, date, amount, category, capital_or_revenue, source) VALUES ${batch.join(',')}`);
    }
    const report = await measure(async client => (await booksReport(client, { from: '2026-06-01', to: '2026-06-15' })).totals.net);
    const tile = await measure(async client => (await todayBoxes(client, { ids: [PROFIT_THIS_MONTH], access: FULL_ACCESS, now }))[PROFIT_THIS_MONTH]);
    assert.equal(tile.value, report.value);
    assert.equal(tile.queries, 1);
    assert.equal(tile.rows, 1);
    console.log(JSON.stringify({ size, report, tile }));
  }
} finally {
  await db.close();
}
