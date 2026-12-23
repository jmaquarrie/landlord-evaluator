// Writing back to the agent after a viewing.
//   GET  /api/viewings/:id/reply        who it can come from, the signature, and the email to reply to
//   POST /api/viewings/:id/reply/write  {kind, offer?, repairs?, body?, instruction?}  AI wording. Nothing is saved or sent
// Sending is POST /api/email/compose, which only a signed-in owner can do.
import { REPLY_KINDS, otherAmounts } from '../../../src/lib/agentReply.js';
import { requireOwner } from '../domain/access.js';
import { emailSettings, sendingAddresses } from '../domain/email.js';
import { badRequest } from '../domain/errors.js';
import { askAgent } from '../domain/hermes.js';
import { emailsOfRecord } from '../domain/recordEmails.js';
import { getRecord } from '../domain/records.js';
import { defaultAgentFor } from '../domain/workshop.js';
import { accessOf, actorOf } from './records.js';

const PURPOSE = {
  offer: 'Thank them for the viewing and make the offer given. Say it is subject to survey and contract and ask them to put it to the seller.',
  decline: 'Thank them for the viewing and politely say it is not going any further. Ask to be kept in mind for similar properties.',
  think: 'Thank them for the viewing, say an answer will follow shortly and ask about other interest.',
  second: 'Thank them for the viewing and ask for a second one.',
};

export default async function viewingReplyRoutes(app, { db, fetchImpl = fetch, env = process.env }) {
  const viewingOf = (req) => {
    requireOwner(accessOf(req));
    return getRecord(db, 'viewings', req.params.id, { access: accessOf(req) });
  };

  app.get('/api/viewings/:id/reply', async (req) => {
    const v = await viewingOf(req);
    const settings = await emailSettings(db);
    const emails = [...await emailsOfRecord(db, 'viewings', v.id), ...(v.deal_id ? await emailsOfRecord(db, 'deals', v.deal_id) : [])];
    return { mailboxes: sendingAddresses(settings), signature: settings.signature || '', emails: emails.map(({ id, subject, from_address }) => ({ id, subject, from_address })) };
  });

  app.post('/api/viewings/:id/reply/write', async (req) => {
    const v = await viewingOf(req);
    const { kind, repairs = [], body = '', instruction = '' } = req.body || {};
    const offer = Number(req.body?.offer) || 0;
    if (!REPLY_KINDS.some((k) => k.value === kind)) throw badRequest('Choose what to say first.');
    if (kind === 'offer' && !(offer > 0)) throw badRequest('Enter your offer first.');
    const settings = await emailSettings(db);
    const contact = v.contact_id ? (await db.query('SELECT name FROM contacts WHERE id = $1 AND deleted_at IS NULL', [v.contact_id])).rows[0] : null;
    // The model gets the offer and what was seen. It never gets the max offer, the cost estimates or private notes.
    const money = kind === 'offer' ? [offer] : [];
    const text = String(await askAgent(db, {
      job: 'email_draft', agent: await defaultAgentFor(db, 'email_drafts'),
      system: [
        'You draft a short, friendly email in UK English from a property buyer to an estate agent, after a viewing.',
        PURPOSE[kind],
        kind === 'offer' ? 'State the offer exactly as given. Mention no other amount of money.' : 'Mention no amounts of money.',
        'Invent no facts, dates, promises or reasons. Never hint that a higher price is possible, or how the offer was worked out.',
        settings.replyInstructions,
        settings.signature ? `End with this signature:\n${settings.signature}` : 'End with "Kind regards".',
        'Reply with the email body only: no subject line, no notes, no Markdown.',
      ].filter(Boolean).join('\n\n'),
      user: [
        `Property: ${v.address || v.title}`, contact && `Agent: ${contact.name}`,
        kind === 'offer' && `Offer: £${offer.toLocaleString('en-GB')}`,
        Array.isArray(repairs) && repairs.length && `Work seen to be needed: ${repairs.slice(0, 40).map((r) => String(r).slice(0, 120)).join('; ')}`,
        body && `Current draft, to improve:\n${String(body).slice(0, 6000)}`,
        instruction && `The buyer asks: ${String(instruction).slice(0, 1000)}`,
      ].filter(Boolean).join('\n\n'),
    }, { actor: actorOf(req), fetchImpl, env })).trim();
    if (!text) throw badRequest('AI returned an empty email. Try again or write your own.');
    const wrong = otherAmounts(text, money);
    if (wrong.length) throw badRequest(`AI put in a figure you didn’t give (${wrong.join(', ')}), so its draft wasn’t used. Try again or write your own.`);
    if (kind === 'offer' && !otherAmounts(text).length) throw badRequest('AI left out your offer, so its draft wasn’t used. Try again or write your own.');
    return { body: text };
  });
}
