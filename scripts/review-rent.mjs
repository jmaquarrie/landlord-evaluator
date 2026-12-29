// Compare existing entries against current evidence. No writes, migrations or outbound actions.
import { connect } from '../server/src/db.js';
import { reviewRent } from '../server/src/domain/rentLedger.js';

if (!process.env.DATABASE_URL || process.env.DATABASE_URL === 'memory') throw new Error('Set DATABASE_URL to a review database.');
const db = await connect();
try {
  await db.transaction(async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows } = await tx.query('SELECT DISTINCT period_month FROM rent_ledger_entries ORDER BY 1');
    for (const { period_month: month } of rows) {
      const { entries, gone = [] } = await reviewRent(tx, { fromMonth: month, toMonth: month });
      for (const entry of entries) {
        if (entry.before && JSON.stringify(entry.before) !== JSON.stringify(entry.after)) console.log(JSON.stringify(entry));
      }
      for (const id of gone) console.log(JSON.stringify({ id, month, reason: 'Outside tenancy' }));
    }
  });
} finally { await db.close(); }
