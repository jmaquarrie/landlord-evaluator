// Builds the HTTP app. index.js starts it; tests call buildApp with an in-memory database.
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { HttpError } from './domain/errors.js';
import recordRoutes from './routes/records.js';
import configRoutes from './routes/config.js';
import attachmentRoutes from './routes/attachments.js';
import stateRoutes from './routes/state.js';

/**
 * @param {object} opts
 * @param {{query: Function}} opts.db          from db.js connect()
 * @param {string} opts.attachmentsDir         where uploaded files go
 * @param {string} [opts.apiToken]             if set, every /api call needs "Authorization: Bearer <token>"
 * @param {string} [opts.staticDir]            built frontend (dist/) to serve, if present
 * @param {number} [opts.maxUploadMb]
 */
export async function buildApp({ db, attachmentsDir, apiToken, staticDir, maxUploadMb = 50, logger = false }) {
  const app = Fastify({ logger, bodyLimit: 20 * 1024 * 1024 });

  await app.register(multipart, { limits: { fileSize: maxUploadMb * 1024 * 1024, files: 20 } });

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || req.url === '/api/health') return;
    if (apiToken && req.headers.authorization !== `Bearer ${apiToken}`) {
      return reply.code(401).send({ error: 'Missing or wrong API token' });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, details: err.details });
    }
    // Postgres constraint errors are the caller's fault, not a server crash.
    if (err.code && /^(23|22)/.test(String(err.code))) {
      return reply.code(400).send({ error: err.message, code: err.code });
    }
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: 'Server error' });
  });

  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  await app.register(stateRoutes, { db });
  await app.register(configRoutes, { db });
  await app.register(attachmentRoutes, { db, attachmentsDir });
  await app.register(recordRoutes, { db });

  if (staticDir && existsSync(staticDir)) {
    await app.register(fastifyStatic, { root: staticDir });
  }

  return app;
}
