// Starts the server: node server/src/index.js (see .env.example for settings).
import {readFile} from 'node:fs/promises';
import {recordReleases} from './domain/feedbackReleases.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, migrate } from './db.js';
import { buildApp, parseTrustProxy } from './app.js';
import { retagAll } from './domain/freeagentMirror.js';
import { syncLicences } from './domain/licences.js';
import { sealStored } from './domain/protection.js';
import { keepMonth } from './domain/performance.js';
import { purgeArchived } from './domain/records.js';
import { buildMcpGateway } from './mcp/gateway.js';

// A forgotten error in the background must not take the whole app down with it.
process.on('unhandledRejection', (err) => console.error('Background error', err));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = process.env;

if (env.NODE_ENV === 'production' && (!env.DATABASE_URL?.trim() || env.DATABASE_URL.trim() === 'memory')) {
  throw new Error('Set DATABASE_URL to a persistent PostgreSQL database before starting NectarOS in production.');
}

const db = await connect(env.DATABASE_URL);
const applied = await migrate(db);
if(env.FEEDBACK_RELEASE_SYNC==='true'){
  const releases=JSON.parse(await readFile(path.join(root,'src/lib/changelog.json'),'utf8'));
  await recordReleases(db,releases).catch(error=>console.error('Feedback release sync failed',error.message));
}
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);
if (db.kind === 'pglite') console.warn('DATABASE_URL not set: using an in-memory database. Data is lost on restart.');

const app = await buildApp({
  db,
  attachmentsDir: env.ATTACHMENTS_DIR || path.join(root, 'data/attachments'),
  apiToken: env.API_TOKEN || undefined,
  staticDir: env.STATIC_DIR || path.join(root, 'dist'),
  maxUploadMb: Number(env.MAX_UPLOAD_MB) || 50,
  logger: true,
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  runEngagement: env.ENGAGEMENT_WORKER !== 'off',
  runScheduled: env.DEAL_RESEARCH_WORKER !== 'off',
  runRecipes: env.RECIPE_WORKER !== 'off',
  runAlerts: env.ALERT_WORKER !== 'off',
  runAutopilot: env.AUTOPILOT_WORKER !== 'off',
});

// Contacts archived longer than Settings > archive.contactDays are deleted for good, twice a day.
const purge = () => purgeArchived(db).then((r) => r.purged && app.log.info(`Purged ${r.purged} archived contacts`)).catch((e) => app.log.error(e));
const cleanDeals=()=>app.cleanClosedFiles().catch(e=>app.log.error(e));
cleanDeals();
setInterval(cleanDeals,12*3600*1000).unref();
purge();
sealStored(db).then((n) => n && app.log.info(`Encrypted ${n} saved keys`)).catch((e) => app.log.error(e));
retagAll(db).catch((e) => app.log.error(e));
syncLicences(db).then((r) => r.added && app.log.info(`Added ${r.added} licence checks`)).catch((e) => app.log.error(e));
setInterval(purge, 12 * 3600 * 1000).unref();
// Month-end figures for the trend in Finance > Reports. Each run replaces this month's, so the last one stays.
const keepFigures = () => keepMonth(db).catch((e) => app.log.error(e));
keepFigures();
setInterval(keepFigures, 12 * 3600 * 1000).unref();
import { repeatDue } from './domain/salesInvoices.js';
const repeatInvoices = () => repeatDue(db).catch(error=>app.log.error(error));
repeatInvoices();
setInterval(repeatInvoices, 3600000).unref();

await app.listen({ host: env.HOST || '0.0.0.0', port: Number(env.PORT) || 8787 });

// Outside agents get their own port, so it can be opened to the internet without opening this app.
// A fault here must not stop the app.
let gateway = null;
if (env.MCP_PORT) {
  try {
    if (Number(env.MCP_PORT) === (Number(env.PORT) || 8787)) throw new Error('MCP_PORT must be different from PORT');
    gateway = buildMcpGateway({ db, logs: app.logs, publicUrl: env.MCP_PUBLIC_URL?.trim() || '' });
    await gateway.listen({ host: env.MCP_HOST || '127.0.0.1', port: Number(env.MCP_PORT) });
    Object.assign(app.mcp, { running: true, url: env.MCP_PUBLIC_URL?.trim() || null });
    app.log.info(`Outside agents can connect on port ${env.MCP_PORT}`);
  } catch (err) {
    app.log.error(err, 'Outside agent access did not start');
  }
}

// A normal service restart should cancel in-flight web requests and release
// research claims before the next process starts.
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await gateway?.close();
    await app.close();
    await db.close();
  } catch (err) {
    app.log.error(err);
    process.exitCode = 1;
  }
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
