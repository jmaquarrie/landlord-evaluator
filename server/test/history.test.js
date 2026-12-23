import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const API_TOKEN = 'test-history-token';

describe('Unified History API', () => {
  let db;
  let app;
  let dir;

  const inject = (method, url, payload, headers = {}) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${API_TOKEN}`, ...headers },
      ...(payload !== undefined ? { payload } : {}),
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-hist-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: dir, apiToken: API_TOKEN, runRecipes: false });

    // Seed mixed audit_log events across categories + sensitive fields to verify redaction
    await db.query(
      `INSERT INTO audit_log (at, actor, action, record_type, record_id, before, after) VALUES
        ('2026-12-20T09:00:00Z', 'owner', 'create', 'properties', 'prop-1', NULL, '{"name":"10 Oak Road","postcode":"M1 1AA"}'),
        ('2026-12-20T09:30:00Z', 'owner', 'update', 'properties', 'prop-1', '{"name":"10 Oak Road","status":"refurb","api_key":"secret-old"}', '{"name":"10 Oak Road","status":"let","api_key":"secret-new","password_hash":"hash123"}'),
        ('2026-12-20T10:00:00Z', 'hermes', 'receive', 'emails', 'em-1', NULL, '{"subject":"Boiler quote","transcript":"private call words","token":"tok-abc"}'),
        ('2026-12-20T10:30:00Z', 'owner', 'propose', 'approvals', 'ap-1', NULL, '{"title":"Send contractor email"}'),
        ('2026-12-20T11:00:00Z', 'engine', 'safety.blocked', 'recipe_run', 'run-1', NULL, '{"reason":"Outside call hours"}'),
        ('2026-12-20T11:30:00Z', 'owner', 'update', 'settings', 'general', '{"currency":"USD"}', '{"currency":"GBP"}')`,
    );

    // Seed AI usage events (one succeeded, one failed)
    await db.query(
      `INSERT INTO ai_usage (id, at, job, provider, model, prompt_tokens, completion_tokens, cost_gbp, actor, ok, note) VALUES
        ('ai-1', '2026-12-20T12:00:00Z', 'email-attention', 'openrouter', 'model-fast', 420, 80, 0.0025, 'owner', true, NULL),
        ('ai-2', '2026-12-20T12:30:00Z', 'recipe_draft', 'openrouter', 'model-pro', 1000, 0, 0.0000, 'owner', false, 'Provider timeout')`,
    );

    // Trigger real custom dashboard create + rename as an owner to verify reportBuilder audit hooks
    const dashRes = await inject('POST', '/api/report-builder/dashboards', {
      name: 'Board View',
      description: 'Executive summary',
    }, { 'x-actor': 'owner' });
    expect(dashRes.statusCode).toBe(201);
    const dash = JSON.parse(dashRes.body);
    await inject('PATCH', `/api/report-builder/dashboards/${dash.id}`, { name: 'Executive Board' }, { 'x-actor': 'owner' });

    // Non-owner member for auth check
    await db.query(`INSERT INTO users (id, email, name, role, password_hash) VALUES ('u-mem', 'mem@example.test', 'Member', 'member', 'x')`);
    await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (encode(sha256('mem-hist-tok'::bytea), 'hex'), 'u-mem', now() + interval '1 day')`);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('merges audit_log and ai_usage into reverse-chronological 1-liners with verbose details', async () => {
    const res = await inject('GET', '/api/history?limit=50');
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);

    expect(body.items.length).toBe(10);
    expect(body.stats.matched).toBe(10);
    expect(body.stats.aiCallCount).toBe(2);
    expect(body.stats.aiCount).toBe(3); // 2 ai_usage + 1 hermes email receive
    expect(body.stats.aiTokens).toBe(1500);
    expect(body.stats.aiCostGbp).toBe(0.0025);
    expect(body.stats.errorCount).toBe(2); // safety.blocked + failed ai_usage

    // Verify descending timestamp order
    for (let i = 1; i < body.items.length; i += 1) {
      expect(Date.parse(body.items[i - 1].at)).toBeGreaterThanOrEqual(Date.parse(body.items[i].at));
    }

    // Verify custom dashboard mutations were audited into analytics category
    expect(body.items.some((x) => x.category === 'analytics' && x.summary.includes('Executive Board'))).toBe(true);

    // Verify verbose field diffs & redaction on property update
    const propUpdate = body.items.find((x) => x.recordType === 'properties' && x.action === 'update');
    expect(propUpdate.summary).toContain('10 Oak Road');
    expect(propUpdate.summary).toContain('status');
    expect(propUpdate.verbose.changes).toEqual([{ field: 'status', before: 'refurb', after: 'let' }]);
    expect(propUpdate.verbose.payload.after.api_key).toBe('[redacted]');
    expect(propUpdate.verbose.payload.after.password_hash).toBe('[redacted]');

    // Verify redaction on transcript/token in email event
    const emailEv = body.items.find((x) => x.recordType === 'emails' && x.action === 'receive');
    expect(emailEv.usesAi).toBe(true);
    expect(emailEv.verbose.payload.after.transcript).toBe('[redacted]');
    expect(emailEv.verbose.payload.after.token).toBe('[redacted]');
  });

  it('narrows to one contact: their record, what names them, their calls and their logged notes', async () => {
    await db.query(`INSERT INTO contacts (id, name) VALUES ('c-hist', 'Sample Plumber'), ('c-other', 'Someone Else')`);
    await db.query(`INSERT INTO audit_log (at, actor, action, record_type, record_id, before, after) VALUES
      ('2026-12-19T09:00:00Z', 'owner', 'update', 'contacts', 'c-hist', '{"name":"Sample"}', '{"name":"Sample Plumber"}'),
      ('2026-12-19T09:10:00Z', 'owner', 'create', 'tasks', 't-1', NULL, '{"name":"Fix tap","contact_id":"c-hist"}'),
      ('2026-12-19T09:20:00Z', 'owner', 'update', 'contacts', 'c-other', NULL, '{"name":"Someone Else"}')`);
    await db.query(`INSERT INTO call_records (id, provider, provider_call_id, direction, status, contact_id, started_at, summary) VALUES ('call-h', 'vapi', 'pc-h', 'outbound', 'completed', 'c-hist', '2026-12-19T10:00:00Z', 'Agreed a visit')`);
    await db.query(`INSERT INTO contact_activities (id, contact_id, kind, summary, happened_at) VALUES ('ca-h', 'c-hist', 'Meeting', 'Met on site', '2026-12-19T11:00:00Z')`);
    const body = JSON.parse((await inject('GET', '/api/history?contact=c-hist')).body);
    expect(body.items.map((x) => x.at.slice(11, 16))).toEqual(['11:00', '10:00', '09:10', '09:00']);
    expect(body.items[0].summary).toContain('Met on site');
    expect(body.items[1]).toMatchObject({ category: 'comms', recordId: 'call-h' });
    const earlier = JSON.parse((await inject('GET', '/api/history?contact=c-hist&before=2026-12-19T10:00:00Z')).body);
    expect(earlier.items.length).toBe(2);
    expect((await app.inject({ method: 'GET', url: '/api/history?contact=c-hist', headers: { authorization: 'Bearer mem-hist-tok' } })).statusCode).toBe(403);
    await db.query(`DELETE FROM audit_log WHERE at::date = '2026-12-19'`);
  });

  it('filters by category, AI usage mode, status, search query, and cursor pagination', async () => {
    const aiOnly = JSON.parse((await inject('GET', '/api/history?ai=ai_only')).body);
    expect(aiOnly.items.length).toBe(3);
    expect(aiOnly.items.every((x) => x.usesAi)).toBe(true);

    const aiCalls = JSON.parse((await inject('GET', '/api/history?ai=ai_calls')).body);
    expect(aiCalls.items.length).toBe(2);
    expect(aiCalls.items.every((x) => x.source === 'ai_usage')).toBe(true);

    const nonAi = JSON.parse((await inject('GET', '/api/history?ai=non_ai')).body);
    expect(nonAi.items.length).toBe(7);
    expect(nonAi.items.every((x) => !x.usesAi)).toBe(true);

    const analytics = JSON.parse((await inject('GET', '/api/history?category=analytics')).body);
    expect(analytics.items.length).toBe(2);
    expect(analytics.items.every((x) => x.category === 'analytics')).toBe(true);

    const failed = JSON.parse((await inject('GET', '/api/history?status=failed')).body);
    expect(failed.items.length).toBe(2);
    expect(failed.items.every((x) => !x.ok)).toBe(true);

    const searched = JSON.parse((await inject('GET', '/api/history?q=timeout')).body);
    expect(searched.items.length).toBe(1);
    expect(searched.items[0].action).toBe('recipe_draft');

    // Cursor pagination
    const page1 = JSON.parse((await inject('GET', '/api/history?limit=3')).body);
    expect(page1.items.length).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextBefore).toBeTruthy();

    const page2 = JSON.parse((await inject('GET', `/api/history?limit=3&before=${encodeURIComponent(page1.nextBefore)}`)).body);
    expect(page2.items.length).toBe(3);
    const ids1 = new Set(page1.items.map((x) => x.id));
    expect(page2.items.every((x) => !ids1.has(x.id))).toBe(true);
  });

  it('forbids non-owner members from accessing history', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/history',
      headers: { authorization: 'Bearer mem-hist-tok' },
    });
    expect(res.statusCode).toBe(403);
  });
});
