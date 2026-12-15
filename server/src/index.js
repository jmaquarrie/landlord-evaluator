// Starts the server: node server/src/index.js (see .env.example for settings).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, migrate } from './db.js';
import { buildApp } from './app.js';
import { purgeArchived } from './domain/records.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = process.env;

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
});

// Contacts archived longer than Settings > archive.contactDays are deleted for good, twice a day.
const purge = () => purgeArchived(db).then((r) => r.purged && app.log.info(`Purged ${r.purged} archived contacts`)).catch((e) => app.log.error(e));
purge();
setInterval(purge, 12 * 3600 * 1000).unref();

await app.listen({ host: env.HOST || '0.0.0.0', port: Number(env.PORT) || 8787 });
