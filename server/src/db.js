// Database adapters. Both expose the same small interface:
//   query(text, params) -> { rows }   one statement, $1 params
//   exec(sql)                         many statements, no params (migrations)
//   close()
// Production uses Postgres via `pg`. Tests use PGlite (Postgres compiled to WASM, in memory),
// so no database server is needed to run `npm run test:server`.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

// DATE stays a 'YYYY-MM-DD' string (no time zone shifts); NUMERIC becomes a JS number.
const DATE_OID = 1082;
const NUMERIC_OID = 1700;
const parseNumeric = (v) => (v === null ? null : Number(v));

export async function connectPostgres(connectionString) {
  const pg = (await import('pg')).default;
  pg.types.setTypeParser(DATE_OID, (v) => v);
  pg.types.setTypeParser(NUMERIC_OID, parseNumeric);
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX) || 15,
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 30_000,
    connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS) || 10_000,
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  return {
    kind: 'postgres',
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally { client.release(); }
    },
    query: (text, params = []) => pool.query(text, params),
    exec: (sql) => pool.query(sql),
    close: () => pool.end(),
  };
}

export async function connectMemory() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite({ parsers: { [DATE_OID]: (v) => v, [NUMERIC_OID]: parseNumeric } });
  await db.waitReady;
  return {
    kind: 'pglite',
    transaction: (run) => db.transaction(run),
    query: (text, params = []) => db.query(text, params),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
}

export async function connect(url = process.env.DATABASE_URL) {
  if (!url || url === 'memory') return connectMemory();
  return connectPostgres(url);
}

// Applies server/migrations/NNN_*.sql in order, once each.
export async function migrate(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, f), 'utf8');
    await db.exec(`BEGIN;\n${sql}\nINSERT INTO schema_migrations (name) VALUES ('${f}');\nCOMMIT;`);
    applied.push(f);
  }
  return applied;
}
