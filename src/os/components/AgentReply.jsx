// Reply to the agent from a viewing: pick what to say, set the offer, edit the words, then send.
// It is saved on the viewing as you go, and nothing leaves until you press Send.
import { useRef, useState } from 'react';
import { Button, Chip, Heading, Notice, NumberInput, Select, TextArea, TextButton, TextInput, Toggle } from '../../components/ui.jsx';
import { REPLY_KINDS, otherAmounts, replyTemplate, startingOffer } from '../../lib/agentReply.js';
import { offerAfterRepairs } from '../../lib/analyse.js';
import { gbp } from '../../lib/format.js';
import { repairEstimate, viewingBudget } from '../../lib/viewing.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { AsksFirstHint, isWaiting, useAsksFirst } from './AsksFirst.jsx';

const addresses = (text) => String(text || '').toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]+/g) || [];

/** @param {{ viewing: object, contact?: object, deal?: object, answers: object, list: object[], onSave: (reply: object) => Promise<void> }} props */
export default function AgentReply({ viewing, contact, deal, answers, list, onSave }) {
  const { assumptions, buyBox, settings } = useStore();
  const mail = useLoad(() => api.get(`/api/viewings/${viewing.id}/reply`), `viewing-reply-${viewing.id}`);
  const [form, setForm] = useState({ listWork: true, ...viewing.custom?.agentReply });
  const [ask, setAsk] = useState('');
  const asks = useAsksFirst('direct_email');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);

  const est = repairEstimate(answers, list, settings.viewingCosts, { floorArea: deal?.floorArea, regionFactor: settings.regionFactor });
  const budget = viewingBudget(deal, est, answers);
  const max = deal && !budget.problems.length ? offerAfterRepairs(deal, assumptions, buyBox, est.lines.length ? budget.total : deal.refurbCost).after : null;
  const place = deal?.address || viewing.address || viewing.title;
  const repairs = est.lines.map((l) => l.label);
  const tos = addresses(contact?.email);
  const to = tos.includes(form.to) ? form.to : tos[0] || '';
  const boxes = mail.data?.mailboxes || [];
  const mailbox = boxes.includes(form.mailbox) ? form.mailbox : boxes[0] || '';
  // Answer in the conversation the viewing came from when it is with this person.
  const thread = (mail.data?.emails || []).find((e) => e.from_address?.toLowerCase() === to);

  const edit = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = (next = form) => onSave(next);
  // AI and sending take a moment, so what comes back is added to whatever has been typed since.
  const latest = useRef(form);
  latest.current = form;
  /** Our wording for this choice. Words you have changed are kept unless you pick a different reply. */
  const start = (patch, keep = true) => {
    const next = { ...form, ...patch };
    const t = replyTemplate({ kind: next.kind, name: contact && contact.name !== contact.company ? contact.name.split(' ')[0] : '', address: place, offer: next.offer, repairs: next.listWork ? repairs : [], signature: mail.data?.signature });
    const done = { ...next, subject: thread ? `Re: ${String(thread.subject || t.subject).replace(/^((re|fw|fwd):\s*)+/i, '')}` : t.subject, body: t.body, start: t.body, sentAt: null, sentWaiting: false };
    setForm(done);
    if (keep) save(done);
  };
  const choose = (kind) => start({ kind, offer: kind === 'offer' ? form.offer ?? startingOffer(max, deal?.askingPrice) : form.offer });
  const untouched = form.body === form.start;
  const setting = (patch) => (untouched ? start(patch, false) : edit(patch));

  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(''); }
  };
  const write = () => run('ai', async () => {
    const r = await api.post(`/api/viewings/${viewing.id}/reply/write`, { kind: form.kind, offer: form.offer, repairs: form.listWork ? repairs : [], body: form.body, instruction: ask });
    const next = { ...latest.current, body: r.body };
    setForm(next);
    setAsk('');
    await save(next);
  });
  const send = () => run('send', async () => {
    const res = await api.post('/api/email/compose', { mailbox, to, contactId: contact.id, subject: form.subject, body: form.body, emailId: thread?.id });
    const next = { ...latest.current, sentAt: new Date().toISOString(), sentTo: to, sentWaiting: isWaiting(res) };
    window.dispatchEvent(new Event('nectar:approvals'));
    setForm(next);
    await save(next);
  });

  const offerNotIn = form.kind === 'offer' && (!(form.offer > 0) || otherAmounts(form.body || '', [form.offer]).length > 0 || !otherAmounts(form.body || '').length);
  return (
    <section aria-label="Reply to the agent" className="space-y-3">
      <Heading>Reply to the agent</Heading>
      <ErrorNotice error={error || mail.error} />
      {form.sentAt ? (
        <Notice tone="success">
          {form.sentWaiting ? 'Sent to Today for your approval' : 'Sent'} {new Date(form.sentAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, to {form.sentTo}.{' '}
          <TextButton onClick={() => { const next = { listWork: true }; setForm(next); save(next); }}>Write another</TextButton>
        </Notice>
      ) : (
        <>
          <div role="group" aria-label="What to say" className="flex flex-wrap gap-1.5">
            {REPLY_KINDS.map((k) => <Chip key={k.value} active={form.kind === k.value} disabled={!!busy || mail.loading} onClick={() => choose(k.value)}>{k.label}</Chip>)}
          </div>
          {form.kind && (
            <div className="space-y-3" onBlur={() => save()}>
              {form.kind === 'offer' && (
                <div className="max-w-xs">
                  <NumberInput kind="money" min={0} label="Your offer" value={form.offer} onChange={(offer) => setting({ offer })} />
                  <p className="mt-1 text-xs text-muted">
                    {max > 0 ? `Your max after renovation is ${gbp(max)}. Start lower if you want room to negotiate. The email never mentions your max or your costs.`
                      : budget.problems.length ? 'Resolve the repair budget above before estimating an offer.' : max != null ? 'No price works for this deal after renovation.' : 'Add the value after works and the rent on a linked deal to see your max.'}
                  </p>
                </div>
              )}
              {['offer', 'second'].includes(form.kind) && repairs.length > 0 && <Toggle label="List the work you saw" checked={form.listWork} onChange={(listWork) => setting({ listWork })} />}
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="From" value={mailbox} onChange={(v) => edit({ mailbox: v })} options={boxes.map((value) => ({ value, label: value }))} />
                <Select label="To" value={to} onChange={(v) => edit({ to: v })} options={tos.map((value) => ({ value, label: value }))} />
              </div>
              {!mail.loading && !boxes.length && <p className="text-xs text-amber-800"><a className="underline" href="#/settings/email">Add your email account in Settings</a> to send.</p>}
              {!tos.length && <p className="text-xs text-amber-800">{contact ? <><a className="underline" href={`#/contact/${contact.id}`}>Add an email address for {contact.name}</a> to send.</> : 'Choose the agent under Contact, at the top, to send.'} Your draft is kept.</p>}
              <div className="space-y-3">
                <TextInput label="Subject" value={form.subject || ''} onChange={(subject) => edit({ subject })} />
                <TextArea label="Message" rows={11} value={form.body || ''} onChange={(body) => edit({ body })} />
              </div>
              {offerNotIn && <p className="text-xs text-amber-800">{form.offer > 0 ? `Check the figures: the message should offer ${gbp(form.offer)} and no other amount.` : 'Enter your offer.'}</p>}
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 basis-56" onBlur={(e) => e.stopPropagation()}><TextInput label="Ask AI to change it" value={ask} onChange={setAsk} placeholder="Warmer, shorter, mention I can move quickly" /></div>
                <Button disabled={!!busy} onClick={write}>{busy === 'ai' ? 'Writing…' : 'Write with AI'}</Button>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="mr-auto text-xs text-muted">{asks ? <AsksFirstHint /> : 'Saved here as you write.'}</span>
                <Button variant="primary" disabled={!!busy || !to || !mailbox || offerNotIn || !form.subject?.trim() || !form.body?.trim()} onClick={send}>{busy === 'send' ? 'Sending…' : asks ? 'Send for approval' : 'Send'}</Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
