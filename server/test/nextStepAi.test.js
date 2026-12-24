import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { callDetails } from '../src/domain/callDetails.js';
import { tickScheduler } from '../src/domain/recipes/engine.js';

const API_TOKEN = 'test-next-step-token';

describe('AI next step for Calls and Urgent Emails', () => {
  let db;
  let app;
  let dir;

  const inject = (method, url, payload) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${API_TOKEN}` },
      ...(payload !== undefined ? { payload } : {}),
    });

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-ns-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({
      db,
      attachmentsDir: dir,
      apiToken: API_TOKEN,
      agent: { askAi: null },
      runRecipes: false,
    });

    await db.query(`INSERT INTO entities (id, name, kind) VALUES ('e1', 'Sample Ltd', 'ltd_company')`);
    await db.query(`INSERT INTO properties (id, entity_id, name, postcode, status) VALUES ('p1', 'e1', '12 Oak Road', 'M1 1AA', 'let')`);
    await db.query(`INSERT INTO projects (id, entity_id, property_id, name, stage) VALUES ('pr1', 'e1', 'p1', 'Oak Repairs', 'active')`);
    await db.query(`INSERT INTO contacts (id, name, kind, email, phone, company) VALUES ('c1', 'Alex Morgan', 'contractor', 'alex@example.test', '+447700900111', 'North Plumbing')`);
    await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, to_number, contact_id, property_id, status, summary, action_items, triage, inbox_state)
      VALUES ('call1', 'inbound', 'mock', 'mock-call-1', '+447700900111', '+442079460000', 'c1', 'p1', 'completed', 'Boiler pressure dropping on ground floor flat', '["Send engineer availability request"]'::jsonb, '{"urgency":"urgent","category":"trade"}'::jsonb, 'new')`);
    await db.query(`INSERT INTO emails (id, message_id, mailbox, direction, from_address, from_name, subject, body_text, domain, domain_type, contact_id, property_id, status, needs_attention, attention_level, attention_reason)
      VALUES ('em1', 'msg-1', 'main', 'in', 'alex@example.test', 'Alex Morgan', 'Urgent boiler repair quote', 'Please confirm whether to attend tomorrow morning for £240.', 'example.test', 'contractor', 'c1', 'p1', 'new', true, 'urgent', 'Needs same-day confirmation')`);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('returns deterministic fallback plans for calls and emails when AI is unconfigured', async () => {
    const callRes = await inject('POST', '/api/calls/call1/ai-next-step', {});
    expect(callRes.statusCode).toBe(200);
    const callBody = JSON.parse(callRes.body);
    expect(callBody.kind).toBe('call');
    expect(callBody.aiPowered).toBe(false);
    expect(callBody.plan.recommendedAction).toBe('one_shot_recipe');
    expect(callBody.plan.emailReply.to).toBe('alex@example.test');
    expect(callBody.plan.oneShotRecipe.actions.length).toBeGreaterThanOrEqual(1);

    const emRes = await inject('POST', '/api/email/em1/ai-next-step', { instruction: 'Ask for afternoon slot' });
    expect(emRes.statusCode).toBe(200);
    const emBody = JSON.parse(emRes.body);
    expect(emBody.kind).toBe('email');
    expect(emBody.aiPowered).toBe(false);
    expect(emBody.plan.recommendedAction).toBe('email_reply');
    expect(emBody.plan.emailReply.subject).toContain('Urgent boiler repair quote');
    expect(emBody.plan.emailReply.body).toContain('Ask for afternoon slot');
  });

  it('uses configured Workshop/Hermes AI agent when available', async () => {
    const tempDb = await connectMemory();
    await migrate(tempDb);
    const customApp = await buildApp({
      db: tempDb,
      attachmentsDir: dir,
      apiToken: API_TOKEN,
      agent: { askAi: { url: 'http://mock-llm.local/v1', model: 'test-model' } },
      runRecipes: false,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                recommendedAction: 'email_reply',
                rationale: 'Quick email confirms attendance window without extra calls.',
                emailReply: { to: 'alex@example.test', subject: 'Re: Boiler check', body: 'Please confirm your afternoon slot.' },
                task: { name: 'Track boiler visit confirmation', dueDays: 1 },
                callback: { goal: 'Confirm visit slot', script: 'Hi Alex, calling to confirm the visit.' },
                oneShotRecipe: {
                  name: 'Confirm boiler slot',
                  description: 'Email then chase after 1 day',
                  actions: [
                    { type: 'email.send', to: 'alex@example.test', subject: 'Re: Boiler check', body: 'Please confirm your slot.' },
                    { type: 'wait.duration', days: 1, stopOnReply: true },
                  ],
                },
              }),
            },
          }],
        }),
      }),
    });
    try {
      await tempDb.query(`INSERT INTO entities (id, name, kind) VALUES ('e2', 'Demo Ltd', 'ltd_company')`);
      await tempDb.query(`INSERT INTO properties (id, entity_id, name, postcode, status) VALUES ('p2', 'e2', '5 Elm Court', 'B1 1BB', 'let')`);
      await tempDb.query(`INSERT INTO contacts (id, name, kind, email, phone) VALUES ('c2', 'Alex Morgan', 'contractor', 'alex@example.test', '+447700900111')`);
      await tempDb.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, to_number, contact_id, property_id, status, summary, triage, inbox_state)
        VALUES ('call2', 'inbound', 'mock', 'mock-call-2', '+447700900111', '+442079460000', 'c2', 'p2', 'completed', 'Confirm boiler service time', '{"urgency":"normal","category":"trade"}'::jsonb, 'new')`);
      const res = await customApp.inject({
        method: 'POST',
        url: '/api/calls/call2/ai-next-step',
        headers: { authorization: `Bearer ${API_TOKEN}` },
        payload: {},
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.aiPowered).toBe(true);
      expect(body.plan.recommendedAction).toBe('email_reply');
      expect(body.plan.emailReply.subject).toBe('Re: Boiler check');
    } finally {
      await customApp.close();
      await tempDb.close();
    }
  });

  it('reads a call for the task or event being added, and never keeps a date it cannot trust (F-442)', async () => {
    const plain = JSON.parse((await inject('POST', '/api/calls/call1/details', {})).body);
    expect(plain).toMatchObject({ read_by: 'summary', contact_id: 'c1', property_id: 'p1',
      task: { name: 'Send engineer availability request', due_on: '' }, event: { date: '', start: '', notes: 'Boiler pressure dropping on ground floor flat' } });

    let answer;
    const asked = [];
    const fetchImpl = async (_url, init) => {
      asked.push(JSON.parse(init.body));
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] });
    };
    const read = (about) => callDetails(db, 'call3', { about, askAi: { url: 'http://mock-llm.local/v1', model: 'test-model' }, env: {}, fetchImpl });
    await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, to_number, contact_id, status, summary, transcript, started_at)
      VALUES ('call3', 'outbound', 'mock', 'mock-call-3', '+447700900111', 'c1', 'completed', 'Viewing times offered', '[{"speaker":"user","text":"Monday at two or Wednesday at four next week"}]'::jsonb, '2026-12-23T23:01:00Z')`);
    answer = { task: { name: 'Confirm the viewing', due_on: '2026-02-30' }, event: { type: 'viewing', title: 'Viewing', date: '2026-12-28', start: '14:00', end: '13:00', location: '12 Sample Street', notes: 'Wednesday 30 December at 16:00 was also offered. Not confirmed.' } };
    expect(await read()).toMatchObject({ read_by: 'ai', task: { name: 'Confirm the viewing', due_on: '' }, event: { type: 'viewing', date: '2026-12-28', start: '14:00', end: '', location: '12 Sample Street' } });
    expect(JSON.parse(asked[0].messages[1].content).calendar).toContain('Monday 28 December = 2026-12-28');
    answer = { task: null, event: { date: '2025-01-01', start: '25:00' } }; // before the call, and not a time
    expect(await read('Send the floor plan')).toMatchObject({ task: { name: 'Send the floor plan' }, event: { title: 'Send the floor plan', date: '', start: '' } });
  });

  it('creates a linked task from an email and optionally marks the email done', async () => {
    const res = await inject('POST', '/api/email/em1/task', {
      project_id: 'pr1',
      name: 'Approve boiler repair quote',
      due_on: '2026-12-22',
      mark_done: true,
    });
    expect(res.statusCode).toBe(201);
    const task = JSON.parse(res.body);
    expect(task.project_id).toBe('pr1');
    expect(task.data.emailId).toBe('em1');
    const retry = await inject('POST','/api/email/em1/task',{project_id:'pr1',name:'  approve boiler repair quote '});
    expect(retry.json().id).toBe(task.id);

    const em = (await db.query('SELECT status, resolved, needs_attention FROM emails WHERE id = $1', ['em1'])).rows[0];
    expect(em.status).toBe('done');
    expect(em.resolved).toBe(true);
    expect(em.needs_attention).toBe(false);
  });

  it('creates and starts safety-gated one-shot recipes attached to a call and an email', async () => {
    for (const [kind, id] of [['call', 'call1'], ['email', 'em1']]) {
      const recRes = await inject('POST', '/api/recipes', {
        name: `Next step for ${kind}`,
        is_one_shot: true,
        attached_record_type: kind,
        attached_record_id: id,
        trigger: { kind: 'manual' },
        inputs: [],
        limits: { maxCallsPerRun: 0, mayCommit: false, maxSpendGBP: 0 },
        steps: [
          {
            id: 'review',
            type: 'approval.ask',
            config: { title: `Approve ${kind} follow-up`, summary: 'Review before sending' },
            next: { onSuccess: 'send1', onFailure: null, onExpired: null },
          },
          {
            id: 'send1',
            type: 'email.send',
            config: { to: 'alex@example.test', subject: 'Follow up', body: 'Checking in.' },
            next: null,
          },
        ],
      });
      expect(recRes.statusCode).toBe(201);
      const recipe = JSON.parse(recRes.body);

      const runRes = await inject('POST', `/api/recipes/${recipe.id}/runs`, {
        dryRun: false,
        record_type: kind,
        record_id: id,
      });
      expect(runRes.statusCode).toBe(201);
      const run = JSON.parse(runRes.body);
      // Every live action, asking for approval included, starts after the 20-second countdown.
      expect(run.status).toBe('waiting');
      await tickScheduler(db, { now: new Date(Date.now() + 21000), onlyRunId: run.id, checkCronTriggers: false });
      const after = JSON.parse((await inject('GET', `/api/runs/${run.id}`)).body);
      expect(after.status).toBe('awaiting_approval');
    }
  });
});
