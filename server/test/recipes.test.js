// Comprehensive tests for NectarOS Recipes, Calls & Transcription Inbox (Phases 1–4).
import { approvedToSend } from './approved.js';
import { createHmac } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { ensureExampleRecipes, EXAMPLE_RECIPES } from '../src/domain/recipes/seeds.js';
import { autoFixRecipeApprovals, tightenLimits, validateRecipe } from '../src/domain/recipes/validation.js';
import { buildDisclosure, checkSafetyGate, isWithinCallHours, nextAllowedCallTime } from '../src/domain/recipes/safety.js';
import { createProviders, saveProviderSecrets, TwilioSmsProvider, VapiCallProvider, verifyTwilioSignature } from '../src/domain/recipes/providers.js';
import { createSignedApprovalLinks, runDryRun, startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { createServer as createMcpServer } from '../../connectors/hermes-mcp/server.js';

let db;
let app;
let attachmentsDir;
let ownerToken;
const ids = {};
const API_TOKEN = 'test-recipes-automation-token';

const req = async (method, url, payload, headers = {}) => {
  const token = headers.authorization ? undefined : `Bearer ${ownerToken || API_TOKEN}`;
  const res = await app.inject({
    method,
    url,
    payload,
    headers: {
      ...(token ? { authorization: token } : {}),
      'x-actor': 'owner-test',
      ...headers,
    },
  });
  let body = null;
  if (res.body) {
    try {
      body = JSON.parse(res.body);
    } catch {
      body = res.body;
    }
  }
  return { status: res.statusCode, headers: res.headers, body };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  attachmentsDir = await mkdtemp(path.join(tmpdir(), 'recipes-att-'));
  app = await buildApp({ db, attachmentsDir, apiToken: API_TOKEN, runRecipes: false });

  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' },
  });
  ownerToken = JSON.parse(setup.body).token;
  await req('PUT', '/api/settings/limits', { forwardEmail: 'owner@sample.example', ownerName: 'Sample Owner' });

  // Seed entity, property, project, and sample contact (Ofcom test numbers only).
  ids.entity = (await req('POST', '/api/entities', { name: 'Sample Holdings Ltd', kind: 'ltd_company' })).body.id;
  ids.property = (await req('POST', '/api/properties', {
    entity_id: ids.entity,
    name: '12 Sample Street',
    address: '12 Sample Street, Sample Town',
    postcode: 'AA1 1AA',
  })).body.id;
  ids.project = (await req('POST', '/api/projects', {
    entity_id: ids.entity,
    property_id: ids.property,
    name: 'Sample Roof Works',
  })).body.id;
  ids.contact = (await req('POST', '/api/contacts', {
    name: 'Sample Roofer',
    company: 'Sample Roofing Ltd',
    email: 'quotes@sample-roofing.example',
    phone: '+447700900123',
    trades: ['Roofing'],
  })).body.id;
  ids.agent = (await req('POST', '/api/contacts', {
    name: 'Sample Lettings Agent',
    company: 'Sample Lettings',
    email: 'desk@sample-lettings.example',
    phone: '+447700900110',
    kind: 'letting_agent',
  })).body.id;
  await req('POST', '/api/record-links', {
    contact_id: ids.agent,
    record_type: 'property',
    record_id: ids.property,
    role: 'letting_agent',
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('recipe seeds, validation, auto-fix & limit tightening', () => {
  it('seeds all 10 example recipes idempotently and all pass validation', async () => {
    const first = await req('POST', '/api/recipes/seed-examples', {});
    expect(first.status).toBe(200);
    expect(first.body.seeded).toBe(10);

    const second = await ensureExampleRecipes(db);
    expect(second.seeded).toBe(0);
    expect(second.total).toBe(10);

    const list = (await req('GET', '/api/recipes?isExample=true')).body;
    expect(list.length).toBeGreaterThanOrEqual(10);
    for (const r of EXAMPLE_RECIPES) {
      const check = validateRecipe(r);
      expect(check.valid, `${r.slug}: ${check.errors.map((e) => e.message).join('; ')}`).toBe(true);
    }
  });

  it('flags unreachable steps, missing routes, waits without timeout, safety bypasses and unguarded commits', () => {
    const bad = {
      name: 'Unsafe test recipe',
      limits: { mayCommit: true, skipDisclosure: true, allowPayments: true },
      steps: [
        { id: 'book', type: 'call.place', config: { to: '+447700900101', goal: 'Book and confirm Tuesday' }, next: 'missing_step' },
        { id: 'wait_forever', type: 'wait.event', config: { event: 'email.reply' } },
      ],
    };
    const res = validateRecipe(bad);
    expect(res.valid).toBe(false);
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain('missing_route');
    expect(codes).toContain('wait_without_timeout');
    expect(codes).toContain('unreachable_step');
    expect(codes).toContain('unguarded_commit');
    expect(res.errors.some((e) => /disclosure|payment/i.test(e.message))).toBe(true);

    const fixed = autoFixRecipeApprovals({
      name: 'Needs approval',
      limits: { mayCommit: true },
      steps: [
        { id: 'book', type: 'call.place', config: { to: '+447700900101', goal: 'Book and confirm slot' } },
      ],
    });
    expect(fixed.steps.some((s) => s.type === 'approval.ask')).toBe(true);
    expect(validateRecipe(fixed).unguardedCommitStepIds).toEqual([]);
  });

  it('only allows run overrides to tighten limits, never loosen them', () => {
    const merged = tightenLimits(
      { mayCommit: false, maxCallsPerRun: 4, maxCallMinutes: 6, maxSpendGBP: 500, expiresAfterDays: 10 },
      { mayCommit: true, maxCallsPerRun: 99, maxCallMinutes: 2, maxSpendGBP: 250, expiresAfterDays: 30 },
      { maxCallsPerDay: 10, defaultMaxCallsPerRun: 5, defaultMaxCallMinutes: 8, defaultExpiresAfterDays: 14 },
    );
    expect(merged.mayCommit).toBe(false);
    expect(merged.maxCallsPerRun).toBe(4);
    expect(merged.maxCallMinutes).toBe(2);
    expect(merged.maxSpendGBP).toBe(250);
    expect(merged.expiresAfterDays).toBe(10);
  });

  it('bumping version on recipe edit keeps live runs pinned to their start version', async () => {
    const created = (await req('POST', '/api/recipes', {
      name: 'Version pin recipe',
      steps: [{ id: 's1', type: 'wait.duration', config: { days: 2 }, next: 's2' }, { id: 's2', type: 'notify', config: { title: 'v1', body: 'Done' } }],
    })).body;
    expect(created.version).toBe(1);

    const run = await startRun(db, created.id, { dryRun: true, actor: 'owner' });
    expect(run.recipe_version).toBe(1);

    const updated = (await req('PUT', `/api/recipes/${created.id}`, {
      ...created,
      name: 'Version pin recipe v2',
      steps: [{ id: 's1', type: 'notify', config: { title: 'v2', body: 'Changed' } }],
    })).body;
    expect(updated.version).toBe(2);

    const fullRun = (await req('GET', `/api/runs/${run.id}`)).body;
    expect(fullRun.recipe_version).toBe(1);
    expect(fullRun.recipe.steps[0].type).toBe('wait.duration');
  });
});

describe('Phase 1 acceptance: dry-run flows, persistence across restart, over-budget approval, kill switch', () => {
  it('runs Three quotes end-to-end in dry-run mode through approval and logs to property file', async () => {
    const res = await req('POST', '/api/recipes/three-quotes/dry-run', {
      inputs: {
        job: 'Fix slipped ridge tiles',
        propertyId: ids.property,
        trade: 'Roofing',
        budget: 450,
      },
      mockScenario: 'quote_given',
      propertyId: ids.property,
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('awaiting_approval');
    expect(res.body.mockEmails.length).toBeGreaterThanOrEqual(3);
    expect(res.body.calls.length).toBeGreaterThanOrEqual(1);
    expect(res.body.approvals.length).toBe(1);

    const approval = res.body.approvals[0];
    // Automation token alone cannot approve itself.
    const autoAttempt = await req(
      'POST',
      `/api/approvals/${approval.id}/decide`,
      { decision: 'approve' },
      { authorization: `Bearer ${API_TOKEN}` },
    );
    expect(autoAttempt.status).toBe(403);

    const decided = await req('POST', `/api/approvals/${approval.id}/decide`, {
      decision: 'approve',
      choice: approval.payload?.options?.[0]?.key || 'approve',
    });
    expect(decided.status).toBe(200);

    const after = (await req('GET', `/api/runs/${res.body.id}`)).body;
    expect(after.status).toBe('completed');
    expect(after.mockEmails.length).toBeGreaterThanOrEqual(4);

    const propLog = (await req('GET', `/api/properties/${ids.property}/log`)).body;
    expect(propLog.length).toBeGreaterThanOrEqual(1);

    const auditRows = (await req('GET', `/api/audit?runId=${res.body.id}`)).body;
    expect(auditRows.length).toBeGreaterThan(0);
  });

  it('runs Generic booking end-to-end in dry-run mode with tentative calendar event', async () => {
    const res = await req('POST', '/api/recipes/generic-booking/dry-run', {
      inputs: {
        business: { name: 'Sample Gas Co', email: '', phone: '+447700900155' },
        purpose: 'Annual boiler check',
        preferredWindow: 'Next Thursday 14:00',
        maxSpendGBP: 200,
      },
      mockScenario: 'booked',
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('awaiting_approval');
    let after = res.body;
    for (let i = 0; i < 3 && after.status === 'awaiting_approval'; i++) {
      const pending = after.approvals.find((a) => a.status === 'pending');
      if (!pending) break;
      const decided = await req('POST', `/api/approvals/${pending.id}/decide`, { decision: 'approve' });
      expect(decided.status).toBe(200);
      after = (await req('GET', `/api/runs/${res.body.id}`)).body;
    }
    expect(after.status).toBe('completed');
    expect(after.calendarEvents.length).toBe(1);
    expect(after.calendarEvents[0].tentative).toBe(true);
  });

  it.each([2, 120])('persists a %i-day wait across a server restart and resumes when clock advances', async days => {
    const recipe = (await req('POST', '/api/recipes', {
      name: days + ' day wait test',
      steps: [
        { id: 'pause', type: 'wait.duration', config: { days }, next: 'done' },
        { id: 'done', type: 'notify', config: { title: 'Resumed', body: 'After 2 days' } },
      ],
    })).body;

    const startTime = new Date('2026-12-21T10:00:00Z');
    const run = await startRun(db, recipe.id, { dryRun: true, now: startTime });
    const providers = await createProviders({ db, dryRun: true });
    await tickScheduler(db, { providers, now: startTime });

    // Rebuild Fastify app against the same DB to simulate server restart.
    await app.close();
    app = await buildApp({ db, attachmentsDir, apiToken: API_TOKEN, runRecipes: false });

    const mid = (await req('GET', `/api/runs/${run.id}`)).body;
    expect(mid.status).toBe('waiting');

    // Too early (+1 day): still waiting.
    await tickScheduler(db, { providers, now: new Date(startTime.getTime() + 86400000) });
    expect((await req('GET', `/api/runs/${run.id}`)).body.status).toBe('waiting');

    expect(mid.expires_at).toBeNull();
    // The scheduler may be offline for several days after the wake time. resumes and completes.
    await tickScheduler(db, { providers, now: new Date(startTime.getTime() + (days * 24 + 72) * 3600000) });
    expect((await req('GET', `/api/runs/${run.id}`)).body.status).toBe('completed');
  });

  it('forces an approval when a mock call returns an over-budget offer', async () => {
    const recipe = (await req('POST', '/api/recipes', {
      name: 'Budget escalation test',
      limits: { mayCommit: true, maxSpendGBP: 250, maxCallsPerRun: 2 },
      steps: [
        { id: 'call', type: 'call.place', config: { to: '{{inputs.phone}}', goal: 'Get roof quote' }, next: 'after' },
        { id: 'after', type: 'notify', config: { title: 'After approval', body: 'Done' } },
      ],
    })).body;

    const dry = await runDryRun(db, recipe.id, {
      inputs: { phone: '+447700900160' },
      mockScenario: 'over_budget',
      providers: await createProviders({ db, dryRun: true }),
      now: new Date('2026-12-21T11:00:00Z'),
    });
    expect(dry.status).toBe('awaiting_approval');
    expect(dry.approvals.length).toBeGreaterThanOrEqual(1);
    expect(dry.stepRuns.find((s) => s.step_id === 'after')).toBeUndefined();
  });

  it('stops an in-flight run before its next send when the kill switch is enabled', async () => {
    const recipe = (await req('POST', '/api/recipes', {
      name: 'Kill switch test',
      steps: [
        { id: 'send1', type: 'email.send', config: { to: '{{inputs.email}}', subject: 'First', body: 'Hi' }, next: 'wait' },
        { id: 'wait', type: 'wait.duration', config: { hours: 1 }, next: 'send2' },
        { id: 'send2', type: 'email.send', config: { to: '{{inputs.email}}', subject: 'Second', body: 'Follow up' } },
      ],
    })).body;

    const t0 = new Date('2026-12-21T10:00:00Z');
    const run = await startRun(db, recipe.id, { inputs: { email: 'test@sample.example' }, dryRun: true, now: t0 });
    const providers = await createProviders({ db, dryRun: true });
    await tickScheduler(db, { providers, now: t0 });
    expect((await req('GET', `/api/runs/${run.id}`)).body.mockEmails).toHaveLength(1);

    await req('PUT', '/api/settings/kill-switch', { enabled: true, reason: 'Safety pause' });
    await tickScheduler(db, { providers, now: new Date(t0.getTime() + 2 * 3600000) });
    expect((await req('GET', `/api/runs/${run.id}`)).body.mockEmails).toHaveLength(1);

    await req('PUT', '/api/settings/kill-switch', { enabled: false, reason: '' });
    await tickScheduler(db, { providers, now: new Date(t0.getTime() + 3 * 3600000) });
    expect((await req('GET', `/api/runs/${run.id}`)).body.mockEmails).toHaveLength(2);
    expect((await req('GET', `/api/runs/${run.id}`)).body.status).toBe('completed');
  });

  it('blocks outbound calls to do_not_call contacts and auto-sets DNC when requested on a call', async () => {
    const dncContact = (await req('POST', '/api/contacts', {
      name: 'No Call Sample',
      phone: '+447700900180',
      do_not_call: true,
    })).body;
    const gate = await checkSafetyGate(db, {
      run: { id: 'r-dnc', dry_run: false, limits: { maxCallsPerRun: 5 } },
      step: { id: 'c1', type: 'call.place' },
      action: 'call.place',
      recipient: dncContact.phone,
      contact: dncContact,
      now: new Date('2026-12-21T11:00:00Z'),
    });
    expect(gate.allowed).toBe(false);
    expect(gate.code).toBe('do_not_call');

    const callee = (await req('POST', '/api/contacts', {
      name: 'Opt Out Sample',
      phone: '+447700900181',
    })).body;
    const recipe = (await req('POST', '/api/recipes', {
      name: 'DNC opt out test',
      steps: [{ id: 'c1', type: 'call.place', config: { to: callee.phone, goal: 'Check availability' } }],
    })).body;
    const dry = await runDryRun(db, recipe.id, {
      mockScenario: 'do_not_call',
      providers: await createProviders({ db, dryRun: true }),
      now: new Date('2026-12-21T11:00:00Z'),
    });
    expect(dry.status).toBe('cancelled');
    const updatedContact = (await req('GET', `/api/contacts/${callee.id}`)).body;
    expect(updatedContact.do_not_call).toBe(true);
  });

  it('respects Europe/London call hours and defers outside hours', () => {
    const sunday = new Date('2026-12-20T12:00:00Z');
    expect(isWithinCallHours(sunday, { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] })).toBe(false);
    const next = nextAllowedCallTime(sunday, { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] });
    expect(isWithinCallHours(next, { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] })).toBe(true);
  });
});

describe('Phase 2 acceptance: Today transcription inbox, triage rules, signed single-use approvals', () => {
  it('pins urgent calls to top with forward & push, and silently archives spam', async () => {
    const urgent = await req('POST', '/api/dev/mock/inbound-call', { scenario: 'urgent' });
    expect(urgent.status).toBe(201);
    expect(urgent.body.inbox_state).toBe('new');
    // A summary goes to Today, never to an email waiting for approval (F-566).
    expect(urgent.body.forwarded_to).toBeNull();
    const notices = (await req('GET', '/api/today-notices')).body;
    expect(notices.filter((n) => n.record_type === 'call' && n.record_id === urgent.body.id)).toHaveLength(1);

    const spam = await req('POST', '/api/dev/mock/inbound-call', { scenario: 'spam' });
    expect(spam.status).toBe(201);
    expect(spam.body.inbox_state).toBe('archived');

    await req('POST', '/api/dev/mock/inbound-call', { scenario: 'dentist' });

    const inbox = (await req('GET', '/api/calls?inbox=new,read')).body;
    expect(inbox.length).toBeGreaterThanOrEqual(2);
    expect(inbox[0].triage.urgency).toBe('urgent');
    expect(inbox.some((c) => c.triage.category === 'spam')).toBe(false);

    const archived = (await req('GET', '/api/calls?inbox=archived')).body;
    expect(archived.some((c) => c.triage.category === 'spam')).toBe(true);

    // Create task from urgent call.
    const taskRes = await req('POST', `/api/calls/${urgent.body.id}/task`, {
      project_id: ids.project,
      name: 'Call letting agent about leak',
    });
    expect([200, 201]).toContain(taskRes.status);
  });

  it('redeems a single-use signed approval link once, rejects replay, and resumes the run', async () => {
    const recipe = (await req('POST', '/api/recipes', {
      name: 'Signed approval test',
      steps: [
        { id: 'ask', type: 'approval.ask', config: { question: 'Proceed with quote?' }, next: { onSuccess: 'done' } },
        { id: 'done', type: 'notify', config: { title: 'Approved!', body: 'Proceeded' } },
      ],
    })).body;

    const dry = await runDryRun(db, recipe.id, {
      providers: await createProviders({ db, dryRun: true }),
      now: new Date('2026-12-21T11:00:00Z'),
    });
    expect(dry.status).toBe('awaiting_approval');
    const approval = dry.approvals[0];
    const links = await createSignedApprovalLinks(db, approval.id, { baseUrl: 'https://nectaros.example' });
    const approveLink = links.links.find((l) => l.decision === 'approve');
    expect(approveLink.url).toContain('/api/approvals/signed/');
    const approveToken = approveLink.token;

    // Public (no Authorization header!) signed approval link.
    const first = await app.inject({
      method: 'POST',
      url: `/api/approvals/signed/${approveToken}`,
      headers: { accept: 'application/json' },
    });
    expect(first.statusCode).toBe(200);
    expect((await req('GET', `/api/runs/${dry.id}`)).body.status).toBe('completed');

    // Replay MUST fail.
    const replay = await app.inject({
      method: 'POST',
      url: `/api/approvals/signed/${approveToken}`,
      headers: { accept: 'application/json' },
    });
    expect([409, 410]).toContain(replay.statusCode);
  });
});

describe('Phase 4 providers (Vapi REST, Twilio SMS, webhook signatures) & Hermes MCP', () => {
  it('builds Vapi REST payload with mandatory disclosure and guardrails, and enforces idempotency', async () => {
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 'vapi-call-123', status: 'queued' }),
      };
    };
    const vapi = new VapiCallProvider({
      db,
      apiKey: 'vapi-test-key',
      webhookSecret: 'vapi-hook-secret',
      phoneNumberId: 'pn-twilio-001',
      ownerName: 'Sample Owner',
      fetchImpl: fakeFetch,
    });

    const disclosure = buildDisclosure('Sample Owner');
    const r1 = await vapi.placeCall({
      to: '+447700900190',
      disclosure,
      limits: { mayCommit: false, maxCallMinutes: 5, maxSpendGBP: 400 },
      brief: 'Ask for roof quote',
      clearance: await approvedToSend(db, { channel: 'call', to: '+447700900190', body: 'Ask for roof quote' }),
      idempotencyKey: 'idem-vapi-1',
      webhookUrl: 'https://hooks.example/webhooks/calls/vapi',
    });
    const r2 = await vapi.placeCall({
      to: '+447700900190',
      disclosure,
      limits: { mayCommit: false, maxCallMinutes: 5, maxSpendGBP: 400 },
      idempotencyKey: 'idem-vapi-1',
    });
    expect(r1.providerCallId).toBe('vapi-call-123');
    expect(r2.providerCallId).toBe('vapi-call-123');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.vapi.ai/call');
    expect(calls[0].body.phoneNumberId).toBe('pn-twilio-001');
    expect(calls[0].body.assistant.firstMessage).toBe(disclosure);
    expect(calls[0].body.assistant.model.messages[0].content).toMatch(/card numbers.*bank account details/i);
  });

  it('rejects unsigned Vapi webhooks with 401 and handles assistant-request and end-of-call-report', async () => {
    await saveProviderSecrets(db, { vapiWebhookSecret: 'super-secret-vapi' });

    const unsigned = await app.inject({
      method: 'POST',
      url: '/webhooks/calls/vapi',
      payload: { message: { type: 'end-of-call-report' } },
    });
    expect(unsigned.statusCode).toBe(401);

    const inboundReq = await app.inject({
      method: 'POST',
      url: '/webhooks/calls/vapi',
      headers: { 'x-vapi-secret': 'super-secret-vapi' },
      payload: { message: { type: 'assistant-request' } },
    });
    expect(inboundReq.statusCode).toBe(200);
    const inboundBody = JSON.parse(inboundReq.body);
    expect(inboundBody.assistant.firstMessage).toMatch(/AI assistant/i);

    const report = await app.inject({
      method: 'POST',
      url: '/webhooks/calls/vapi',
      headers: { 'x-vapi-secret': 'super-secret-vapi' },
      payload: {
        message: {
          type: 'end-of-call-report',
          call: {
            id: 'vapi-report-1',
            type: 'inboundPhoneCall',
            customer: { number: '+447700900110' },
          },
          durationSeconds: 42,
          summary: 'Sample agent called about boiler check.',
          transcript: 'AI: Hello\nUser: Boiler check next Tuesday.',
        },
      },
    });
    expect(report.statusCode).toBe(200);
    const calls = (await req('GET', '/api/calls?inbox=new,read')).body;
    expect(calls.some((c) => c.provider === 'vapi' && c.provider_call_id === 'vapi-report-1')).toBe(true);
  });

  it('sends Twilio SMS via REST and verifies X-Twilio-Signature HMAC-SHA1', async () => {
    const authToken = 'twilio-test-auth';
    await saveProviderSecrets(db, { twilioAuthToken: authToken });
    const sent = [];
    const twilio = new TwilioSmsProvider({
      db,
      accountSid: 'AC123456',
      authToken,
      fromNumber: '+447700900100',
      fetchImpl: async (url, init) => {
        sent.push({ url, init });
        return { ok: true, status: 201, json: async () => ({ sid: 'SM123', status: 'queued', to: '+447700900123' }) };
      },
    });
    const sms = await twilio.sendSms({ to: '+447700900123', body: 'Sample SMS', clearance: await approvedToSend(db, { channel: 'text', to: '+447700900123', body: 'Sample SMS' }), idempotencyKey: 'idem-sms-1' });
    expect(sms.messageId).toBe('SM123');
    expect(sent[0].url).toContain('AC123456/Messages.json');

    const params = { MessageSid: 'SM999', From: '+447700900123', To: '+447700900100', Body: 'Yes Tuesday works' };
    const webhookUrl = 'http://localhost/webhooks/sms/twilio';
    const data = webhookUrl + Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
    const sig = createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
    expect(verifyTwilioSignature(webhookUrl, params, sig, authToken)).toBe(true);

    const badSig = await app.inject({
      method: 'POST',
      url: '/webhooks/sms/twilio',
      headers: { host: 'localhost', 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'bad' },
      payload: new URLSearchParams(params).toString(),
    });
    expect(badSig.statusCode).toBe(401);

    const goodSig = await app.inject({
      method: 'POST',
      url: '/webhooks/sms/twilio',
      headers: { host: 'localhost', 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig },
      payload: new URLSearchParams(params).toString(),
    });
    expect(goodSig.statusCode).toBe(200);
    expect(goodSig.body).toContain('<Response></Response>');
  });

  it('registers recipes and call inbox tools on the Hermes MCP server', () => {
    const mcp = createMcpServer({ url: 'http://localhost:8787', token: API_TOKEN });
    expect(mcp).toBeTruthy();
    const toolNames = Object.keys(mcp._registeredTools || {});
    for (const name of ['list_recipes', 'start_recipe', 'list_runs', 'get_call', 'list_inbox']) {
      expect(toolNames).toContain(name);
    }
  });
});

describe('record sequences', () => {
  it('previews a personalised approval and isolates the simulated run', async () => {
    const {sequenceRecipe, sequenceFields, readActions} = await import('../../src/lib/sequence.js');
    const draft = sequenceRecipe('Viewing', [
      {type:'email.send', subject:'Viewing {{custom_ref}}', body:'Hello {{name}}'},
      {type:'wait.duration', days:1},
      {type:'call.place', body:'Ask about {{custom_ref}}'},
    ]);
    expect(sequenceRecipe(draft.name, readActions(draft))).toEqual(draft);
    const created = await req('POST','/api/recipes',draft);
    expect(created.status).toBe(201);
    const id = created.body.id;
    const inputs = {name:'Sample',email:'sample@example.com',phone:'07700900123',recordType:'deal',recordId:'sample-id'};
    await expect(startRun(db,id,{inputs})).rejects.toThrow('custom ref');
    Object.assign(inputs, sequenceFields({custom:{ref:'Unit 1'}}));
    const live = await startRun(db,id,{inputs});
    const test = await runDryRun(db,id,{inputs});
    expect(test.status).toBe('awaiting_approval');
    expect(test.approvals[0].summary).toBe('Viewing Unit 1\n\nHello Sample');
    expect((await req('GET','/api/runs/'+live.id)).body.approvals).toHaveLength(0);
    const history = await req('GET','/api/runs?recordType=deal&recordId=sample-id');
    expect(history.body.map(r => r.id).sort()).toEqual([live.id,test.id].sort());
    const skipped = await req('POST','/api/runs/'+live.id+'/skip-step',{});
    expect(skipped.status).toBe(409);
    const approved = await req('POST', '/api/approvals/'+test.approvals[0].id+'/decide', {decision:'approve'});
    expect(approved.status).toBe(200);
    const result = (await req('GET','/api/runs/'+test.id)).body;
    expect(result.mockEmails).toMatchObject([{subject:'Viewing Unit 1', body:'Hello Sample'}]);
    expect(result.calls).toHaveLength(0);
    expect((await req('GET','/api/runs/'+live.id)).body.approvals).toHaveLength(0);
  });

  it('drafts email and sequence templates without sending record values or accepting arbitrary steps', async () => {
    const topic = 'Arrange a viewing at {{record_address}}';
    const template = {subject:'Viewing', body:'Hello {{name}}, can we view {{record_address}}?'};
    let answer = template;
    let sent;
    const aiApp = await buildApp({db, attachmentsDir, runRecipes:false,
      agent:{askAi:{url:'https://sample.invalid',model:'sample'}},
      fetchImpl: async (_, opts) => {
        sent = JSON.parse(opts.body).messages.at(-1).content;
        return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
      },
    });
    try {
      const response = await aiApp.inject({method:'POST',url:'/api/recipes/email-template',
        headers:{authorization:'Bearer '+ownerToken},payload:{topic,record:{address:'Sample address'}}});
      expect(response.json()).toEqual(template);
      expect(sent).toBe(topic);
      const generate = () => aiApp.inject({method:'POST',url:'/api/recipes/draft-sequence',
        headers:{authorization:'Bearer '+ownerToken},payload:{prompt:'Email, wait and call',
          fields:['record_address'],record:{address:'Private address'}}});
      answer = {name:'Viewing',actions:[{type:'email.send',...template},
        {type:'wait.duration',days:2},{type:'call.place',body:'Ask for times'}]};
      expect((await generate()).json()).toEqual(answer);
      expect(sent).not.toContain('Private address');
      expect(JSON.parse(sent).fields).toContain('record_address');
      for (const action of [{type:'notify'}, {type:'wait.duration',days:-1},
        {type:'call.place',body:'Ask {{custom_missing}}'}, {type:'call.place',body:'Ask',to:'other'}]) {
        answer = {name:'Invalid', actions:[action]};
        expect((await generate()).statusCode).toBe(400);
      }
    } finally {
      await aiApp.close();
    }
  });
});

describe('connected operations', () => {
  it('uses the configured callback, keeps transcript-only reports and ignores replays', async () => {
    const { vapiCallback } = await import('../src/domain/recipes/providers.js');
    expect(vapiCallback('http://localhost')).toBeNull();
    const url = new URL(vapiCallback('https://hooks.example/')).pathname;
    const provider = new VapiCallProvider({inboundAssistantId:'inbound'});
    expect(provider.parseWebhook({message:{type:'assistant-request'}}).assistantResponse).toEqual({assistantId:'inbound'});
    const payload = {message:{type:'end-of-call-report',call:{id:'vapi-out-2',type:'outboundPhoneCall',
      customer:{number:'+447700900123'},phoneNumber:{number:'+447700900199'}}, transcript:'Please confirm the inspection.'}};
    const deliver = () => app.inject({method:'POST',url,headers:{'x-vapi-secret':'super-secret-vapi'},payload});
    const first = await deliver();
    expect(first.statusCode).toBe(200);
    expect((await deliver()).json()).toMatchObject({duplicate:true,callId:first.json().callId});
    const call = (await req('GET','/api/calls/'+first.json().callId)).body;
    expect(call).toMatchObject({contact_id:ids.contact,to_number:'+447700900123',from_number:'+447700900199',
      transcript:[{text:'Please confirm the inspection.'}]});
    const health = (await req('GET','/api/recipes/vapi/status')).body;
    expect(health.last.transcript).toBeTruthy();
    expect(JSON.stringify(health)).not.toContain('super-secret-vapi');
  });

  it('leaves a shared agent unassigned until the owner picks the job, and avoids duplicate tasks', async () => {
    const {processCallEvent} = await import('../src/domain/recipes/calls.js');
    const second = await req('POST','/api/properties',{entity_id:ids.entity,name:'Other sample property',letting_agent_id:ids.agent});
    expect(second.status).toBe(201);
    const call = await processCallEvent(db,{provider:'vapi',providerCallId:'shared',fromNumber:'+447700900110'});
    expect(call.property_id).toBeNull();
    const create = () => req('POST','/api/calls/'+call.id+'/task',{project_id:ids.project,name:'Confirm engineer visit'});
    const first = await create();
    expect(first.status).toBe(200);
    expect((await create()).body.id).toBe(first.body.id);
    expect((await req('GET','/api/calls/'+call.id)).body.property_id).toBe(ids.property);
  });

  it('uses the Gmail receipt and stops on an imported reply from the correct sender only', async () => {
    const {HermesEmailProvider} = await import('../src/domain/recipes/providers.js');
    const {sequenceRecipe,readActions} = await import('../../src/lib/sequence.js');
    const mail = new HermesEmailProvider({db,webhookUrl:'https://example.test',fetchImpl:async()=>({
      ok:true,json:async()=>({threadId:'gmail-1',messageId:'mail-1'})})});
    // The mail address is only told once the email is approved, and it was: a person pressed Send.
    const { queuedApprovalId } = await mail.send({to:'agent@example.test',subject:'Evidence',body:'Please send',actor:'owner',by:{way:'direct_email',place:'app'}});
    const { status: gone, result } = (await db.query('SELECT status, result FROM approvals WHERE id=$1',[queuedApprovalId])).rows[0];
    expect(gone).toBe('done');
    const receipt = {...result,to:['agent@example.test']};
    expect(receipt.threadId).toBe('gmail-1');
    const recipe = sequenceRecipe('Evidence',[{type:'email.send',subject:'Certificate',body:'Please send'},
      {type:'wait.duration',days:2,stopOnReply:true},{type:'call.place',body:'Follow up'}]);
    expect(sequenceRecipe(recipe.name,readActions(recipe))).toEqual(recipe);
    const created = await req('POST','/api/recipes',recipe);
    expect(created.status,JSON.stringify(created.body)).toBe(201);
    const run = await startRun(db,created.body.id,{inputs:{email:'agent@example.test',phone:'+447700900110'}});
    await db.query("UPDATE recipe_step_runs SET status='waiting',step_id='action1',waiting_for=$2 WHERE run_id=$1",
      [run.id,JSON.stringify({eventKind:'email.reply',threadIds:[receipt.threadId],expectedThreads:[receipt],matchedReplies:[]})]);
    const insert = from => db.query(`INSERT INTO emails(id,message_id,thread_ref,direction,from_address,domain,received_at)
      VALUES ($1,$1,'gmail-1','in',$1,'example.test',now())`,[from]);
    await insert('other@example.test');
    await tickScheduler(db,{maxSteps:0});
    const status = async ()=>(await db.query('SELECT status FROM recipe_runs WHERE id=$1',[run.id])).rows[0].status;
    expect(await status()).not.toBe('completed');
    await insert('agent@example.test');
    await tickScheduler(db,{maxSteps:0});
    expect(await status()).toBe('completed');
  });

  it('keeps waiting through automated responses and a different mailbox, then accepts a colleague on the exact thread', async()=>{
    const {recordDelivery}=await import('../src/domain/emailThreads.js');
    const {sequenceRecipe}=await import('../../src/lib/sequence.js');
    const mailbox='owner@landlord.test';
    const receipt={threadId:'gmail-scoped',rfcMessageId:'<sent@landlord.test>',mailbox,to:['agent@lettings.test']};
    const recipe=sequenceRecipe('Scoped evidence',[{type:'email.send',subject:'Certificate',body:'Please send'},
      {type:'wait.duration',days:2,stopOnReply:true},{type:'call.place',body:'Follow up'}]);
    const created=await req('POST','/api/recipes',recipe);
    const run=await startRun(db,created.body.id,{inputs:{email:receipt.to[0],phone:'+447700900110'}});
    await recordDelivery(db,receipt,receipt,'engine');
    const post=(messageId,patch={})=>req('POST','/api/email/n8n-ingest',{
      mailbox,messageId,from:'colleague@agency.test',references:['<older>',receipt.rfcMessageId],...patch});
    expect((await post('wrong',{mailbox:'personal@example.test'})).body.ignored).toBe(true);
    expect((await post('absent',{subject:'Out of office'})).status).toBe(201);
    expect((await post('bounce',{from:'postmaster@agency.test'})).status).toBe(201);
    await db.query("UPDATE recipe_step_runs SET status='waiting',step_id='action1',waiting_for=$2 WHERE run_id=$1",
      [run.id,JSON.stringify({eventKind:'email.reply',threadIds:[receipt.threadId],expectedThreads:[receipt],matchedReplies:[]})]);
    const status=async()=>(await db.query('SELECT status FROM recipe_runs WHERE id=$1',[run.id])).rows[0].status;
    await tickScheduler(db,{maxSteps:0});
    expect(await status()).not.toBe('completed');
    expect((await post('colleague')).status).toBe(201);
    await tickScheduler(db,{maxSteps:0});
    expect(await status()).toBe('completed');
  });

  it('schedules a register date once, with an approval and the real linked agent', async () => {
    const {sequenceRecipe} = await import('../../src/lib/sequence.js');
    const draft = sequenceRecipe('Due',[{type:'email.send',subject:'{{record_item}}',body:'Due {{record_due}} at {{record_address}}'}]);
    draft.trigger = {...draft.trigger,kind:'relativeDate',source:'compliance',offsetDays:-7};
    const created = await req('POST','/api/recipes',draft);
    expect(created.status).toBe(201);
    await db.query('UPDATE properties SET letting_agent_id=$1 WHERE id=$2',[ids.agent,ids.property]);
    await db.query("INSERT INTO compliance_items(id,property_id,rule_key,next_due) VALUES ('sample-due',$1,'gas','2028-02-08')",[ids.property]);
    const now = new Date('2028-02-01T10:00:00Z');
    for (let i=0;i<2;i++) await tickScheduler(db,{now,maxSteps:0});
    const {rows} = await db.query('SELECT * FROM recipe_runs WHERE recipe_id=$1',[created.body.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].inputs.email).toBe('desk@sample-lettings.example');
    await tickScheduler(db,{now,onlyRunId:rows[0].id,checkCronTriggers:false});
    await tickScheduler(db,{now:new Date(+now+19999),onlyRunId:rows[0].id,checkCronTriggers:false});
    expect((await req('GET','/api/runs/'+rows[0].id)).body.status).toBe('waiting');
    await tickScheduler(db,{now:new Date(+now+20000),onlyRunId:rows[0].id,checkCronTriggers:false});
    expect((await req('GET','/api/runs/'+rows[0].id)).body.status).toBe('awaiting_approval');
  });

  it('only exports approved live bookings and keeps their identity when rescheduled', async () => {
    const {calendarSyncPayload} = await import('../src/domain/calendar.js');
    const installed=await req('POST','/api/recipes/marketplace/generic-booking/install',{});
    expect(installed.status).toBe(201);
    await req('PUT','/api/recipes/'+installed.body.id,{enabled:true});
    const run = await startRun(db,installed.body.id,{inputs:{business:{name:'Sample inspections'}}});
    const test = await startRun(db,'generic-booking',{dryRun:true});
    for(const id of [run.id,test.id]) await db.query("INSERT INTO recipe_calendar_events(id,run_id,title) VALUES ($1,$1,'Inspection')",[id]);
    await db.query("UPDATE settings SET value=$1 WHERE key='calendar_sync'",[JSON.stringify({enabled:true,syncBookings:true})]);
    const booking = (id,hours)=>req('POST','/api/runs/'+id+'/bookings/'+id,{
      start:new Date(Date.now()+hours*3600000).toISOString(),end:new Date(Date.now()+(hours+1)*3600000).toISOString()});
    expect((await booking(test.id,2)).status).toBe(400);
    expect((await calendarSyncPayload(db)).bookings).toHaveLength(0);
    expect((await booking(run.id,2)).status).toBe(200);
    const first = (await calendarSyncPayload(db)).bookings[0];
    expect(first.googleEnd.dateTime).not.toBe(first.googleStart.dateTime);
    await booking(run.id,4);
    expect((await calendarSyncPayload(db)).bookings[0].googleId).toBe(first.googleId);
  });

  it('defaults seeded example recipes to disabled (F-119) and supports /api/recipes/runs (F-100)', async () => {
    const listRes = await req('GET', '/api/recipes?isExample=true');
    expect(listRes.status).toBe(200);
    const examples = listRes.body.filter((r) => r.is_example);
    expect(examples.length).toBeGreaterThan(0);
    for (const ex of examples) {
      expect(ex.enabled).toBe(false);
    }

    const runsRes = await req('GET', '/api/recipes/runs');
    expect(runsRes.status).toBe(200);
    expect(Array.isArray(runsRes.body)).toBe(true);
    expect(runsRes.body.length).toBeGreaterThan(0);
  });

  it('attaches recipes to records and hydrates context on startRun (F-101)', async () => {
    const created = await req('POST', '/api/recipes', {
      name: 'Contact Attached Recipe',
      attached_record_type: 'contact',
      attached_record_id: ids.contact,
      steps: [
        { id: 'n1', type: 'notify', name: 'Notify', config: { title: 'Hi {{contact.name}}', message: '{{contact.email}}' } },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.body.attached_record_type).toBe('contact');
    expect(created.body.attached_record_id).toBe(ids.contact);

    const runRes = await req('POST', `/api/recipes/${created.body.id}/runs`, {
      dryRun: true,
      recordType: 'contact',
      recordId: ids.contact,
    });
    expect(runRes.status).toBe(201);
    expect(runRes.body.run.record_type).toBe('contact');
    expect(runRes.body.run.record_id).toBe(ids.contact);
    expect(runRes.body.run.inputs.contact.email).toBe('quotes@sample-roofing.example');

    const filteredRuns = await req('GET', `/api/recipes/runs?record_type=contact&record_id=${ids.contact}`);
    expect(filteredRuns.status).toBe(200);
    expect(filteredRuns.body.some((r) => r.id === runRes.body.run.id)).toBe(true);
  });

  it('creates one-shot recipes and filters hidden_after > 90 days by default (F-130)', async () => {
    const launched = await req('POST', '/api/recipes/one-shot', {
      name: 'Quick One-Shot Outreach',
      contact: { name: 'One Shot Roofer', email: 'oneshot@sample.example' },
      channel: 'email',
      subject: 'Urgent roof check',
      instructions: 'Please confirm availability tomorrow.',
      dryRun: true,
    });
    expect(launched.status).toBe(201);
    expect(launched.body.recipe.is_one_shot).toBe(true);
    expect(launched.body.run.one_shot).toBe(true);

    const activeList = await req('GET', '/api/recipes?is_one_shot=true');
    expect(activeList.status).toBe(200);
    expect(activeList.body.some((r) => r.id === launched.body.recipe.id)).toBe(true);

    // Past its hide date but run today: still in use, so it stays on the page (F-354).
    await db.query("UPDATE recipes SET hidden_after = now() - interval '1 day' WHERE id = $1", [launched.body.recipe.id]);
    const inUse = await req('GET', '/api/recipes?is_one_shot=true');
    expect(inUse.body[0].id).toBe(launched.body.recipe.id);

    // Not run for more than 90 days: hidden.
    await db.query("UPDATE recipe_runs SET started_at = now() - interval '91 days' WHERE recipe_id = $1", [launched.body.recipe.id]);

    const hiddenByDefault = await req('GET', '/api/recipes?is_one_shot=true');
    expect(hiddenByDefault.body.some((r) => r.id === launched.body.recipe.id)).toBe(false);

    const withHidden = await req('GET', '/api/recipes?is_one_shot=true&include_hidden=true');
    expect(withHidden.body.some((r) => r.id === launched.body.recipe.id)).toBe(true);
  });

  it('evaluates plain-English If conditions with fallback actions & records ai_review (F-124, F-126)', async () => {
    const created = await req('POST', '/api/recipes', {
      name: 'If Action & AI Review Recipe',
      steps: [
        {
          id: 'if_step',
          type: 'if',
          name: 'Check outcome',
          config: {
            rules: [
              { condition: 'contact agrees to a viewing', action: 'update_calendar_viewing', note: 'Property viewing agreed' },
              { condition: 'sends invoice', action: 'attach_invoice_to_property', note: 'Invoice received' },
            ],
            else: 'draft_step',
          },
        },
        {
          id: 'draft_step',
          type: 'if',
          name: 'Draft follow-up if disagreed',
          config: {
            rules: [
              { condition: 'contact disagrees', action: 'draft_reply_to_drafts', note: 'Follow-up summary' },
            ],
          },
        },
      ],
    });
    expect(created.status).toBe(201);

    const run = await startRun(db, created.body.id, {
      dryRun: true,
      inputs: {
        propertyId: ids.property,
        replyText: 'Yes, I agrees to a viewing on Tuesday at 10am.',
        contact: { name: 'Sam Tenant', email: 'sam@sample.example' },
      },
    });
    await tickScheduler(db, { onlyRunId: run.id, checkCronTriggers: false });

    const runDetail = await req('GET', `/api/runs/${run.id}`);
    expect(runDetail.status).toBe(200);
    expect(runDetail.body.status).toBe('completed');
    expect(runDetail.body.ai_review).toBeTruthy();
    expect(typeof runDetail.body.ai_review.summary).toBe('string');
    expect(runDetail.body.calendarEvents.some((ev) => /viewing/i.test(ev.title))).toBe(true);

    // Verify draft_reply_to_drafts action inserts into email_drafts
    const draftRun = await startRun(db, created.body.id, {
      dryRun: true,
      inputs: {
        propertyId: ids.property,
        replyText: 'Sorry, contact disagrees and declines.',
        contact: { name: 'Sam Tenant', email: 'sam@sample.example' },
      },
    });
    await tickScheduler(db, { onlyRunId: draftRun.id, checkCronTriggers: false });
    const draftStep = await db.query(
      "SELECT output FROM recipe_step_runs WHERE run_id = $1 AND step_id = 'draft_step' ORDER BY started_at DESC LIMIT 1",
      [draftRun.id],
    );
    expect(draftStep.rows[0].output.actionsTaken[0].action).toBe('draft_reply_to_drafts');
    const drafts = await db.query("SELECT * FROM email_drafts WHERE status = 'draft'");
    expect(drafts.rows.length).toBeGreaterThan(0);
  });

  it('drafts call scripts and places one-shot calls with DNC gate & auto calendar booking (F-113)', async () => {
    const draftRes = await req('POST', '/api/recipes/calls/draft-script', {
      goal: 'Arrange a gas safety inspection viewing next Tuesday',
      contactName: 'Alex Plumber',
      company: 'Alex Heating',
      propertyContext: '12 Oak Street',
    });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.script).toContain('Alex Plumber');
    expect(draftRes.body.disclosure).toContain('AI assistant');

    const callRes = await req('POST', '/api/recipes/calls/one-shot', {
      newContact: { name: 'Booking Agent', phone: '+447700900333', email: 'agent333@sample.example' },
      propertyId: ids.property,
      goal: 'Book Tuesday viewing',
      script: draftRes.body.script,
      guardrails: { maxMinutes: 5, mayCommit: true, autoBookCalendar: true },
      mockScenario: 'booked',
    });
    expect(callRes.status).toBe(201);
    expect(callRes.body.call.id).toBeTruthy();
    expect(callRes.body.actionsTaken.some((a) => a.type === 'calendar_viewing_booked')).toBe(true);

    // Do-not-call contact must still be blocked
    const dnc = await req('POST', '/api/contacts', { name: 'DNC Contact', phone: '+447700900444', do_not_call: true });
    expect(dnc.status).toBe(201);
    const blocked = await req('POST', '/api/recipes/calls/one-shot', {
      contactId: dnc.body.id,
      goal: 'Attempt DNC call',
      script: 'Hello',
    });
    expect(blocked.status).toBe(400);
    expect(String(blocked.body?.error || '')).toMatch(/do[_ -]not[_ -]call/i);
  });
});

it('prevents repeat dialling when Vapi accepts a request but the response is lost',async()=>{
  const {createProviders} = await import('../src/domain/recipes/providers.js');
  await db.query("UPDATE settings SET value=$1 WHERE key='recipe_providers'",[JSON.stringify({calls:'vapi'})]);
  let attempts=0;
  const providers=await createProviders({db,env:{PUBLIC_URL:'https://example.test',VAPI_API_KEY:'test',VAPI_PHONE_NUMBER_ID:'test',VAPI_WEBHOOK_SECRET:'test'},
    fetchImpl:async(url,init)=>{
      attempts++;
      expect(JSON.parse(init.body).assistant.server.url).toBe('https://example.test/webhooks/calls/vapi');
      throw Error('response lost');
    }});
  const place=async()=>providers.calls.placeCall({to:'+447700900123',brief:'Hello',clearance: await approvedToSend(db, { channel: 'call', to: '+447700900123', body: 'Hello' }),idempotencyKey:'ambiguous-send'});
  await expect(place()).rejects.toThrow('response lost');
  await expect(place()).rejects.toThrow('uncertain');
  expect(attempts).toBe(1);
});

describe('One shot and supplier addressing',()=>{
  it('uses each supplier when the email uses item.email without an explicit loop',async()=>{
    const created=await req('POST','/api/recipes',{name:'Search plumbing services',steps:[
      {id:'find',type:'research.find',config:{trade:'Plumbers',count:3}},
      {id:'send',type:'email.send',config:{to:'{{item.email}}',subject:'Enquiry',body:'Hello {{item.name}}'}}
    ]});
    expect(created.status,JSON.stringify(created.body)).toBe(201);
    const res=await req('POST','/api/recipes/'+created.body.id+'/dry-run',{});
    expect(res.body.status,JSON.stringify(res.body).slice(-800)).toBe('completed');
    expect(res.body.mockEmails).toHaveLength(3);
    expect(new Set(res.body.mockEmails.map(m=>String(m.to_addresses))).size).toBe(3);
  });
  it('requires the bound target and allows only one live launch, including simultaneous attempts',async()=>{
    const {body}=await req('POST','/api/recipes',{name:'Once only',is_one_shot:true,
      attached_record_type:'contact',attached_record_id:ids.contact,
      steps:[{id:'ping',type:'notify',config:{title:'Test',message:'Test'}}]});
    const run=(extra={})=>req('POST','/api/recipes/'+body.id+'/runs',{tick:false,...extra});
    expect((await run({recordId:'not-this-contact'})).status).toBe(400);
    expect((await run({dryRun:true})).status).toBe(201);
    expect((await Promise.all([run(),run()])).map(r=>r.status).sort()).toEqual([201,400]);
  });
});

it('tracks queued calls through the real report, ignores retries and keeps the original links',async()=>{
  const {queueCall,processCallEvent}=await import('../src/domain/recipes/calls.js');
  const now=new Date();
  const info={provider:'vapi',providerCallId:'queued-demo'};
  const queued=await queueCall(db,info,{phone:'+447700900123',contactId:ids.contact,propertyId:ids.property,now});
  expect(queued.status).toBe('queued');
  const report={...info,direction:'outbound',summary:'Visit on Friday',durationSec:45,actionItems:['Check access']};
  const saved=await processCallEvent(db,report);
  expect(saved).toMatchObject({id:queued.id,status:'completed',duration_sec:45,contact_id:ids.contact,property_id:ids.property});
  expect((await processCallEvent(db,report)).duplicate).toBe(true);
  for(const [type,id] of [['contact',ids.contact],['property',ids.property]]) {
    const activity=await req('POST','/api/agent/activity',{type,id});
    expect(activity.status,JSON.stringify(activity.body).slice(0,160)).toBe(200);
    const entries=activity.body.filter(e=>e.kind==='call' && e.id===queued.id);
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toBe('Visit on Friday');
    expect(entries[0]).not.toHaveProperty('transcript');
  }
});

it('records one-shot and reusable recipe setup and outcomes without showing dry runs',async()=>{
  const company=(await req('POST','/api/companies',{name:'Demo Services'})).body;
  const target={type:'company',id:company.id};
  for(const once of [true,false]){
    const recipe=await req('POST','/api/recipes',{name:once?'Once':'Reusable',is_one_shot:once,
      attached_record_type:target.type,attached_record_id:target.id,
      default_ai_agent:'conn::astra',
      steps:[{id:'note',type:'log',quiet:false,config:{text:'Reviewed {{record.name}}'}}]});
    expect(recipe.status,JSON.stringify(recipe.body)).toBe(201);
    expect(recipe.body.default_ai_agent).toBe('conn::astra');
    const url='/api/recipes/'+recipe.body.id;
    expect((await req('POST',url+'/dry-run',{})).status).toBe(201);
    const live=await req('POST',url+'/runs',{tick:true});
    expect(live.status,JSON.stringify(live.body).slice(0,180)).toBe(201);
    const countdown=await req('GET','/api/runs/countdowns');
    expect(countdown.body.rows.some(s=>s.run_id===live.body.id)).toBe(true);
    await tickScheduler(db,{now:new Date(Date.now()+21000),onlyRunId:live.body.id,checkCronTriggers:false});
  }
  const quietDefault=await req('POST','/api/recipes',{name:'Quiet default',
    steps:[{id:'note',type:'log',config:{text:'Quiet note'}}]});
  expect(quietDefault.status).toBe(201);
  const quietRun=await req('POST',`/api/recipes/${quietDefault.body.id}/runs`,{tick:true});
  expect(quietRun.status).toBe(201);
  const quietCountdown=await req('GET','/api/runs/countdowns');
  expect(quietCountdown.body.rows.some(s=>s.run_id===quietRun.body.id)).toBe(false);
  await tickScheduler(db,{now:new Date(Date.now()+21000),onlyRunId:quietRun.body.id,checkCronTriggers:false});
  const events=(await req('POST','/api/agent/activity',target)).body;
  expect(events.filter(e=>e.kind==='recipe.created').map(e=>e.one_shot).sort()).toEqual([false,true]);
  expect(events.filter(e=>e.kind==='run')).toHaveLength(2);
  expect(events.filter(e=>e.text==='Reviewed Demo Services')).toHaveLength(2);
});

it('uses only explicitly selected prior call information in linked recipe tags',async()=>{
  const {processCallEvent}=await import('../src/domain/recipes/calls.js');
  const contact=(await req('POST','/api/contacts',{name:'Sample inspector',phone:'+447700900201'})).body;
  await processCallEvent(db,{provider:'vapi',providerCallId:'previous-report',contactId:contact.id,
    fromNumber:contact.phone,summary:'Return on Monday',actionItems:['Check keys']});
  const target={type:'contact',id:contact.id};
  expect((await req('POST','/api/agent/activity/last-call',target)).body).toEqual({summary:'Return on Monday'});
  const recipe=(await req('POST','/api/recipes',{name:'Check history',
    attached_record_type:'contact',attached_record_id:contact.id,
    steps:[{id:'log',type:'log',config:{text:'Reminder {{lastCall.summary}}'}}]})).body;
  const result=await req('POST','/api/recipes/'+recipe.id+'/runs',{tick:true});
  expect(result.body.status).toBe('waiting');
  await tickScheduler(db,{now:new Date(Date.now()+21000),onlyRunId:result.body.id,checkCronTriggers:false});
  expect((await req('GET','/api/runs/'+result.body.id)).body.status).toBe('completed');
  const events=(await req('POST','/api/agent/activity',target)).body;
  expect(events.some(x=>x.text==='Reminder Return on Monday')).toBe(true);
  const activity=(await req('POST','/api/agent/activity',{type:'recipe',id:recipe.id})).body;
  expect(activity.some(x=>x.kind==='recipe.created')).toBe(true);
  expect(activity.some(x=>x.kind==='run')).toBe(true);
});

it('does not treat numbers or addresses in call history as authorised recipients',async()=>{
  const recipient='unverified@example.test';
  const gate=await checkSafetyGate(null,{action:'email.send',recipient,
    run:{inputs:{record_last_call:recipient},context:{lastCall:{summary:recipient},record:{action_items:[recipient]}}}});
  expect(gate.code).toBe('unnamed_recipient');
});

describe('Telegram owner approvals and Workshop agent routing', () => {
  it('RealNotifyProvider sends Telegram sendMessage with inline_keyboard (https URL & callback_data)', async () => {
    const { RealNotifyProvider } = await import('../src/domain/recipes/providers.js');
    const calls = [];
    const notify = new RealNotifyProvider({
      db,
      telegramBotToken: '12345:test-token',
      telegramChatId: '987654321',
      telegramEnabled: true,
      fetchImpl: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });

    // Local HTTP links fall back to inline callback_data when approvalId is given
    const res1 = await notify.push({
      title: 'Approve quote <£380>',
      message: 'Sample Roofing Ltd & Co.',
      approvalId: 'appr-1',
      actions: [
        { label: 'Approve', decision: 'approve', url: 'http://localhost:8787/api/approvals/signed/tok1' },
        { label: 'Reject', decision: 'reject', url: 'https://nectaros.example/api/approvals/signed/tok2' },
      ],
      url: 'https://nectaros.example/#/recipes/runs/run-1',
    });
    expect(res1.delivered).toBe(true);
    expect(res1.provider).toBe('telegram');
    expect(calls[0].url).toContain('https://api.telegram.org/bot12345%3Atest-token/sendMessage');
    expect(calls[0].body.chat_id).toBe('987654321');
    expect(calls[0].body.text).toContain('&lt;£380&gt;');
    expect(calls[0].body.text).toContain('&amp; Co.');
    expect(calls[0].body.reply_markup.inline_keyboard[0]).toEqual([
      { text: 'Approve', callback_data: 'ap:appr-1:approve' },
      { text: 'Reject', url: 'https://nectaros.example/api/approvals/signed/tok2' },
    ]);
    expect(calls[0].body.reply_markup.inline_keyboard[1]).toEqual([
      { text: 'Open in NectarOS', url: 'https://nectaros.example/#/recipes/runs/run-1' },
    ]);
  });

  it('aiStageReview pushes notification with approvalId when AI flags needsApproval', async () => {
    const { aiStageReview } = await import('../src/domain/recipes/engine.js');
    const recipeRes = await req('POST', '/api/recipes', {
      name: 'AI Review Alert Test',
      steps: [{ id: 's1', type: 'log', name: 'Log step', config: { text: 'Quote £950 received' }, next: null }],
    });
    expect(recipeRes.status).toBe(201);
    const runId = 'run-ai-review-tg-test';
    await db.query(
      `INSERT INTO recipe_runs (id, recipe_id, recipe_version, dry_run, status, inputs, limits, context)
       VALUES ($1, $2, 1, false, 'running', '{}', '{}', '{}')`,
      [runId, recipeRes.body.id],
    );
    const pushed = [];
    const mockProviders = {
      notify: {
        push: async (payload) => {
          pushed.push(payload);
          return { delivered: true, provider: 'telegram' };
        },
      },
    };

    const review = await aiStageReview(db, {
      run: { id: runId, dry_run: false, inputs: {} },
      recipe: recipeRes.body,
      step: recipeRes.body.steps[0],
      stepRun: { id: 'sr-ai-tg-1', step_id: 's1' },
      output: { summary: 'Quote £950 exceeds cap' },
      askAi: { url: 'http://mock-ai.local/v1', model: 'test-model' },
      providers: mockProviders,
      baseUrl: 'https://nectaros.example',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({ summary: 'Quote exceeds £500 cap', recommendedAction: 'approve_spend', needsApproval: true, important: true }) },
          }],
        }),
      }),
    });

    expect(review.needsApproval).toBe(true);
    expect(pushed.length).toBe(1);
    expect(pushed[0].approvalId).toBeTruthy();
    expect(pushed[0].actions.length).toBe(2);
    expect(pushed[0].url).toBe(`https://nectaros.example/#/recipes/runs/${runId}`);
    const runRow = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [runId])).rows[0];
    expect(runRow.status).toBe('awaiting_approval');
  });

  it('Telegram webhook verifies secret + chat ID and resolves pending approvals', async () => {
    await db.query(
      `INSERT INTO settings (key, effective_from, value) VALUES ('recipe_providers', '1900-01-01', $1)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ calls: 'mock', sms: 'mock', email: 'mock', notify: 'telegram', telegramEnabled: true, telegramChatId: '555111222' })],
    );
    await saveProviderSecrets(db, { telegramBotToken: 'bot-tok-test', telegramWebhookSecret: 'tg-secret-xyz' });

    const apprId = 'appr-tg-webhook-1';
    await db.query(
      `INSERT INTO approvals (id, kind, title, summary, payload, executor, requested_by, status)
       VALUES ($1, 'recipe', 'Approve £380 repair', 'Test summary', '{}', 'nectaros', 'engine', 'pending')`,
      [apprId],
    );

    const badSecret = await app.inject({
      method: 'POST',
      url: '/api/recipes/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': 'wrong' },
      payload: { callback_query: { id: 'cb1', data: `ap:${apprId}:approve`, message: { chat: { id: 555111222 }, message_id: 10 } } },
    });
    expect(badSecret.statusCode).toBe(403);

    const badChat = await app.inject({
      method: 'POST',
      url: '/api/recipes/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-secret-xyz' },
      payload: { callback_query: { id: 'cb2', data: `ap:${apprId}:approve`, message: { chat: { id: 999999 }, message_id: 10 } } },
    });
    expect(badChat.statusCode).toBe(403);

    const good = await app.inject({
      method: 'POST',
      url: '/api/recipes/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': 'tg-secret-xyz' },
      payload: { callback_query: { id: 'cb3', data: `ap:${apprId}:approve`, message: { chat: { id: 555111222 }, message_id: 10, text: 'Approve £380 repair' } } },
    });
    expect(good.statusCode).toBe(200);
    const body = JSON.parse(good.body);
    expect(body.ok).toBe(true);
    expect(body.decision).toBe('approve');
    const row = (await db.query('SELECT status, decided_by FROM approvals WHERE id = $1', [apprId])).rows[0];
    expect(row.status).toBe('approved');
    expect(row.decided_by).toBe('telegram');
  });

  it('POST /api/recipes/draft-sequence resolves Workshop agent via agent_defaults when askAi is null', async () => {
    const tempDb = await connectMemory();
    await migrate(tempDb);
    const seen = [];
    const customApp = await buildApp({
      db: tempDb,
      attachmentsDir,
      apiToken: API_TOKEN,
      askAi: null,
      runRecipes: false,
      fetchImpl: async (url, init) => {
        seen.push({ url, body: init?.body ? JSON.parse(init.body) : null });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  name: 'Workshop Follow-Up',
                  actions: [
                    { type: 'email.send', subject: 'Hello {{name}}', body: 'Checking in regarding the viewing.' },
                    { type: 'wait.duration', days: 2, stopOnReply: true },
                  ],
                }),
              },
            }],
          }),
        };
      },
    });
    try {
      await tempDb.query(
        `INSERT INTO settings (key, effective_from, value) VALUES ('hermes_chat', '1900-01-01', $1)
         ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ connections: [{ id: 'main', label: 'Main Hermes', url: 'http://hermes.local:8642' }] })],
      );
      await tempDb.query(
        `INSERT INTO workshop_agents (id, name, icon, colour, context, connection, model)
         VALUES ('ws-builder', 'Recipe Builder Bot', 'zap', '#0F8A6C', 'Write crisp UK landlord messages.', 'main', 'hermes-test')`,
      );
      await tempDb.query(
        `INSERT INTO settings (key, effective_from, value) VALUES ('agent_defaults', '1900-01-01', $1)
         ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ recipes_builder: 'workshop::ws-builder' })],
      );

      const res = await customApp.inject({
        method: 'POST',
        url: '/api/recipes/draft-sequence',
        headers: { authorization: `Bearer ${API_TOKEN}` },
        payload: { prompt: 'Send a viewing email and wait 2 days' },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).name).toBe('Workshop Follow-Up');
      expect(seen[0].url).toBe('http://hermes.local:8642/v1/chat/completions');
      expect(seen[0].body.messages[0].content).toContain('Write crisp UK landlord messages.');
    } finally {
      await customApp.close();
      await tempDb.close();
    }
  });

  it('POST /api/recipes/settings/telegram/dry-run-preview creates approval and resolves via webhook', async () => {
    const tempDb = await connectMemory();
    await migrate(tempDb);
    const sent = [];
    const customApp = await buildApp({
      db: tempDb,
      attachmentsDir,
      apiToken: API_TOKEN,
      runRecipes: false,
      fetchImpl: async (url, init) => {
        sent.push({ url, body: init?.body ? JSON.parse(init.body) : null });
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    try {
      await tempDb.query(
        `INSERT INTO settings (key, effective_from, value) VALUES ('recipe_providers', '1900-01-01', $1)
         ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ calls: 'mock', sms: 'mock', email: 'mock', notify: 'telegram', telegramEnabled: true, telegramChatId: '777888999' })],
      );
      await saveProviderSecrets(tempDb, { telegramBotToken: 'bot-preview-tok', telegramWebhookSecret: 'preview-sec' });

      const signedIn = JSON.parse((await customApp.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' } })).body).token;
      const previewRes = await customApp.inject({
        method: 'POST',
        url: '/api/recipes/settings/telegram/dry-run-preview',
        headers: { authorization: `Bearer ${signedIn}` },
        payload: {},
      });
      expect(previewRes.statusCode).toBe(200);
      const previewBody = JSON.parse(previewRes.body);
      expect(previewBody.ok).toBe(true);
      expect(previewBody.approvalId).toBeTruthy();
      expect(sent[0].url).toContain('/sendMessage');
      expect(sent[0].body.chat_id).toBe('777888999');
      expect(sent[0].body.reply_markup.inline_keyboard[0][0].callback_data).toBe(`ap:${previewBody.approvalId}:approve`);

      const cbRes = await customApp.inject({
        method: 'POST',
        url: '/api/recipes/webhooks/telegram',
        headers: { 'x-telegram-bot-api-secret-token': 'preview-sec' },
        payload: {
          callback_query: {
            id: 'cb-prev-1',
            data: `ap:${previewBody.approvalId}:approve`,
            message: { chat: { id: 777888999 }, message_id: 42, text: 'Dry-run preview' },
          },
        },
      });
      expect(cbRes.statusCode).toBe(200);
      const row = (await tempDb.query('SELECT status, decided_by FROM approvals WHERE id = $1', [previewBody.approvalId])).rows[0];
      expect(row.status).toBe('approved');
      expect(row.decided_by).toBe('telegram');
    } finally {
      await customApp.close();
      await tempDb.close();
    }
  });
});

describe('Recipe Marketplace',()=>{
  it('keeps examples read-only, distinct from personal copies and out of the active library',async()=>{
    const base='/api/recipes/marketplace';
    const catalogue=(await req('GET',base)).body;
    expect(catalogue.length).toBeGreaterThanOrEqual(80);
    expect(new Set(catalogue.map(r=>r.key)).size).toBe(catalogue.length);
    for(const example of catalogue){
      expect(example.enabled).toBe(false);
      expect(validateRecipe(example).errors,example.key).toEqual([]);
    }
    expect((await req('GET','/api/recipes')).body.some(r=>r.is_example)).toBe(false);
    const original=(await req('GET','/api/recipes?isExample=true')).body[0];
    await expect(startRun(db,original.id)).rejects.toThrow();
    expect((await req('PATCH','/api/recipes/'+original.id,{enabled:true})).status).toBe(409);
    const copies=[];
    for(let i=0;i<2;i++){
      const installed=await req('POST',base+'/off-market/install',{});
      expect(installed.body).toMatchObject({enabled:false,is_example:false,marketplace_source:'off-market'});
      await expect(startRun(db,installed.body.id)).rejects.toThrow();
      copies.push('/api/recipes/'+installed.body.id);
    }
    const event={eventId:'example',payload:{recordId:'ignored',amount:1}};
    expect((await req('POST',copies[0]+'/incoming',event)).status).toBe(400);
    for(const path of copies) expect((await req('PATCH',path,{enabled:true})).status).toBe(200);
    expect((await req('POST',copies[0]+'/incoming',event)).body.triggered).toBe(1);
    expect((await req('POST',copies[0]+'/incoming',event)).body.triggered).toBe(0);
  });
  it('reads the existing registers and reports without external calls',async()=>{
    const {executeDataStep,processValue}=await import('../src/domain/recipes/dataSteps.js');
    const {SOURCES}=await import('../../src/lib/workflowSteps.js');
    const failures=[];
    for(const key of Object.keys(SOURCES)){
      const run={dry_run:true,record_type:({inspection:'viewing',message:'email'})[key]||'property',record_id:ids.property,property_id:ids.property,context:{record:{entity_id:ids.entity}}};
      try{
        await executeDataStep(db,{run,cfg:{sources:[key],allowPostcodes:true,recordType:'contact'},stepType:'data.read',now:new Date(),fetchImpl:()=>{throw Error('Unexpected network call')}});
      }catch(e){failures.push([key,e.message]);}
    }
    expect(failures).toEqual([]);
    expect(processValue({operation:'calculate',value:100,method:'*',other:0.85})).toBe(85);
    expect(processValue({operation:'aggregate',method:'sum',value:[{a:1},{a:2}],field:'a'})).toBe(3);
    expect(()=>processValue({operation:'calculate',method:'/',value:1,other:0})).toThrow();
  });
});

it('executes copied marketplace chains while disabled in dry runs without calling AI or the postcode service',async()=>{
  for(const [key,expected] of [['viewing-route','AI review skipped'],['jobs-digest','Outstanding jobs'],['asset-sheet','Property fact sheet'],['rent-check','£50']]){
    const installed=await req('POST','/api/recipes/marketplace/'+key+'/install',{});
    expect(installed.status,key).toBe(201);
    const run=await runDryRun(db,installed.body.id,{
      inputs:{current:750,proposed:800},
      ...(key==='asset-sheet'?{recordType:'property',recordId:ids.property}:{}),
      fetchImpl:()=>{throw new Error('Unexpected network access')},
    });
    expect(run.status,JSON.stringify(run.stepRuns.map(s=>[s.step_id,s.error]))).toBe('completed');
    expect(JSON.stringify(run.stepRuns.at(-1).output)).toContain(expected);
  }
});
