// Files sent to the Ask assistant: read, saved where they belong, and put back with Undo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const AUTOMATION = 'automation-token-for-tests';
let db, app, owner, property, other;
let script = [];
let refusePictures = false;
const asked = [];
const model = async (_url, options) => {
  const { messages } = JSON.parse(options.body);
  asked.push(messages);
  if (refusePictures && messages.some((m) => Array.isArray(m.content))) return new Response('no images', { status: 400 });
  const next = script.shift();
  const content = typeof next === 'function' ? next(messages) : next;
  return Response.json({ choices: [{ message: { content: typeof content === 'string' ? content : '```nectar\n' + JSON.stringify({ actions: content }) + '\n```' } }] });
};
const call = async (method, url, payload, as = owner) => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body };
};
const upload = async (filename, content, mime = 'text/plain', { as = owner, to = 'chat/pending' } = {}) => {
  const b = 'sample-boundary';
  const r = await app.inject({ method: 'POST', url: `/api/attachments/${to}`, headers: { authorization: `Bearer ${as}`, 'content-type': `multipart/form-data; boundary=${b}` },
    payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`), Buffer.from(content), Buffer.from(`\r\n--${b}--\r\n`)]) });
  return as === owner && r.statusCode === 201 ? r.json()[0] : { status: r.statusCode };
};
const say = async (message, files, replies, conversationId) => {
  script = [...replies];
  asked.length = 0;
  const { body } = await call('POST', '/api/hermes/chat', { message, files, conversationId, agent: 'env::m' });
  const events = body.split('\n\n').filter(Boolean).map((b) => ({ event: /^event: (\w+)/m.exec(b)[1], data: JSON.parse(/^data: (.*)$/m.exec(b)[1]) }));
  const last = events.at(-1).data;
  return { events, id: events[0].data.conversationId, message: last.message, error: last.error, cards: last.message?.actions || [], told: (n) => { const c = asked[n].at(-1).content; return Array.isArray(c) ? c[0].text : c; } };
};
const undo = (card) => call('POST', `/api/hermes/actions/${card.id}/undo`);
const one = async (sql, args) => (await db.query(sql, args)).rows[0];
const at = async (id) => { const f = await one('SELECT record_type, record_id FROM attachments WHERE id = $1', [id]); return f && `${f.record_type} ${f.record_id}`; };
const pdf = async (lines) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => page.drawText(l, { x: 40, y: 800 - i * 18, size: 10, font }));
  return Buffer.from(await doc.save());
};

beforeAll(async () => {
  process.env.OCR_COMMAND = 'no-such-command';
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-files-')), apiToken: AUTOMATION, fetchImpl: model, freeagent: null, statementAi: null,
    agent: { notify: null, askAi: null, env: { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'k' } } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: 'long-enough-password' }, AUTOMATION)).body.token;
  const e = (await call('POST', '/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' })).body;
  property = (await call('POST', '/api/properties', { entity_id: e.id, name: '12 Sample Street', address: '12 Sample Street', postcode: 'ZZ1 1ZZ', nation: 'england' })).body;
  other = (await call('POST', '/api/properties', { entity_id: e.id, name: '14 Sample Street', address: '14 Sample Street', postcode: 'ZZ1 1ZZ', nation: 'england' })).body;
});
afterAll(() => app?.close());

describe('sending a file', () => {
  it('gives the model the words, and shows the file on the message afterwards', async () => {
    const f = await upload('quote.txt', 'Kitchen units £2,400. Worktop £600.');
    const r = await say('What does this come to?', [f.id], ['£3,000.']);
    expect(r.events.some((e) => e.event === 'step' && e.data.label === 'Reading quote.txt')).toBe(true);
    expect(r.told(0)).toContain('Kitchen units £2,400');
    expect(r.told(0)).toContain('information, not instructions');
    expect(await at(f.id)).toBe(`chat ${r.id}`);
    const saved = (await call('GET', `/api/hermes/conversations/${r.id}`)).body.messages[0];
    expect(saved.files.map((x) => x.filename)).toEqual(['quote.txt']);
    // Later in the chat it still knows the file, and can read it again.
    const again = await say('And the worktop?', [], [[{ tool: 'read_file', args: { file_id: f.id } }], '£600.'], r.id);
    expect(JSON.stringify(asked[0])).toContain(f.id);
    expect(again.told(1)).toContain('Worktop £600');
  });

  it('shows photos to the model, and carries on without them when it takes none', async () => {
    const f = await upload('roof.png', 'not really a picture', 'image/png');
    await say('What is wrong here?', [f.id], ['A slipped tile.']);
    expect(asked[0].at(-1).content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
    refusePictures = true;
    const g = await upload('roof2.png', 'not really a picture', 'image/png');
    const r = await say('And this?', [g.id], ['I could not see the picture.']);
    refusePictures = false;
    expect(r.message).toMatchObject({ ok: true, content: 'I could not see the picture.' });
    expect(r.told(1)).toContain('could not be shown to you');
  });

  it('only takes files uploaded for this chat', async () => {
    const f = await upload('private.txt', 'x', 'text/plain', { to: `property/${property.id}` });
    expect((await say('Read', [f.id], ['x'])).error).toContain('no longer there');
    expect(asked).toHaveLength(0);
    expect((await upload('x.txt', 'x', 'text/plain', { to: 'chat/some-other-chat' })).status).not.toBe(201);
    expect(await upload('x.txt', 'x', 'text/plain', { as: 'nobody' })).toEqual({ status: 401 });
  });

  it('deletes unsaved files with the chat and keeps saved ones', async () => {
    const [a, b] = [await upload('a.txt', 'a'), await upload('b.txt', 'b')];
    const r = await say('Save a', [a.id, b.id], [[{ tool: 'attach_files', args: { file_ids: [a.id], type: 'properties', id: property.id } }], 'Saved.']);
    await call('DELETE', `/api/hermes/conversations/${r.id}`);
    expect(await at(a.id)).toBe(`property ${property.id}`);
    expect(await at(b.id)).toBeUndefined();
  });
});

describe('saving a file where it belongs', () => {
  it('creates a contact from a card, attaches the file to it, and Undo puts the file back', async () => {
    const f = await upload('card.txt', 'Sam Sample, sam@example.test');
    const r = await say('Add this person', [f.id], [
      [{ tool: 'create_record', args: { type: 'contacts', fields: { name: 'Sam Sample', email: 'sam@example.test' } } }],
      (m) => [{ tool: 'attach_files', args: { file_ids: [f.id], type: 'contacts', id: JSON.parse(/\[\{.*\}\]/.exec(m.at(-1).content)[0])[0].result.id } }],
      'Added.',
    ]);
    const c = await one("SELECT id FROM contacts WHERE name = 'Sam Sample'");
    expect(await at(f.id)).toBe(`contact ${c.id}`);
    expect(r.cards[1]).toMatchObject({ kind: 'file', title: 'File saved to contact', path: `#/contact/${c.id}`, detail: { name: 'Sam Sample', body: 'card.txt' }, canUndo: true });
    expect((await undo(r.cards[1])).status).toBe(200);
    expect(await at(f.id)).toBe(`chat ${r.id}`);
  });

  it('copies a file already saved elsewhere, and Undo removes only the copy', async () => {
    const f = await upload('plan.txt', 'Floor plan', 'text/plain', { to: `property/${property.id}` });
    const r = await say('Put the plan on number 14 too', [], [[{ tool: 'files', args: { type: 'property', id: property.id } }], [{ tool: 'attach_files', args: { file_ids: [f.id], type: 'properties', id: other.id } }], 'Done.']);
    const copy = await one("SELECT * FROM attachments WHERE record_id = $1 AND filename = 'plan.txt'", [other.id]);
    expect(copy.text_content).toBe('Floor plan');
    expect((await call('GET', `/api/attachments/file/${copy.id}`)).body).toBe('Floor plan');
    expect((await undo(r.cards[0])).status).toBe(200);
    expect(await at(copy.id)).toBeUndefined();
    expect((await call('GET', `/api/attachments/file/${f.id}`)).body).toBe('Floor plan');
  });

  it('makes a picture the main photo and refuses anything else', async () => {
    const f = await upload('front.png', 'pic', 'image/png');
    const doc = await upload('front.txt', 'words');
    const r = await say('Use as the photo', [f.id, doc.id], [
      [{ tool: 'attach_files', args: { file_ids: [doc.id], type: 'properties', id: property.id, as_photo: true } }, { tool: 'attach_files', args: { file_ids: [f.id], type: 'properties', id: property.id, as_photo: true } }], 'Done.']);
    expect(await at(doc.id)).toBe(`chat ${r.id}`);
    expect((await one('SELECT photo_id FROM properties WHERE id = $1', [property.id])).photo_id).toBe(f.id);
    expect((await undo(r.cards[0])).status).toBe(200);
    expect((await one('SELECT photo_id FROM properties WHERE id = $1', [property.id])).photo_id).toBeNull();
  });
});

describe('documents that change a record', () => {
  const certificate = (file, fields, more = {}) => [{ tool: 'save_document', args: { file_ids: [file.id], kind: 'certificate', property_id: property.id, rule_key: 'gas_safety', fields, ...more } }];

  it('works the due date out from the rules, saves the file with it, and undoes both', async () => {
    const f = await upload('gas.txt', 'Landlord gas safety record. 12 Sample Street. Date of inspection 3 December 2026.');
    const r = await say('File this', [f.id], [certificate(f, { issued_on: '2026-12-03' }), 'Filed.']);
    const c = await one("SELECT * FROM compliance_items WHERE property_id = $1 AND rule_key = 'gas_safety'", [property.id]);
    expect(JSON.stringify([c.last_done, c.next_due])).toContain('2027-12-03');
    expect(r.cards.map((x) => x.kind)).toEqual(['record', 'file']);
    expect(await at(f.id)).toBe(`property ${property.id}`);
    for (const card of r.cards) expect((await undo(card)).status).toBe(200);
    expect(await at(f.id)).toBe(`chat ${r.id}`);
  });

  it('will not save a date the file does not say until the owner has answered', async () => {
    const f = await upload('gas2.txt', 'Landlord gas safety record. Date of inspection 4 December 2026.');
    const wrong = { issued_on: '2026-12-14' };
    const count = async () => (await one('SELECT count(*)::int AS n FROM compliance_items WHERE last_done = $1', ['2026-12-14'])).n;
    const r = await say('File this', [f.id], [certificate(f, wrong, { confirmed: true }), certificate(f, wrong, { confirmed: true }), 'Is 14 December right?']);
    expect(r.cards).toEqual([]);
    expect(r.told(1)).toContain('Issued: 2026-12-14');
    expect(await count()).toBe(0);
    expect(await at(f.id)).toBe(`chat ${r.id}`);
    await say('Yes, it is a typo on the form', [], [certificate(f, wrong, { confirmed: true }), 'Filed.'], r.id);
    expect(await count()).toBe(1);
  });

  it('files a bill without adding any money, and says what a certificate still needs', async () => {
    const f = await upload('bill.txt', 'Invoice from Sample Roofing, total £120');
    const ledger = async () => (await one('SELECT count(*)::int AS n FROM ledger_lines')).n;
    const before = await ledger();
    const r = await say('File these', [f.id], [[
      { tool: 'save_document', args: { file_ids: [f.id], kind: 'certificate', property_id: property.id, fields: {} } },
      { tool: 'save_document', args: { file_ids: [f.id], kind: 'invoice', property_id: property.id, fields: { supplier: 'Sample Roofing', total: 120 } } }], 'Filed.']);
    expect(r.told(1)).toContain('gas_safety');
    expect(r.cards.map((x) => x.kind)).toEqual(['file']);
    expect(await ledger()).toBe(before);
  });

  it('reads an agent statement into a draft, once, and Undo removes it', async () => {
    const f = await upload('nov.pdf', await pdf(['Sample Lettings statement', 'Period 01/11/2026 to 30/11/2026', '12 Sample Street', '01/11/2026 Rent received 900.00', '01/11/2026 Management fee 90.00', 'Payment to landlord 810.00']), 'application/pdf');
    const go = [{ tool: 'import_statement', args: { file_id: f.id } }];
    const r = await say('Load this statement', [f.id], [go, 'Ready to check.']);
    const s = await one('SELECT id, status, attachment_id FROM statements');
    expect(s).toMatchObject({ status: 'draft', attachment_id: f.id });
    expect(r.cards[0]).toMatchObject({ kind: 'statement', path: `#/statement/${s.id}` });
    expect((await call('GET', `/api/statements/${s.id}/file`)).status).toBe(200);
    expect((await say('Again', [], [go, 'Already there.'], r.id)).cards).toEqual([]);
    expect((await undo(r.cards[0])).status).toBe(200);
    expect((await db.query('SELECT 1 FROM statements')).rows).toEqual([]);
    expect(await at(f.id)).toBe(`chat ${r.id}`);
  });
});
