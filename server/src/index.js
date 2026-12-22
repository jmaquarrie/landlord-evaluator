// Starts the server: node server/src/index.js (see .env.example for settings).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, migrate } from './db.js';
import { buildApp } from './app.js';
import { purgeArchived } from './domain/records.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = process.env;

if (env.NODE_ENV === 'production' && (!env.DATABASE_URL?.trim() || env.DATABASE_URL.trim() === 'memory')) {
  throw new Error('Set DATABASE_URL to a persistent PostgreSQL database before starting NectarOS in production.');
}

const db = await connect(env.DATABASE_URL);
const applied = await migrate(db);
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);
if (db.kind === 'pglite') console.warn('DATABASE_URL not set: using an in-memory database. Data is lost on restart.');

const app = await buildApp({
  db,
  attachmentsDir: env.ATTACHMENTS_DIR || path.join(root, 'data/attachments'),
  apiToken: env.API_TOKEN || undefined,
  staticDir: env.STATIC_DIR || path.join(root, 'dist'),
  maxUploadMb: Number(env.MAX_UPLOAD_MB) || 50,
  logger: true,
  runEngagement: env.ENGAGEMENT_WORKER !== 'off',
  runScheduled: env.DEAL_RESEARCH_WORKER !== 'off',
  runRecipes: env.RECIPE_WORKER !== 'off',
  runAlerts: env.ALERT_WORKER !== 'off',
});

// Contacts archived longer than Settings > archive.contactDays are deleted for good, twice a day.
const purge = () => purgeArchived(db).then((r) => r.purged && app.log.info(`Purged ${r.purged} archived contacts`)).catch((e) => app.log.error(e));
const cleanDeals=()=>app.cleanClosedFiles().catch(e=>app.log.error(e));
cleanDeals();
setInterval(cleanDeals,12*3600*1000).unref();
purge();
setInterval(purge, 12 * 3600 * 1000).unref();

await app.listen({ host: env.HOST || '0.0.0.0', port: Number(env.PORT) || 8787 });

// A normal service restart should cancel in-flight web requests and release
// research claims before the next process starts.
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await app.close();
    await db.close();
  } catch (err) {
    app.log.error(err);
    process.exitCode = 1;
  }
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
