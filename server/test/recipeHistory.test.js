import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { createRecipe, startRun } from '../src/domain/recipes/engine.js';
import { getRecipeHistory } from '../src/domain/recipes/history.js';
import { writeRecipeAudit } from '../src/domain/recipes/safety.js';

let db, app, dir, owner, helper;
const NOW = new Date('2026-12-26T10:00:00Z');
const call = async (method, url, payload, token = owner) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nectar-history-'));
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'tok-history', runAutopilot: false });
  await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent', 'History Ltd', 'ltd_company')");
  await db.query("INSERT INTO contacts (id, name, email, kind) VALUES ('c-joe', 'Joe Bloggs', 'joe@example.test', 'Lead'), ('c-sam', 'Sam Patel', 'sam@example.test', 'Lead')");
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: 'long-enough-password' }, 'tok-history')).body.token;
  await call('POST', '/api/users', { email: 'helper@example.test', name: 'Helper', password: 'another-long-password', access: [{ entity_id: 'ent', level: 'write' }] });
  helper = (await call('POST', '/api/auth/login', { email: 'helper@example.test', password: 'another-long-password' }, 'tok-history')).body.token;
});

afterAll(async () => {
  await app?.close();
  await db?.close();
  await rm(dir, { recursive: true, force: true });
});

describe('Recipe and one-shot history & errors', () => {
  it('groups actions record-by-record and surfaces failed, blocked, and cancelled items', async () => {
    const recipe = await createRecipe(db, {
      name: 'Follow-up sequence',
      attached_record_type: 'contact',
      steps: [
        { id: 's1', type: 'log', name: 'Initial note', config: { text: 'Started' } },
        { id: 's2', type: 'log', name: 'Second note', config: { text: 'Done' } },
      ],
    });

    const joeRun = await startRun(db, recipe.id, { recordType: 'contact', recordId: 'c-joe', now: NOW });
    const samRun = await startRun(db, recipe.id, { recordType: 'contact', recordId: 'c-sam', now: new Date(NOW.getTime() + 60000) });
    const dryRun = await startRun(db, recipe.id, { recordType: 'contact', recordId: 'c-joe', dryRun: true, now: new Date(NOW.getTime() + 120000) });

    // Record a failed step on Joe and a DNC blocked audit event on Sam.
    await db.query(
      `INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, error, created_at, updated_at)
       VALUES ('sr-fail', $1, 's2', 'failed', 1, 'SMTP timeout', $2, $2)`,
      [joeRun.id, new Date(NOW.getTime() + 180000).toISOString()],
    );
    await db.query("UPDATE recipe_runs SET status = 'failed' WHERE id = $1", [joeRun.id]);
    await db.query("UPDATE recipe_runs SET status = 'cancelled', finished_at = $2 WHERE id = $1", [samRun.id, new Date(NOW.getTime() + 240000).toISOString()]);
    await writeRecipeAudit(db, {
      runId: samRun.id,
      actor: 'safety-gate',
      type: 'contact.do_not_call',
      detail: { reason: 'Do not call enabled', blocked: true },
    });
    await writeRecipeAudit(db, {
      actor: 'event-trigger',
      type: 'limit.blocked',
      detail: { recipeId: recipe.id, recordType: 'contact', recordId: 'c-joe', reason: 'Daily budget reached' },
    });

    // Exclude dry runs by default.
    const live = await getRecipeHistory(db, recipe.id);
    expect(live.counts.runs).toBe(2);
    expect(live.counts.records).toBe(2);
    expect(live.records.map((r) => r.record_label).sort()).toEqual(['Joe Bloggs', 'Sam Patel']);
    expect(live.errors.some((e) => e.kind === 'step_failed' && e.can_retry === true && e.message === 'SMTP timeout')).toBe(true);
    expect(live.errors.some((e) => e.severity === 'blocked' && e.message.includes('Do not call'))).toBe(true);
    expect(live.errors.some((e) => e.severity === 'blocked' && e.message.includes('Daily budget reached'))).toBe(true);
    expect(live.errors.some((e) => e.kind === 'run_cancelled')).toBe(true);

    // Include dry runs when requested.
    const withDry = await getRecipeHistory(db, recipe.id, { includeDryRun: true });
    expect(withDry.counts.runs).toBe(3);
    expect(withDry.records.find((r) => r.record_id === 'c-joe').runs.some((r) => r.id === dryRun.id && r.dry_run)).toBe(true);

    // Search filter narrows both records and errors.
    const filtered = await getRecipeHistory(db, recipe.id, { q: 'SMTP' });
    expect(filtered.records).toHaveLength(1);
    expect(filtered.records[0].record_id).toBe('c-joe');
    expect(filtered.errors.every((e) => e.message.includes('SMTP'))).toBe(true);

    // API route enforces owner-only access and supports counts_only fast path.
    const okRes = await call('GET', `/api/recipes/${recipe.id}/history`, null, owner);
    expect(okRes.status).toBe(200);
    expect(okRes.body.counts.records).toBe(2);
    const countsRes = await call('GET', `/api/recipes/${recipe.id}/history?counts_only=true`, null, owner);
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.counts.runs).toBe(2);
    expect(countsRes.body.counts.blocked).toBe(2);
    expect(countsRes.body.records).toBeUndefined();
    expect(countsRes.body.errors).toBeUndefined();
    const forbiddenRes = await call('GET', `/api/recipes/${recipe.id}/history`, null, helper);
    expect(forbiddenRes.status).toBe(403);
  });

  it('tracks history for one-shots too', async () => {
    const shot = await createRecipe(db, {
      name: 'One shot Joe',
      is_one_shot: true,
      attached_record_type: 'contact',
      attached_record_id: 'c-joe',
      steps: [{ id: 's1', type: 'log', name: 'Ping', config: { text: 'Hello' } }],
    });
    await startRun(db, shot.id, { recordType: 'contact', recordId: 'c-joe', now: NOW });
    const history = await getRecipeHistory(db, shot.id);
    expect(history.recipe.is_one_shot).toBe(true);
    expect(history.counts.records).toBe(1);
    expect(history.records[0].record_label).toBe('Joe Bloggs');
    expect(history.counts.totalErrors).toBe(0);

    // Held for the call hours: the step keeps the reason, and nothing has gone wrong. A failed first try has.
    await db.query("UPDATE recipe_step_runs SET status = 'pending', error = 'Outside the call hours', defer_reason = 'call_hours'");
    expect((await getRecipeHistory(db, shot.id)).counts.totalErrors).toBe(0);
    await db.query("UPDATE recipe_step_runs SET error = 'fetch failed', defer_reason = NULL");
    expect((await getRecipeHistory(db, shot.id)).counts.failed).toBe(1);
    expect((await getRecipeHistory(db, shot.id, { countsOnly: true })).counts.failed).toBe(1);
  });
});
