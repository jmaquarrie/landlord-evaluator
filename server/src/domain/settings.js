// Reading effective-dated settings (rate tables, thresholds, compliance rules).
import { dealStages } from '../../../src/lib/defaults.js';
import { today } from './ids.js';

/** Every setting's value in force on `at` (YYYY-MM-DD), as { key: value }. */
export async function latestSettings(db, at = today()) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (key) key, value, effective_from FROM settings
      WHERE effective_from <= $1 ORDER BY key, effective_from DESC`,
    [at],
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setting(db, key, at = today()) {
  const { rows } = await db.query(
    'SELECT value FROM settings WHERE key = $1 AND effective_from <= $2 ORDER BY effective_from DESC LIMIT 1',
    [key, at],
  );
  return rows[0]?.value;
}

/** Load configured deal pipeline stages in a single query instead of two sequential setting() reads. */
export async function loadDealStages(db, at = today()) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (key) key, value FROM settings
      WHERE key IN ('assumptions', 'app') AND effective_from <= $1
      ORDER BY key, effective_from DESC`,
    [at],
  );
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return dealStages(byKey.assumptions || byKey.app || {});
}

export function addMonths(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
