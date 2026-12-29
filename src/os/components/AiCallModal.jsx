// One AI call and nothing after it (F-436, F-443): who to call, what it's about, and what the AI should say.
import { useState } from 'react';
import { Button, Notice, Segmented, Select, TextArea, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { Loading } from '../components.jsx';
import FormModal, { Fields, More } from './FormModal.jsx';
import { AsksFirstHint, useAsksFirst } from './AsksFirst.jsx';

/** `source` is the email or call it is made from, { type, id }. `start` fills the form in: { contactId, name, phone, propertyId, goal }. */
export default function AiCallModal({ start = {}, source = null, onClose, onPlaced }) {
  const data = useLoad(async () => {
    const [contacts, properties, paused] = await Promise.all([
      api.get('/api/contacts', { limit: 5000, sort: 'name' }),
      api.get('/api/properties', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/settings/kill-switch').catch(() => null),
    ]);
    return { contacts, properties, paused: Boolean(paused?.enabled) };
  }, 'ai-call-form');
  const [who, setWho] = useState(start.contactId || !start.name ? 'contact' : 'new');
  const [contactId, setContactId] = useState(start.contactId || '');
  const [name, setName] = useState(start.name || '');
  const [phone, setPhone] = useState(start.phone || '');
  const [propertyId, setPropertyId] = useState(start.propertyId || '');
  const [goal, setGoal] = useState(start.goal || '');
  const [script, setScript] = useState('');
  const [minutes, setMinutes] = useState('5');
  const asks = useAsksFirst('direct_call');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const { contacts = [], properties = [], paused } = data.data || {};
  const contact = who === 'contact' ? contacts.find((c) => c.id === contactId) : null;
  const property = properties.find((p) => p.id === propertyId);
  const needsPhone = who === 'new' || (contact && !contact.phone);
  const ready = goal.trim() && !contact?.do_not_call && !paused && (who === 'new' ? name.trim() && phone.trim() : contact && (contact.phone || phone.trim()));

  const run = async (job, work) => {
    setBusy(job);
    setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const draft = () => run('draft', async () => {
    const res = await api.post('/api/recipes/calls/draft-script', {
      goal: goal.trim(), contactName: contact?.name || name.trim(), company: contact?.company || '', propertyContext: property?.name || '',
    });
    setScript(res.script || '');
  });
  const place = () => run('call', async () => {
    const res = await api.post('/api/recipes/calls/one-shot', {
      ...(contact ? { contactId: contact.id, phone: contact.phone || phone.trim() } : { newContact: { name: name.trim(), phone: phone.trim() } }),
      ...(source && { source }),
      propertyId: propertyId || null, goal: goal.trim(), script: script.trim(),
      guardrails: { maxMinutes: Number(minutes), mayCommit: false, autoBookCalendar: false },
    });
    if (res?.queued) window.dispatchEvent(new Event('nectar:approvals'));
    onPlaced?.(contact?.name || name.trim(), res);
    onClose();
  });

  return (
    <FormModal title="AI call" onClose={onClose} save={place} saveLabel={asks ? 'Send for approval' : 'Call now'} busyLabel={busy === 'draft' ? 'Writing…' : 'Calling…'} busy={!!busy} enter={false}
      error={error || data.error} disabled={!ready}
      needs={[who === 'contact' ? !contactId && 'a contact' : !name.trim() && 'a name', needsPhone && !phone.trim() && 'a number', !goal.trim() && 'what to ask']}>
      {data.loading && !data.data ? <Loading /> : (
        <>
          {asks && <p className="text-xs text-muted"><AsksFirstHint /></p>}
          {paused && <Notice tone="warning">Automations are paused, so no calls can be made. Resume them in Recipes first.</Notice>}
          <Segmented label="Who to call" value={who} onChange={setWho} options={[{ value: 'contact', label: 'A contact' }, { value: 'new', label: 'Someone new' }]} />
          <Fields>
            {who === 'contact' ? (
              <Select className={needsPhone ? undefined : 'sm:col-span-2'} label="Contact" value={contactId} onChange={setContactId}
                options={[{ value: '', label: 'Choose…' }, ...contacts.map((c) => ({ value: c.id, label: [c.name, c.company, c.phone || 'no number'].filter(Boolean).join(' · ') }))]} />
            ) : <TextInput label="Name" value={name} onChange={setName} />}
            {needsPhone && <TextInput label="Phone number" type="tel" value={phone} onChange={setPhone} />}
          </Fields>
          {contact?.do_not_call && <Notice tone="danger">{contact.name} is marked do not call.</Notice>}
          <TextArea label="What should the call achieve?" info="One call, with nothing after it. The AI says it is an AI, and can’t agree to costs or bookings." rows={2} value={goal} onChange={setGoal} placeholder="Ask when they can look at the boiler and what they charge" />
          <More name="ai-call" hint="What to say, property, longest call" values={[script, propertyId]} startOpen={!!script}>
            <div>
              <TextArea label="What to say" info="Leave blank and the AI works it out from the goal" rows={5} value={script} onChange={setScript} />
              <Button className="mt-1.5" disabled={!goal.trim() || !!busy} onClick={draft}>{busy === 'draft' ? 'Writing…' : 'Write it with AI'}</Button>
            </div>
            <Fields>
              <Select label="About a property" value={propertyId} onChange={setPropertyId} options={[{ value: '', label: 'None' }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} />
              <Select label="Longest call" value={minutes} onChange={setMinutes} options={[2, 5, 10, 15].map((n) => ({ value: String(n), label: `${n} minutes` }))} />
            </Fields>
          </More>
        </>
      )}
    </FormModal>
  );
}
