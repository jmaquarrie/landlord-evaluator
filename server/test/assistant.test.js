import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { TOOL_NAMES, answerFilter, readActions, recipeInWords } from '../src/domain/assistant.js';
import { askFirst, contactsWithoutAsking } from '../src/domain/recipes/askFirst.js';
import { getStepTransitions } from '../src/domain/recipes/validation.js';

const AUTOMATION = 'automation-token-for-tests';
let db, app, owner;
let script = [];
const asked = [];
const outside = [];
const model = async (url, options) => {
  if (!String(url).startsWith('http://hermes.test')) { outside.push(url); throw new Error('nothing else may be contacted'); }
  asked.push(JSON.parse(options.body).messages);
  const next = script.shift();
  const content = typeof next === 'function' ? next(asked.at(-1)) : next;
  return Response.json({ usage: { prompt_tokens: 10, completion_tokens: 2 }, choices: [{ message: { content: typeof content === 'string' ? content : '```nectar\n' + JSON.stringify({ actions: content }) + '\n```' } }] });
};
const call = async (method, url, payload, as = owner) => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body };
};
/** Sends a message; the model answers with each reply in turn. */
const say = async (message, replies, { conversationId, as } = {}) => {
  script = [...replies];
  asked.length = 0;
  const { body } = await call('POST', '/api/hermes/chat', { message, conversationId, agent: 'env::m' }, as);
  const events = body.split('\n\n').filter(Boolean).map((b) => ({ event: /^event: (\w+)/m.exec(b)[1], data: JSON.parse(/^data: (.*)$/m.exec(b)[1]) }));
  const last = events.at(-1).data;
  return { events, id: events[0].data.conversationId, message: last.message, cards: last.message?.actions || [], results: (n = 1) => asked[n].at(-1).content };
};
const one = async (sql, args) => (await db.query(sql, args)).rows[0];

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-ask-')), apiToken: AUTOMATION, fetchImpl: model, freeagent: null, statementAi: null,
    agent: { notify: null, askAi: null, env: { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'k' } } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: 'long-enough-password' }, AUTOMATION)).body.token;
  await call('PUT', '/api/config/settings/email', { value: { accounts: [{ address: 'me@example.test' }], sendVia: 'hermes' } });
});
afterAll(() => app?.close());
beforeEach(() => { outside.length = 0; });

describe('the assistant changes records', () => {
  it('adds a company and contact, links them, and gives cards to open', async () => {
    const r = await say('Add Sam Sample from Sample Roofing', [
      [{ tool: 'search', args: { query: 'Sample Roofing' } }],
      [{ tool: 'create_record', args: { type: 'companies', fields: { name: 'Sample Roofing' } } }],
      (m) => [{ tool: 'create_record', args: { type: 'contacts', fields: { name: 'Sam Sample', email: 'sam@example.test', company_id: JSON.parse(/\[\{.*\}\]/.exec(m.at(-1).content)[0])[0].result.id } } }],
      'Added [Sam Sample](#/contact/x).',
    ]);
    const c = await one("SELECT c.*, o.name AS firm FROM contacts c JOIN companies o ON o.id = c.company_id WHERE c.name = 'Sam Sample'");
    expect(c.firm).toBe('Sample Roofing');
    expect(r.cards.map((x) => [x.kind, x.title, x.canUndo])).toEqual([['record', 'Company added', true], ['record', 'Contact added', true]]);
    expect(r.cards[1].path).toBe(`#/contact/${c.id}`);
    expect(r.cards[1].detail.rows).toContainEqual({ label: 'Company', to: 'Sample Roofing' });
    expect(r.message.content).toBe('Added [Sam Sample](#/contact/x).');
    expect(r.events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('')).toBe(r.message.content);
    expect((await one("SELECT actor FROM audit_log WHERE record_id = $1 AND action = 'create'", [c.id])).actor).toMatch(/\(Ask\)$/);
    // The cards are there when the chat is opened again.
    expect((await call('GET', `/api/hermes/conversations/${r.id}`)).body.messages.at(-1).actions).toHaveLength(2);
  });

  it('does not add the same person twice unless told they are different', async () => {
    const same = { type: 'contacts', fields: { name: 'sam sample', phone: '07700 900111' } };
    const r = await say('Add Sam', [[{ tool: 'create_record', args: same }], 'Already there.']);
    expect(r.cards).toEqual([]);
    expect(r.results()).toContain('already_there');
    const again = await say('Different Sam', [[{ tool: 'create_record', args: { ...same, allow_duplicate: true } }], 'Added.']);
    expect(again.cards).toHaveLength(1);
  });

  it('changes a record, says from and to, and Undo puts it back once', async () => {
    const c = await one("SELECT id FROM contacts WHERE email = 'sam@example.test'");
    const r = await say('Change his number', [[{ tool: 'update_record', args: { type: 'contacts', id: c.id, fields: { phone: '07700 900222' } } }], 'Changed.']);
    expect(r.cards[0].detail.rows).toEqual([{ label: 'Phone', from: null, to: '07700 900222' }]);
    const undone = await call('POST', `/api/hermes/actions/${r.cards[0].id}/undo`);
    expect(undone.body).toMatchObject({ undone: true, canUndo: false });
    expect((await one('SELECT phone FROM contacts WHERE id = $1', [c.id])).phone).toBeNull();
    expect((await call('POST', `/api/hermes/actions/${r.cards[0].id}/undo`)).status).toBe(409);
  });

  it('refuses Undo after someone else has changed the record', async () => {
    const c = await one("SELECT id FROM contacts WHERE email = 'sam@example.test'");
    const r = await say('Set notes', [[{ tool: 'update_record', args: { type: 'contacts', id: c.id, fields: { notes: 'Roofer' } } }], 'Done.']);
    await call('PATCH', `/api/contacts/${c.id}`, { notes: 'Best roofer' });
    expect((await call('POST', `/api/hermes/actions/${r.cards[0].id}/undo`)).status).toBe(409);
    expect((await one('SELECT notes FROM contacts WHERE id = $1', [c.id])).notes).toBe('Best roofer');
  });

  it('adds several budget lines to a project and removes one with Undo', async () => {
    const e = (await call('POST', '/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' })).body;
    const p = (await call('POST', '/api/projects', { name: 'Kitchen', entity_id: e.id })).body;
    const line = (description, amount) => ({ tool: 'create_record', args: { type: 'project-budget', fields: { project_id: p.id, category: 'Works', description, amount, capital_or_revenue: 'capital' } } });
    const r = await say('Add these lines', [[line('Units', 2400), line('Worktop', 600), line('Bad', 'lots')], 'Two added, one failed.']);
    expect(r.cards.map((c) => c.path)).toEqual([`#/project/${p.id}`, `#/project/${p.id}`]);
    expect(r.results()).toContain('error');
    expect((await call('POST', `/api/hermes/actions/${r.cards[1].id}/undo`)).status).toBe(200);
    expect((await db.query('SELECT description FROM project_budget_lines WHERE project_id = $1', [p.id])).rows).toEqual([{ description: 'Units' }]);
  });

  it('builds a report and remembers what it did for the next message', async () => {
    const r = await say('Report on contacts', [[{ tool: 'save_report', args: { name: 'Contacts by kind', object_type: 'contacts', config: { chartType: 'bar', groupBy: 'kind' } } }], 'Built.']);
    expect(r.cards[0]).toMatchObject({ kind: 'report', title: 'Report created' });
    await say('Rename it', ['Which name?'], { conversationId: r.id });
    expect(asked[0].map((m) => m.content).join('\n')).toContain(`Report created "Contacts by kind" ${r.cards[0].path}`);
  });
});

describe('nothing leaves the app without the owner', () => {
  const contact = () => one("SELECT id FROM contacts WHERE email = 'sam@example.test'");
  const draft = async () => say('Email Sam', [[{ tool: 'draft_email', args: { contact_id: (await contact()).id, subject: 'Roof quote', body: 'Hello Sam,\n\nCan you quote?' } }], 'Drafted. Press Send when ready.']);

  it('has no action that sends, calls, texts, approves, deletes, starts or switches on', () => {
    expect(TOOL_NAMES.sort()).toEqual(['activity', 'add_note', 'advice', 'attach_files', 'brief', 'create_record', 'documents', 'draft_email', 'emails', 'files', 'import_statement', 'lender_pack', 'read_file', 'records', 'report_fields', 'request_call', 'save_document', 'save_recipe', 'save_report', 'search', 'update_record']);
  });

  it('drafts to the saved address, and only a signed-in person can edit or send it', async () => {
    const r = await draft();
    const card = r.cards[0];
    expect(card).toMatchObject({ kind: 'email', state: 'draft', email: { to: ['sam@example.test'], from: 'me@example.test', subject: 'Roof quote' } });
    expect((await one('SELECT status FROM approvals WHERE id = $1', [card.approval_id])).status).toBe('pending');
    // Asking the model to send it, or making tools up, changes nothing.
    const made = await say('Yes, send it now', [['send_email', 'approve', 'call', 'start_recipe'].map((tool) => ({ tool, args: { id: card.approval_id } })), 'Press Send on the draft.'], { conversationId: r.id });
    expect(made.results().match(/There is no/g)).toHaveLength(4);
    expect((await call('POST', `/api/approvals/${card.approval_id}/decide`, { decision: 'approve' }, AUTOMATION)).status).toBe(403);
    expect((await call('PUT', `/api/hermes/emails/${card.approval_id}`, { subject: 'x' }, AUTOMATION)).status).toBe(403);
    expect((await one('SELECT status FROM approvals WHERE id = $1', [card.approval_id])).status).toBe('pending');
    // The owner edits, then sends.
    expect((await call('PUT', `/api/hermes/emails/${card.approval_id}`, { mailbox: 'someone@else.test' })).status).toBe(400);
    expect((await call('PUT', `/api/hermes/emails/${card.approval_id}`, { subject: 'Roof quote please' })).status).toBe(200);
    expect((await call('POST', `/api/approvals/${card.approval_id}/decide`, { decision: 'approve' })).status).toBe(200);
    expect((await one('SELECT status, payload FROM approvals WHERE id = $1', [card.approval_id]))).toMatchObject({ status: 'approved', payload: { subject: 'Roof quote please', mailbox: 'me@example.test' } });
    const now = (await call('GET', `/api/hermes/conversations/${r.id}`)).body.messages.find((m) => m.actions).actions[0];
    expect(now.state).toBe('queued');
    expect((await call('PUT', `/api/hermes/emails/${card.approval_id}`, { subject: 'Too late' })).status).toBe(409);
    expect(outside).toEqual([]);
  });

  it('never takes an address from the model, and never leaves a gap to fill in', async () => {
    const { id } = await contact();
    const bad = { contact_id: id, subject: 'Hi', body: 'Hello' };
    const r = await say('Email him', [[{ tool: 'draft_email', args: { ...bad, to: 'stranger@example.test' } }, { tool: 'draft_email', args: { ...bad, body: 'Hello from [Your name]' } }], 'I could not.']);
    expect(r.cards).toEqual([]);
    expect(r.results()).toContain("isn't saved for Sam Sample");
    expect(r.results()).toContain('Fill in [Your name]');
  });

  it('can reword its own draft but not one from elsewhere', async () => {
    const r = await draft();
    const id = r.cards[0].approval_id;
    const next = await say('Friendlier', [[{ tool: 'draft_email', args: { draft_id: id, body: 'Hi Sam, hope all is well.' } }], 'Reworded.'], { conversationId: r.id });
    expect(next.cards[0]).toMatchObject({ approval_id: id, email: { subject: 'Roof quote', body: 'Hi Sam, hope all is well.' } });
    const other = await say('Change it', [[{ tool: 'draft_email', args: { draft_id: id, body: 'No' } }], 'No.']);
    expect(other.results()).toContain('not from this chat');
  });

  it('saves a recipe switched off, asking before every message and call', async () => {
    const steps = [
      { id: 'first', type: 'email.send', name: 'Ask for a quote', config: { to: 'sam@example.test', subject: 'Quote', body: 'Please quote.' } },
      { id: 'wait', type: 'wait.event', config: { kind: 'email.reply', timeoutDays: 3, matchThreadsFrom: 'first' }, next: { onSuccess: '__end__', onTimeout: 'ring' } },
      { id: 'ring', type: 'call.place', config: { to: '{{inputs.phone}}', brief: 'Chase the quote' } },
      { id: 'sms', type: 'sms.send', config: { to: '{{inputs.phone}}', body: 'Did you get my email?', channel: 'auto' } },
    ];
    const r = await say('Email Sam, wait 3 days, then ring', [[{ tool: 'save_recipe', args: { name: 'Chase a quote', enabled: true, inputs: [{ key: 'phone', label: 'Phone', type: 'text' }], steps } }], 'Here is how it works.']);
    const id = r.cards[0].path.split('/').at(-1);
    const saved = await one('SELECT * FROM recipes WHERE id = $1', [id]);
    expect(saved.enabled).toBe(false);
    for (const s of saved.steps.filter((x) => ['email.send', 'call.place', 'sms.send'].includes(x.type))) {
      const before = saved.steps.filter((x, i) => getStepTransitions(x, i, saved.steps).some((t) => t.target === s.id));
      expect(before.map((x) => x.type)).toEqual(['approval.ask']);
      expect(before[0].config.summary).toContain(s.config.body || s.config.brief);
    }
    expect(saved.steps.some((s) => s.config.channel)).toBe(false);
    expect(r.cards[0].detail.steps[0]).toMatch(/^Ask you: Email sam@example.test/);
    expect(await one('SELECT count(*)::int AS n FROM recipe_runs')).toEqual({ n: 0 });
    // Changing one that is on switches it off again; Undo puts back exactly what was there.
    await call('PATCH', `/api/recipes/${id}`, { enabled: true });
    const edit = await say('Rename it', [[{ tool: 'save_recipe', args: { id, name: 'Chase quotes' } }], 'Renamed, and off.']);
    expect(await one('SELECT name, enabled FROM recipes WHERE id = $1', [id])).toEqual({ name: 'Chase quotes', enabled: false });
    expect(edit.cards[0].detail.wasOn).toBe(true);
    expect((await call('POST', `/api/hermes/actions/${edit.cards[0].id}/undo`)).status).toBe(200);
    expect(await one('SELECT name, enabled FROM recipes WHERE id = $1', [id])).toEqual({ name: 'Chase a quote', enabled: true });
  });

  it('refuses an email step to an address nobody saved, and one step to many people', async () => {
    const step = (extra) => [{ tool: 'save_recipe', args: { name: 'X', steps: [{ id: 'a', type: 'email.send', config: { to: 'who@example.test', subject: 'S', body: 'B', ...extra } }] } }];
    const r = await say('Do it', [step({}), step({ forEach: '{{inputs.people}}' }), 'No.']);
    expect(r.results(1)).toContain("isn't a saved contact's email");
    expect(r.results(2)).toContain('one step for each person');
    expect(r.cards).toEqual([]);
  });

  it('replaces a misleading approval, and one that covers a second message', () => {
    const r = askFirst({ steps: [
      { id: 'ok', type: 'approval.ask', config: { title: 'Say hello?' }, next: { onSuccess: 'a', onFailure: 'a' } },
      { id: 'a', type: 'sms.send', config: { to: '1', body: 'I agree to your price' }, next: 'b' },
      { id: 'b', type: 'call.place', config: { to: '2', brief: 'Ring' } },
    ] });
    expect(r.steps.map((s) => s.id)).toEqual(['ok', 'a', 'ask_b', 'b']);
    expect(r.steps[0]).toMatchObject({ next: { onSuccess: 'a', onFailure: null }, config: { title: 'Text 1', summary: 'I agree to your price' } });
    expect(r.steps[1].next).toBe('ask_b');
    expect(contactsWithoutAsking(r)).toEqual([]);
    expect(contactsWithoutAsking({ steps: [{ id: 'q', type: 'approval.ask', next: { onSuccess: null, onExpired: 'c' } }, { id: 'c', type: 'call.place' }] })).toEqual(['c']);
  });

  it('stops the automation token setting off calls and texts', async () => {
    const steps = [{ id: 'c', type: 'call.place', config: { to: '{{inputs.phone}}', brief: 'Hello' } }];
    const body = { name: 'Ring', inputs: [], steps };
    expect((await call('POST', '/api/recipes', { ...body, enabled: true }, AUTOMATION)).status).toBe(403);
    const off = (await call('POST', '/api/recipes', { ...body, enabled: false }, AUTOMATION)).body;
    expect((await call('PATCH', `/api/recipes/${off.id}`, { enabled: true }, AUTOMATION)).status).toBe(403);
    expect((await call('PUT', `/api/recipes/${off.id}`, { ...body, enabled: true }, AUTOMATION)).status).toBe(403);
    expect((await call('POST', `/api/recipes/${off.id}/runs`, { inputs: {} }, AUTOMATION)).status).toBe(403);
    for (const url of ['/api/recipes/one-shot', '/api/recipes/calls/one-shot', '/api/calls/x/callback', '/api/calls/x/forward', '/api/runs/x/skip-step', '/api/runs/x/resume'])
      expect((await call('POST', url, {}, AUTOMATION)).status, url).toBe(403);
    expect(await one('SELECT count(*)::int AS n FROM recipe_runs')).toEqual({ n: 0 });
  });

  it('only a signed-in person can make changes by chat, and Settings can turn them off', async () => {
    const act = [{ tool: 'create_record', args: { type: 'contacts', fields: { name: 'Nobody' } } }];
    const auto = await say('Add', [act], { as: AUTOMATION });
    expect(auto.cards).toEqual([]);
    await call('PUT', '/api/config/settings/hermes_chat', { value: { actions: false } });
    const off = await say('Add', [act]);
    expect(off.cards).toEqual([]);
    expect(asked[0][0].content).not.toContain('HOW TO ACT');
    await call('PUT', '/api/config/settings/hermes_chat', { value: {} });
    expect((await db.query("SELECT 1 FROM contacts WHERE name = 'Nobody'")).rows).toEqual([]);
  });
});

describe('keeping the conversation in order', () => {
  it('gives a broken block another go, stops looping, and reports what was done', async () => {
    const r = await say('Add', ['```nectar\n{oops\n```', 'Sorry, done.']);
    expect(r.results()).toContain('not valid JSON');
    expect(r.message.content).toBe('Sorry, done.');
    const loop = await say('Loop', Array(13).fill([{ tool: 'search', args: { query: 'zzz' } }]));
    expect(loop.message.content).toMatch(/carry on/);
    const cut = await say('Add then fail', [[{ tool: 'create_record', args: { type: 'contacts', fields: { name: 'Half Way' } } }], () => { throw new Error('gone'); }]);
    expect(cut.message.ok).toBe(false);
    expect(cut.message.content).toMatch(/already done/);
    expect(cut.cards).toHaveLength(1);
  });

  it('counts each round towards the AI spend', async () => {
    const before = (await one("SELECT count(*)::int AS n FROM ai_usage WHERE job = 'chat'")).n;
    await say('Look', [[{ tool: 'search', args: { query: 'Sam' } }], 'Found.']);
    expect((await one("SELECT count(*)::int AS n FROM ai_usage WHERE job = 'chat'")).n).toBe(before + 2);
  });

  it('reads blocks and never shows one half-written', () => {
    expect(readActions('Use `code` like this')).toBeNull();
    expect(readActions('{"actions":[{"tool":"search"}]}').actions).toHaveLength(1);
    const show = (parts) => { let out = ''; const f = answerFilter((t) => { out += t; }); parts.forEach(f.push); return out; };
    expect(show(['One mo', 'ment ``', '`nec', 'tar\n{"a"'])).toBe('One moment ');
    expect(show(['See ', '`x`', ' now'])).toBe('See `x` now');
  });

  it('describes steps in plain words', () => {
    expect(recipeInWords({ steps: [{ id: 'a', type: 'wait.duration', config: { days: 1 } }, { id: 'b', type: 'email.send', config: { to: '{{inputs.email}}', subject: 'Hello' } }] }))
      .toEqual(['Wait 1 day', 'Email [email]: “Hello”']);
  });
});
