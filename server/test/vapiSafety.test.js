// Vapi calls that arrive out of order, unlabelled, or only through history sync.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { processCallEvent, syncVapiCalls } from '../src/domain/recipes/calls.js';
import { optOutIn, parseTranscriptMessages } from '../src/domain/recipes/transcript.js';

describe('who opted out', () => {
  const say = (speaker, text) => [{ speaker, text }];
  it('counts only the words of the person on the line', () => {
    expect(optOutIn(say('assistant', 'Say "stop calling" and we will remove you from your list.'))).toBeNull();
    expect(optOutIn(say('caller', 'Please stop calling me'))).toBe('certain');
    expect(optOutIn(say('caller', 'Don\u2019t ring me again'))).toBe('certain');
    expect(optOutIn(say('caller', 'You never call me back about the boiler'))).toBeNull();
  });
  it('trusts looser wording only when the call analysis agrees', () => {
    const words = say('caller', 'Can you delete my number');
    expect(optOutIn(words)).toBeNull();
    expect(optOutIn(words, { doNotCall: true })).toBe('certain');
    expect(optOutIn(say('assistant', 'You can opt out'), { doNotCall: true })).toBe('possible');
  });
  it('reads Vapi plain text transcripts by speaker', () => {
    const turns = parseTranscriptMessages({ transcript: 'AI: Hello, you can say stop calling at any time.\nUser: The tap is leaking.\nIt is bad.' });
    expect(turns.map((t) => [t.speaker, t.text])).toEqual([
      ['assistant', 'Hello, you can say stop calling at any time.'], ['caller', 'The tap is leaking. It is bad.'],
    ]);
    expect(optOutIn(turns)).toBeNull();
    expect(optOutIn(parseTranscriptMessages({ transcript: 'AI: Hello.\nUser: Do not call me again.' }))).toBe('certain');
    expect(optOutIn(parseTranscriptMessages({ transcript: 'Stop calling this number' }))).toBe('possible');
  });
});

describe('history sync', () => {
  let db;
  let queries = 0;
  const counted = () => ({ ...db, query: (...args) => { queries += 1; return db.query(...args); } });
  const vapiCall = (n, extra = {}) => ({
    id: `call-${n}`, type: 'inboundPhoneCall', customer: { number: `+4477009${String(n).padStart(5, '0')}` },
    startedAt: new Date(Date.now() - 3600000).toISOString(), endedAt: new Date(Date.now() - 3500000).toISOString(),
    endedReason: 'customer-ended-call', summary: `Call ${n}`, ...extra,
  });
  const sync = (calls) => syncVapiCalls(counted(), {
    apiKey: 'k', fetchImpl: async (url) => ({ ok: true, json: async () => (String(url).includes('/call') ? calls : []) }),
  });

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO entities (id,name,kind) VALUES ('e','Sample Ltd','ltd_company')");
    await db.query("INSERT INTO contacts (id,name,phone) VALUES ('agent','Sample Agent','07700 900001'),('quiet','Sample Tenant','07700 900002')");
    await db.query("INSERT INTO properties (id,entity_id,name,letting_agent_id) VALUES ('p','e','12 Sample Street','agent')");
  });
  afterAll(() => db.close());

  it('imports 100 new calls in a handful of queries, linked to the right records', async () => {
    const calls = Array.from({ length: 100 }, (_, i) => vapiCall(i + 1));
    calls[1].transcript = 'AI: Hello.\nUser: Please stop calling me.';
    expect(await sync(calls)).toMatchObject({ added: 100, updated: 0 });
    expect(queries).toBeLessThan(15);
    const one = (await db.query("SELECT * FROM call_records WHERE provider_call_id='call-1'")).rows[0];
    expect(one).toMatchObject({ contact_id: 'agent', property_id: 'p', history_only: true, status: 'completed', transcript: [] });
  });

  it('honours an opt-out even when the webhook never arrives', async () => {
    const { rows } = await db.query('SELECT id, do_not_call FROM contacts ORDER BY id');
    expect(rows).toEqual([{ id: 'agent', do_not_call: false }, { id: 'quiet', do_not_call: true }]);
  });

  it('still runs inbound automations once when the report follows the sync', async () => {
    let started = 0;
    const report = () => processCallEvent(db, { provider: 'vapi', providerCallId: 'call-1', direction: 'inbound', verifiedReport: true },
      { onInboundTrigger: async () => { started += 1; } });
    expect((await report()).history_only).toBe(false);
    expect((await report()).duplicate).toBe(true);
    expect(started).toBe(1);
  });
});
