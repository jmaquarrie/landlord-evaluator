// Synthetic only. No external services, production credentials or existing database.
import assert from 'node:assert/strict';
import { connectMemory, migrate } from '../server/src/db.js';
import { syncRentLedger } from '../server/src/domain/rentLedger.js';

const db = await connectMemory();
try {
  await migrate(db);
  await db.query("INSERT INTO entities(id,name,kind) VALUES ('benchmark','Sample','ltd_company')");
  let queries = 0;
  const measured = {
    transaction: (run) => db.transaction((tx) => run({
      query(...args) { queries++; return tx.query(...args); },
    })),
  };
  let previous = 0;
  for (const size of [10, 100, 1000]) {
    await db.query(`INSERT INTO properties(id,name,entity_id)
      SELECT 'home-'||i,'Sample '||i,'benchmark' FROM generate_series($1::int,$2::int) i`, [previous + 1, size]);
    await db.query(`INSERT INTO tenancies(id,property_id,start_on,rent,rent_due_day)
      SELECT 'tenant-'||i,'home-'||i,'2025-01-01',1000,1 FROM generate_series($1::int,$2::int) i`, [previous + 1, size]);
    previous = size;
    for (const mode of ['initial', 'repeat']) {
      queries = 0;
      const start = performance.now();
      const result = await syncRentLedger(measured, { entityIds: ['benchmark'], asOf: '2026-04-16' });
      assert.equal(result.synced, size * 6);
      assert.equal(result.summary.expected, size * 6000);
      console.log(JSON.stringify({ size, mode, queries, ms: Math.round(performance.now() - start) }));
    }
  }
} finally { await db.close(); }
