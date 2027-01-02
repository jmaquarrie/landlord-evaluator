// Settings › Message approval: what asks first, and that nothing gets round it (domain/sendGate.js, decision 246).
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WAYS } from '../../src/lib/messageApproval.js';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { complete, createApproval, decide, listApprovals } from '../src/domain/approvals.js';
import { processDueUndoApprovals } from '../src/domain/autopilot.js';
import { claimOutbox, requeue } from '../src/domain/outbox.js';
import { askFirst } from '../src/domain/recipes/askFirst.js';
import { createSignedApprovalLinks, createRecipe, getRun, redeemSignedApprovalToken, startRun, tickScheduler, updateRecipe } from '../src/domain/recipes/engine.js';
import { HermesEmailProvider, RealNotifyProvider, TwilioSmsProvider, VapiCallProvider } from '../src/domain/recipes/providers.js';
import { clearanceFor, messageApproval, setRecipeOverride, useClearance } from '../src/domain/sendGate.js';

let db, app, dir, token, contact, clock;
const out = []; // everything that left the building
const post = async (url, init) => { out.push({ url: String(url), body: init.body }); return Response.json({ id: `v${out.length}`, sid: `s${out.length}`, wa_message_id: `w${out.length}`, status: 'queued', messageId: 'm1', threadId: 't1' }); };
const api = async (method, url, payload, auth = token, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}`, ...headers } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const set = async (ways = {}, places = {}) => { const r = await api('PUT', '/api/message-approval', { ways, places }); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body; };
const defaults = { direct_whatsapp: 'send', direct_email: 'send', direct_call: 'send', direct_rent: 'ask', direct_agents: 'ask', direct_signing: 'ask', recipe_email: 'ask', recipe_text: 'ask', recipe_call: 'ask', recipe_whatsapp: 'ask', auto_chasers: 'ask', auto_repairs: 'ask', auto_quotes: 'ask', auto_outreach: 'ask' };
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const waiting = () => rows("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at, id");
const email = (more = {}) => ({ kind: 'email', title: 'Sample', executor: 'n8n', payload: { action: 'send_email', to: ['agent@sample.example'], subject: 'Hello', body: 'Sample message', mailbox: 'owner@sample.example' }, ...more });

let providers;
const tick = async (seconds = 61, onlyRunId = null) => { clock = new Date(clock.getTime() + seconds * 1000); await tickScheduler(db, { providers, now: clock, checkCronTriggers: false, ...(onlyRunId ? { onlyRunId } : {}) }); };
const settle = async (n = 5) => { for (let i = 0; i < n; i += 1) await tick(); };
const text = { id: 'text', type: 'sms.send', config: { to: '+447700900123', body: 'Can you visit on Tuesday?' } };
const ring = { id: 'ring', type: 'call.place', config: { to: '+447700900123', brief: 'Ask when they can visit.' } };
const mail = { id: 'mail', type: 'email.send', config: { to: 'roofer@sample.example', subject: 'Visit', body: 'Can you visit on Tuesday, please?' } };
const make = (steps, more = {}) => createRecipe(db, { name: 'Sample recipe', steps, ...more });
const start = async (recipe, more = {}) => { const run = await startRun(db, recipe.id, { now: clock, ...more }); await settle(); return run; };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'message-approval-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation', fetchImpl: post, agent: { notify: null, askAi: null, approvalToken: 'phone', env: { WHATSAPP_ACCESS_TOKEN: '' } } });
  token = (await api('POST', '/api/auth/setup', { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' }, 'automation')).body.token;
  contact = (await api('POST', '/api/contacts', { name: 'Sample Roofer', phone: '+447700900123', email: 'roofer@sample.example' })).body;
  await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('email', '1990-01-01', $1) ON CONFLICT (key, effective_from) DO NOTHING", [JSON.stringify({})]);
  await db.query(`UPDATE settings SET value = value || '{"sendVia":"n8n","accounts":[{"address":"owner@sample.example"}]}'::jsonb WHERE key = 'email'`);
  await db.query("UPDATE settings SET value = value || '{\"callAnyTime\":true,\"maxCallsPerDay\":0,\"maxAttemptsPerContactPerDay\":0}'::jsonb WHERE key = 'recipe_limits'");
  await api('PUT', '/api/whatsapp/config', { enabled: true, mode: 'n8n', n8n_outbound_url: 'https://n8n.sample.example/webhook/wa' });
  providers = {
    dryRun: false, ownerName: 'Sample Owner',
    calls: new VapiCallProvider({ db, apiKey: 'k', phoneNumberId: 'p', fetchImpl: post }),
    sms: new TwilioSmsProvider({ db, accountSid: 'a', authToken: 'b', fromNumber: '+447700900009', fetchImpl: post }),
    email: new HermesEmailProvider({ db }),
    notify: { name: 'test', push: async () => ({ delivered: true }) },
  };
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  out.length = 0;
  clock = new Date();
  await db.query("UPDATE recipe_runs SET status = 'cancelled' WHERE status NOT IN ('completed', 'failed', 'cancelled', 'expired')");
  await db.query("UPDATE approvals SET status = 'expired' WHERE status IN ('pending', 'approved')");
  await set(defaults, { telegram: true, links: false });
});

describe('the setting', () => {
  it('starts with your own messages going straight out and everything else asking', async () => {
    expect((await messageApproval(db)).ways).toEqual(defaults);
    expect(Object.keys(defaults).sort()).toEqual(WAYS.filter((w) => !w.fixed).map((w) => w.key).sort());
  });

  it('asks when it is missing, unreadable or says something it doesn’t know', async () => {
    const broken = { query: async () => { throw new Error('no database'); } };
    const empty = { query: async () => ({ rows: [] }) };
    const odd = { query: async () => ({ rows: [{ value: { ways: { direct_email: true, recipe_text: 'yes', recipe_call: 'undo', outside: 'send' }, places: { links: 'true' } } }] }) };
    for (const source of [broken, empty, odd]) {
      const cfg = await messageApproval(source);
      expect(new Set(Object.values(cfg.ways))).toEqual(new Set(['ask']));
      expect(cfg.places).toEqual({ telegram: false, links: false });
    }
  });

  it('can only be changed by the owner, signed in', async () => {
    const off = { ways: { recipe_text: 'send' } };
    expect((await api('PUT', '/api/message-approval', off, 'automation')).status).toBe(403);
    expect((await api('PUT', '/api/config/settings/message_approval', { value: off }, 'automation')).status).toBe(403);
    expect((await api('POST', '/api/config/import', { format: 'nectaros-config', settings: [{ key: 'message_approval', effective_from: '2026-01-01', value: off }] }, 'automation')).status).toBe(403);
    expect((await api('PUT', '/api/autopilot', { undoWindowMinutes: 5 }, 'automation')).status).toBe(403);
    expect((await api('PUT', '/api/message-approval', { ways: { outside: 'send' } })).status).toBe(400);
    expect((await api('PUT', '/api/message-approval', { ways: { recipe_text: 'undo' } })).status).toBe(400);
    expect((await messageApproval(db)).ways.recipe_text).toBe('ask');
  });

  it('keeps what was chosen in Autopilot before', async () => {
    const old = await connectMemory();
    await migrate(old);
    const sql = await readFile(new URL('../migrations/110_message_approval.sql', import.meta.url), 'utf8');
    await old.query("DELETE FROM settings WHERE key IN ('message_approval', 'autopilot')");
    await old.query("INSERT INTO settings (key, effective_from, value) VALUES ('autopilot', '2026-01-01', $1)", [JSON.stringify({ tiers: { routineChasers: 'auto', repairFollowUps: 'undo' } })]);
    await old.query(sql.slice(sql.indexOf('INSERT INTO settings')));
    expect((await messageApproval(old)).ways).toEqual({ ...defaults, auto_chasers: 'send', auto_repairs: 'undo' });
    await old.close();
  });
});

describe('messages you send yourself', () => {
  const say = (auth) => api('POST', '/api/whatsapp/reply', { to_phone: contact.phone, body: 'On my way' }, auth);

  it('sends a WhatsApp when you press Send, and waits when you asked it to', async () => {
    const sent = await say();
    expect(sent.body).toMatchObject({ status: 'done', way: 'direct_whatsapp', released_by: 'person' });
    expect(out).toHaveLength(1);
    await set({ direct_whatsapp: 'ask' });
    expect((await say()).body.status).toBe('pending');
    expect(out).toHaveLength(1);
  });

  it('always waits when an automation key asks for the same thing', async () => {
    expect((await say('automation')).body).toMatchObject({ status: 'pending', way: 'outside' });
    expect(out).toHaveLength(0);
  });

  it('tracks a viewing only after successful delivery, unless the deal moved on', async()=>{
    await set({direct_email:'ask'});
    const to='agent@sample.example';
    await db.query("INSERT INTO deals(id,data) VALUES ('visit',$1)",[JSON.stringify({agentEmail:to})]);
    const waiting=async()=> (await db.query("SELECT data FROM deals WHERE id='visit'")).rows[0].data.awaitingViewing;
    for(const outcome of ['failed','moved','sent']){
      const {body}=await api('POST','/api/email/compose',{dealId:'visit',viewingPurpose:'book',to,mailbox:'owner@sample.example',subject:'Visit '+outcome,body:'Can we book?'});
      expect(body.status).toBe('waiting');
      await decide(db,body.id,{decision:'approve'},{actor:'owner',place:'app'});
      expect(await waiting()).toBeUndefined();
      if(outcome==='moved')await db.query("UPDATE deals SET stage='Offer' WHERE id='visit'");
      await complete(db,body.id,{ok:outcome!=='failed'},{actor:'test'});
      expect(await waiting()).toBe(outcome==='sent'?true:undefined);
    }
  });

  it('sends or holds a new email the same way', async () => {
    const write = () => api('POST', '/api/email/compose', { blank: true, to: 'agent@sample.example', mailbox: 'owner@sample.example', subject: 'Hello', body: 'Sample message' });
    expect((await write()).body.status).toBe('queued');
    await set({ direct_email: 'ask' });
    const held = (await write()).body;
    expect(held.status).toBe('waiting');
    expect((await claimOutbox(db)).emails).toHaveLength(1);
    expect((await api('POST', `/api/approvals/${held.id}/decide`, { decision: 'approve' })).body.released_by).toBe('person');
    expect((await claimOutbox(db)).emails).toHaveLength(1);
  });
});

describe('messages an outside program asks for', () => {
  it('ignores anything in the request that claims to be allowed', async () => {
    await set(Object.fromEntries(Object.keys(defaults).map((k) => [k, 'send'])));
    const made = await api('POST', '/api/approvals', { ...email(), way: 'direct_email', place: 'app', released_by: 'person', status: 'approved', autonomyCategory: 'routineChasers', payload: { ...email().payload, way: 'direct_email' } }, 'automation');
    expect(made.body).toMatchObject({ status: 'pending', way: 'outside', released_by: null, auto_approve_at: null });
    expect((await api('POST', `/api/approvals/${made.body.id}/decide`, { decision: 'approve' }, 'automation')).status).toBe(403);
    await expect(decide(db, made.body.id, { decision: 'approve' }, { actor: 'autopilot' })).rejects.toThrow('needs your approval');
    expect((await claimOutbox(db)).emails).toEqual([]);
  });

  it('is refused by the database itself when the code is wrong', async () => {
    const a = await createApproval(db, email());
    await expect(db.query("UPDATE approvals SET status = 'approved' WHERE id = $1", [a.id])).rejects.toThrow('has not been approved');
    await expect(db.query("INSERT INTO approvals (id, kind, title, status) VALUES ('sneaky', 'message', 'Hi', 'approved')")).rejects.toThrow('has not been approved');
  });
});

describe('what was approved is what goes', () => {
  it('can’t be changed afterwards', async () => {
    const a = await createApproval(db, email(), { way: 'direct_email', place: 'app' });
    expect(a.status).toBe('approved');
    await expect(db.query("UPDATE approvals SET payload = jsonb_set(payload, '{body}', '\"Other words\"') WHERE id = $1", [a.id])).rejects.toThrow('cannot be changed');
    await expect(db.query("UPDATE approvals SET file_ids = '{x}' WHERE id = $1", [a.id])).rejects.toThrow('cannot be changed');
  });

  it('gives permission for one message, once', async () => {
    const a = await createApproval(db, email(), { way: 'direct_email', place: 'app' });
    const message = { channel: 'email', to: 'agent@sample.example', subject: 'Hello', body: 'Sample message' };
    const pass = await clearanceFor(db, a.id);
    useClearance(pass, message);
    expect(() => useClearance(pass, message)).toThrow('Nothing approved');
    const other = await clearanceFor(db, a.id);
    expect(() => useClearance(other, { ...message, to: 'someone@else.example' })).toThrow('Nothing approved');
    for (const fake of [null, undefined, true, {}, { approvalId: a.id }]) expect(() => useClearance(fake, message)).toThrow('Nothing approved');
    await expect(clearanceFor(db, a.id, { sending: { body: 'Other words' } })).rejects.toThrow('not the message that was approved');
  });

  it('stops every live sender that has no permission', async () => {
    await expect(providers.calls.placeCall({ to: contact.phone, brief: 'Hello' })).rejects.toThrow('Nothing approved');
    await expect(providers.sms.sendSms({ to: contact.phone, body: 'Hello' })).rejects.toThrow('Nothing approved');
    expect(out).toHaveLength(0);
  });
});

describe('messages NectarOS writes for you', () => {
  const chase = () => createApproval(db, email(), { way: 'auto_chasers' });

  it('takes back what hasn’t left yet when asking is turned on', async () => {
    await set({ auto_chasers: 'send' });
    const a = await chase();
    expect(a).toMatchObject({ status: 'approved', released_by: 'setting' });
    await set({ auto_chasers: 'undo' });
    const timed = await chase();
    expect(timed.auto_approve_at).toBeTruthy();
    await set({ auto_chasers: 'ask' });
    expect((await waiting()).map((x) => [x.id, x.auto_approve_at])).toEqual([[a.id, null], [timed.id, null]]);
    expect((await claimOutbox(db)).emails).toEqual([]);
  });

  it('checks again when it is collected, even if the setting was changed behind its back', async () => {
    await set({ auto_chasers: 'send' });
    const a = await chase();
    await db.query("DELETE FROM settings WHERE key = 'message_approval'");
    try {
      expect(await listApprovals(db, { executor: 'n8n', status: 'approved' })).toEqual([]);
      expect((await claimOutbox(db)).emails).toEqual([]);
      expect((await waiting()).map((x) => x.id)).toEqual([a.id]);
    } finally { await set(defaults, { telegram: true, links: false }); }
  });

  it('doesn’t send one whose timer ran out after asking was turned on', async () => {
    await set({ auto_chasers: 'undo' });
    const a = await chase();
    await db.query("UPDATE approvals SET auto_approve_at = now() - interval '1 minute' WHERE id = $1", [a.id]);
    await db.query("UPDATE settings SET value = jsonb_set(value, '{ways,auto_chasers}', '\"ask\"') WHERE key = 'message_approval'");
    expect(await processDueUndoApprovals(db)).toMatchObject({ approved: 0 });
    expect((await waiting()).map((x) => x.id)).toEqual([a.id]);
  });
});

describe('where you can approve', () => {
  it('refuses links and phone buttons for messages until you allow them, and always lets you say no', async () => {
    const a = await createApproval(db, email());
    const phone = (decision) => api('POST', `/api/approvals/${a.id}/decide`, { decision }, 'automation', { 'x-approval-token': 'phone' });
    expect((await phone('approve')).status).toBe(403);
    const { links } = await createSignedApprovalLinks(db, a.id, { choices: ['approve', 'reject'], expiresHours: 1 });
    await expect(redeemSignedApprovalToken(db, links[0].token)).rejects.toThrow('switched off');
    await set({}, { links: true });
    expect((await redeemSignedApprovalToken(db, links[0].token)).approval.released_by).toBe('person');
    await set({}, { links: false });
    const b = await createApproval(db, email());
    expect((await api('POST', `/api/approvals/${b.id}/decide`, { decision: 'reject' }, 'automation', { 'x-approval-token': 'phone' })).body.status).toBe('rejected');
  });

  it('leaves the Approve button off alerts it wouldn’t work from', async () => {
    const a = await createApproval(db, email());
    const alerts = new RealNotifyProvider({ db, ntfyUrl: 'https://ntfy.sample.example', ntfyTopic: 'x', fetchImpl: post });
    const actions = [{ decision: 'approve', label: 'Approve', url: 'a' }, { decision: 'reject', label: 'Reject', url: 'b' }];
    await alerts.push({ title: 'Hi', message: 'Hi', actions, approvalId: a.id });
    expect(JSON.parse(out[0].body).actions.map((x) => x.label)).toEqual(['Reject']);
  });

  it('won’t approve from a phone what was reworded after you were asked', async () => {
    await set({}, { links: true });
    const a = await createApproval(db, email());
    await db.query("UPDATE approvals SET payload = jsonb_set(payload, '{body}', '\"Other words\"'), updated_at = now() + interval '1 minute' WHERE id = $1", [a.id]);
    await expect(decide(db, a.id, { decision: 'approve' }, { actor: 'x', place: 'links' })).rejects.toThrow('edited since');
    expect((await decide(db, a.id, { decision: 'approve' }, { actor: 'x', place: 'app' })).status).toBe('approved');
  });
});

describe('a recipe', () => {
  it.each([['text', text, 'Send'], ['call', ring, 'Call now'], ['email', mail, 'Send']])('holds its %s until you approve it, then sends it once', async (_n, step, button) => {
    const run = await start(await make([step]));
    expect(out).toHaveLength(0);
    const [a] = await waiting();
    expect(a.record_id).toBe(run.id);
    expect((await api('GET', `/api/approvals/${a.id}/form`)).body.outcomes[0].button).toBe(button);
    await settle(3);
    expect(await waiting()).toHaveLength(1);
    expect((await api('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' })).status).toBe(200);
    await settle(3);
    expect(step === mail ? (await claimOutbox(db)).emails : out).toHaveLength(1);
    expect(await waiting()).toEqual([]);
  });

  it('sends nothing and says so when you refuse', async () => {
    const run = await start(await make([text]));
    await api('POST', `/api/approvals/${(await waiting())[0].id}/decide`, { decision: 'reject' });
    await settle(3);
    expect(out).toHaveLength(0);
    expect((await getRun(db, run.id)).stepRuns[0]).toMatchObject({ status: 'failed', error: 'You said no to this message, so it was not sent.' });
  });

  it.each([['text', text], ['call', ring]])('asks once when an approval step already showed the exact %s', async (_n, step) => {
    const run = await start(await createRecipe(db, askFirst({ name: 'Ask then send', steps: [step] })));
    const [a] = await waiting();
    expect(a.payload.message).toBeTruthy();
    await api('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' });
    await settle(3);
    expect(out).toHaveLength(1);
    expect(await waiting()).toEqual([]);
    const [sent] = await rows("SELECT * FROM approvals WHERE payload->>'runId' = $1 AND way IS NOT NULL", [run.id]);
    expect(sent).toMatchObject({ released_by: 'person', covered_by: `${a.id}:${run.id}` });
  });

  it('asks again when the words changed after the approval step, or it comes round a second time', async () => {
    const loop = await createRecipe(db, { name: 'Round again', steps: [
      { id: 'ask', type: 'approval.ask', config: { title: 'Fine?', approves: 'text' }, next: { onSuccess: 'text' } },
      { ...text, next: 'pause' }, { id: 'pause', type: 'wait.duration', config: { minutes: 1 }, next: 'text' }] });
    await start(loop);
    await api('POST', `/api/approvals/${(await waiting())[0].id}/decide`, { decision: 'approve' });
    await settle(6);
    expect(out).toHaveLength(1); // the second time round is waiting
    expect(await waiting()).toHaveLength(1);
  });

  it('sends without asking only for what you switched off', async () => {
    await set({ recipe_text: 'send' });
    await start(await make([text, ring]));
    expect(out).toHaveLength(1);
    expect((await waiting()).map((a) => a.way)).toEqual(['recipe_call']);
  });

  it('still asks when an outside program started it', async () => {
    await set({ recipe_email: 'send' });
    const recipe = await make([mail]);
    const res = await api('POST', `/api/recipes/${recipe.id}/runs`, { outside: false }, 'automation');
    expect(res.status).toBe(201);
    await settle(3);
    expect((await waiting()).map((a) => a.way)).toEqual(['recipe_email']);
  });

  it('still asks in a recipe that one started by an outside program goes on to start', async () => {
    await set({ recipe_text: 'send' });
    const next = await createRecipe(db, askFirst({ name: 'Second', attached_record_type: 'contact', steps: [text] }));
    const first = await make([{ id: 'go', type: 'recipe.start', config: { recipeId: next.id } }], { attached_record_type: 'contact' });
    for (const outside of [true, false]) {
      await db.query("UPDATE recipe_runs SET status = 'cancelled'");
      const run = await startRun(db, first.id, { now: clock, outside, recordType: 'contact', recordId: contact.id });
      await settle(3);
      const { rows } = await db.query("SELECT outside FROM recipe_runs WHERE recipe_id = $1 ORDER BY started_at DESC LIMIT 1", [next.id]);
      expect((await getRun(db, run.id)).stepRuns[0].error).toBeNull();
      expect(rows[0].outside).toBe(outside);
    }
  });

  it('only tells the mail address on the server once the email is approved', async () => {
    providers.email = new HermesEmailProvider({ db, webhookUrl: 'https://mail.sample.example', fetchImpl: post });
    process.env.MAIL_WEBHOOK_URL = 'https://mail.sample.example';
    try {
      const run = await start(await make([mail]));
      expect(out).toHaveLength(0);
      await decide(db, (await waiting())[0].id, { decision: 'approve' }, { actor: 'owner', place: 'app', fetchImpl: post });
      await settle(3);
      expect(out).toHaveLength(1);
      expect((await getRun(db, run.id)).status).toBe('completed');
    } finally { delete process.env.MAIL_WEBHOOK_URL; providers.email = new HermesEmailProvider({ db }); }
  });

  it('can send a failed email again only by hand', async () => {
    const a = await createApproval(db, email(), { way: 'direct_email', place: 'app' });
    expect((await api('POST', `/api/email/outbox/${a.id}/send-again`, {}, 'automation')).status).toBe(403);
    expect((await requeue(db, a.id, { actor: 'owner' })).status).toBe('approved');
  });
});

describe('“Send without asking me” on one recipe', () => {
  const on = (id, body = { on: true, acknowledged: true }, auth = token) => api('PUT', `/api/recipes/${id}/send-override`, body, auth);

  it('needs the warning accepted, by the owner, signed in', async () => {
    const recipe = await make([text]);
    expect((await on(recipe.id, { on: true })).status).toBe(400);
    expect((await on(recipe.id, { on: true, acknowledged: 'yes' })).status).toBe(400);
    expect((await on(recipe.id, undefined, 'automation')).status).toBe(403);
    await updateRecipe(db, recipe.id, { send_override: { fingerprint: 'x' } });
    const copy = await createRecipe(db, { ...recipe, id: undefined, send_override: { by: 'me' } });
    expect((await rows('SELECT send_override FROM recipes WHERE id = ANY($1)', [[recipe.id, copy.id]])).map((r) => r.send_override)).toEqual([null, null]);
  });

  it('sends that recipe’s messages, skips the step that only shows them, and leaves other recipes asking', async () => {
    const recipe = await createRecipe(db, askFirst({ name: 'Mine', steps: [text, ring] }));
    expect((await on(recipe.id)).body.on).toBe(true);
    await start(recipe);
    expect(out).toHaveLength(2);
    expect(await waiting()).toEqual([]);
    await start(await make([text]));
    expect(out).toHaveLength(2);
    expect(await waiting()).toHaveLength(1);
  });

  it('still stops for a question', async () => {
    const recipe = await make([{ id: 'q', type: 'approval.ask', config: { title: 'Is the job still on?' }, next: { onSuccess: 'text' } }, text]);
    await on(recipe.id);
    await start(recipe);
    expect(out).toHaveLength(0);
    expect((await waiting())[0].title).toBe('Is the job still on?');
  });

  it('ends as soon as the recipe changes, whoever changed it, but not for a new name', async () => {
    const recipe = await make([text]);
    await on(recipe.id);
    expect((await updateRecipe(db, recipe.id, { name: 'New name' })).send_override).toBeTruthy();
    const changed = await updateRecipe(db, recipe.id, { steps: [{ ...text, config: { ...text.config, body: 'Something else entirely' } }] });
    expect(changed.send_override).toBeNull();
    await start(changed);
    expect(out).toHaveLength(0);
  });

  it('doesn’t count for a run an outside program started, or once you take it back', async () => {
    const recipe = await make([text]);
    await on(recipe.id);
    await start(recipe, { outside: true });
    expect(out).toHaveLength(0);
    await db.query("UPDATE approvals SET status = 'expired' WHERE status = 'pending'");
    const run = await startRun(db, recipe.id, { now: clock });
    await tick(1, run.id);
    await setRecipeOverride(db, recipe.id, { on: false }, { actor: 'owner' });
    await settle(3);
    expect(out).toHaveLength(0);
  });

  it('lets a waiting message go when you accept it there', async () => {
    const recipe = await make([text]);
    await start(recipe);
    expect(out).toHaveLength(0);
    await on(recipe.id);
    await settle(2);
    expect(out).toHaveLength(1);
    expect((await rows("SELECT released_by FROM approvals WHERE way = 'recipe_text' ORDER BY created_at DESC LIMIT 1"))[0].released_by).toBe('override');
  });
});
