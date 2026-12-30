// Settings > Email: one page for the owner's email accounts, what counts as urgent mail,
// who to keep and ignore (rules first, then optional AI triage), replies, and the optional Hermes mailbox job.
// Server: emailSettings() / emailAccounts() in server/src/domain/email.js, AI triage in
// server/src/domain/emailTriage.js. n8n template: connectors/hermes-workshop/n8n-email-ingest.json.
import { useEffect, useMemo, useState } from 'react';
import inboxWorkflow from '../../../connectors/hermes-workshop/n8n-email-ingest.json?url';
import sendWorkflow from '../../../connectors/hermes-workshop/n8n-email-send.json?url';
import gmailWorkflow from '../../../connectors/hermes-workshop/n8n-gmail-send.json?url';
import { Button, Card, FoldingCards, Notice, Segmented, Select, TextArea, TextInput, Toggle, IconButton, TextButton, Heading, RefreshButton } from '../../components/ui.jsx';
import { SIGNATURE_LIMIT, cleanSignature, signatureHasLocalImages } from '../../lib/emailSignature.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { useUnsavedGuard } from '../../lib/useUnsavedGuard.js';

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
// Older keys the accounts list replaces. Dropped when the page is saved.
const LEGACY = ['ownAddresses', 'includeSent', 'dedicatedMailbox', 'propertyInbox', 'agent'];
const splitList = (text) => [...new Set(String(text || '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
const emailOf = (c) => String(typeof c === 'string' ? c : c?.email || '').trim().toLowerCase();
const ago = (ts) => {
  if (!ts) return 'No email yet';
  const days = Math.floor((Date.now() - new Date(ts).getTime()) / 86400000);
  return days <= 0 ? 'Email today' : days === 1 ? 'Email yesterday' : `Last email ${days} days ago`;
};

function formFrom(all, accounts) {
  const em = all.email || {};
  const extra = Array.isArray(em.accounts) ? [] : (all.email_logging?.ownAddresses || []).map(emailOf).filter((a) => ADDRESS.test(a) && !accounts.some((x) => x.address === a));
  return {
    ...Object.fromEntries(Object.entries(em).filter(([k]) => !LEGACY.includes(k))),
    accounts: [...accounts.map(({ last_email, ...a }) => a), ...extra.map((address) => ({ address, label: '', importAll: false, sent: false }))],
    domains: em.domains || [],
    contacts: [...new Set((em.contacts || []).map(emailOf).filter(Boolean))],
    ignoreDomains: em.ignoreDomains || [],
    ignoreSenders: [...new Set((em.ignoreSenders || []).map(emailOf).filter(Boolean))],
  };
}

export default function EmailSettingsSection() {
  const session = useSession();
  const canEdit = session.isOwner;
  const all = useLoad(() => api.get('/api/config/settings'), 'email-settings-all');
  const resolved = useLoad(() => api.get('/api/email/settings'), 'email-settings-resolved');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const properties = useLoad(() => api.get('/api/properties', { sort: 'name', limit: 1000 }), 'email-inbox-properties');
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (all.data && resolved.data && !form) {
      const f = formFrom(all.data, resolved.data.accounts || []);
      setForm(f);
      setSaved(JSON.stringify(f));
    }
  }, [all.data, resolved.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = Boolean(form && saved !== null && JSON.stringify(form) !== saved);
  useUnsavedGuard(dirty);
  if (all.loading || resolved.loading || !form) return <><ErrorNotice error={all.error || resolved.error} /><Loading /></>;
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setMsg(null); };
  const lastEmail = Object.fromEntries((resolved.data.accounts || []).map((a) => [a.address, a.last_email]));

  // Add/remove persists the mailbox list immediately. Leave other edits for Save.
  const save = async (accountList = null) => {
    const snapshot = accountList ? {...JSON.parse(saved),accounts:accountList} : form;
    setError(null);
    setSaving(true);
    try {
      const accounts = snapshot.accounts.map((a) => ({ ...a, address: emailOf(a.address) })).filter((a) => a.address);
      const bad = accounts.find((a) => !ADDRESS.test(a.address));
      if (bad) throw new Error(`"${bad.address}" is not a full email address.`);
      const long = accounts.find((a) => (a.signatureHtml || '').length > SIGNATURE_LIMIT);
      if (long) throw new Error(`The signature for ${long.address} is too long.`);
      if (!Number.isSafeInteger(snapshot.followUpDays ?? 0) || snapshot.followUpDays < 0) throw new Error('Use a whole number of days from zero upwards.');
      const domains = snapshot.domains
        .map((r) => ({ ...r, domain: String(r.domain || '').trim().toLowerCase().replace(/^.*@/, '') }))
        .filter((r) => r.domain);
      const raw = all.data.email || {};
      const value = { ...Object.fromEntries(Object.entries(raw).filter(([k]) => !LEGACY.includes(k) || k === 'agent')), ...snapshot, accounts, domains };
      await api.put('/api/config/settings/email', { value });
      const next = { ...snapshot, accounts, domains };
      setForm(f => accountList ? {...f,accounts} : next);
      setSaved(JSON.stringify(next));
      setMsg('Saved');
      resolved.reload();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 pb-16 sm:space-y-4">
      <ErrorNotice error={error} />
      {dirty && <div className="flex items-center justify-between text-sm">Unsaved email settings<Button variant="primary" disabled={saving} onClick={()=>save()}>Save changes</Button></div>}
      <FoldingCards placeholder="Find an email setting">
        <AccountsCard form={form} set={set} saveAccounts={accounts=>{set({accounts});save(accounts);}} canEdit={canEdit && !saving} lastEmail={lastEmail} properties={properties} />
        <UrgentCard form={form} set={set} canEdit={canEdit} types={lists.data?.email_domain_types || ['Letting agent', 'Tenant', 'Other']} />
        <RulesCard form={form} set={set} canEdit={canEdit} />
        {form.aiTriage && <SkippedCard onFollow={(address) => set({ contacts: [...new Set([...form.contacts, address])] })} />}
        <RepliesCard form={form} set={set} canEdit={canEdit} />
        {canEdit && <SendingCard form={form} set={set} saved={JSON.parse(saved)} />}
        <HermesJobCard form={form} set={set} canEdit={canEdit} />
        <TimelineCard settings={all.data} canEdit={canEdit} onSaved={all.reload} />
      </FoldingCards>
      {canEdit && (dirty || msg) && (
        <div className="panel sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-end gap-3 px-3 py-2 lg:bottom-3">
          {msg && !dirty ? <span className="text-sm text-muted">{msg}</span> : <span className="text-sm text-muted">Unsaved changes</span>}
          {dirty && <Button variant="primary" disabled={saving} onClick={()=>save()}>{saving ? 'Saving…' : 'Save email settings'}</Button>}
        </div>
      )}
    </div>
  );
}

function AccountsCard({ form, set, saveAccounts, canEdit, lastEmail, properties }) {
  const [adding, setAdding] = useState('');
  const [guide, setGuide] = useState(false);
  const [signing, setSigning] = useState(null); // the account whose signature is open
  const setRow = (i, patch) => set({ accounts: form.accounts.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const add = (e) => {
    e.preventDefault();
    const address = emailOf(adding);
    if (!ADDRESS.test(address) || form.accounts.some((a) => a.address === address)) return;
    saveAccounts([...form.accounts, { address, label: '', importAll: false, sent: false }]);
    setAdding('');
  };
  return (
    <Card title="Email accounts" info="Every address you use. n8n reads each one and sends its mail here. Import every email suits a property-only mailbox or a plus alias such as name+property@gmail.com. Track sent mail also reads the Sent folder, so replies you are waiting on show on Today. Default property links new email to that property when nothing in it names another one."
      actions={<TextButton onClick={() => setGuide((g) => !g)}>{guide ? 'Hide setup' : 'How to connect'}</TextButton>}>
      <ErrorNotice error={properties.error} onRetry={properties.reload} />
      {guide && <ConnectGuide />}
      {form.accounts.length === 0 ? (
        <p className="text-sm text-muted">No accounts yet. Add the addresses n8n reads.</p>
      ) : (
        <ul className="divide-y divide-line">
          {form.accounts.map((a, i) => (
            <li key={a.address} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_7.5rem_11rem_auto_auto_4.5rem]">
              <div className="min-w-0 basis-full break-words">
                <div className="text-sm font-medium text-ink">{a.address}</div>
                <div className="text-xs text-muted">{ago(lastEmail[a.address])}</div>
                {form.accounts.length > 1 && (i === 0
                  ? <div className="text-xs font-medium text-muted">Sends by default</div>
                  : canEdit && <TextButton onClick={() => saveAccounts([a, ...form.accounts.filter((_, j) => j !== i)])}>Send from this by default</TextButton>)}
              </div>
              <TextInput className="w-36 2xl:w-auto" aria-label={`Name for ${a.address}`} placeholder="Name, e.g. Ltd" disabled={!canEdit} value={a.label || ''} onChange={(label) => setRow(i, { label })} />
              <Select className="w-44 2xl:w-auto" aria-label={`Default property for ${a.address}`} disabled={!canEdit || !properties.data} value={a.propertyId || ''}
                onChange={(propertyId) => setRow(i, { propertyId: propertyId || undefined })}
                options={[{ value: '', label: 'No default property' }, ...(properties.data || []).map((p) => ({ value: p.id, label: p.name })),
                  ...(a.propertyId && !(properties.data || []).some((p) => p.id === a.propertyId) ? [{ value: a.propertyId, label: properties.data ? 'Deleted property' : 'Loading…' }] : [])]} />
              <Toggle label="Import every email" checked={!!a.importAll} onChange={(importAll) => canEdit && setRow(i, { importAll })} />
              <Toggle label="Track sent mail" checked={!!a.sent} onChange={(sent) => canEdit && setRow(i, { sent })} />
              {canEdit && <Button onClick={() => saveAccounts(form.accounts.filter((_, j) => j !== i))}>Remove</Button>}
              <div className="basis-full 2xl:col-span-full">
                <TextButton aria-expanded={signing === a.address} onClick={() => setSigning(signing === a.address ? null : a.address)}>
                  {signing === a.address ? 'Close signature' : a.signatureHtml ? 'Edit signature' : 'Add signature'}
                </TextButton>
                {signing === a.address
                  ? <SignatureEditor account={a} canEdit={canEdit} viaHermes={(form.sendVia || 'hermes') !== 'n8n'} onChange={(signatureHtml) => setRow(i, { signatureHtml })} />
                  : a.signatureHtml && <SignaturePreview html={a.signatureHtml} address={a.address} className="mt-2" />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="mt-3 flex items-end gap-2" onSubmit={add}>
          <TextInput className="min-w-0 flex-1 sm:max-w-sm" label="Add account" placeholder="you@example.com" value={adding} onChange={setAdding} />
          <Button type="submit" disabled={!ADDRESS.test(adding.trim())}>Add</Button>
        </form>
      )}
    </Card>
  );
}

/** Paste a signature as HTML and see it as it will be sent (F-402). Copying one straight out of Gmail or Outlook works too. */
function SignatureEditor({ account, canEdit, viaHermes, onChange }) {
  const html = account.signatureHtml || '';
  const paste = (e) => {
    const text = e.clipboardData.getData('text/plain');
    const rich = e.clipboardData.getData('text/html');
    if (!rich || /<[a-z][\s\S]*>/i.test(text)) return; // HTML code pasted as text goes in as it is
    e.preventDefault();
    const box = e.currentTarget;
    onChange(html.slice(0, box.selectionStart) + cleanSignature(rich) + html.slice(box.selectionEnd));
  };
  return (
    <div className="mt-2 grid gap-3 lg:grid-cols-2">
      <TextArea label="Signature HTML" rows={8} spellCheck={false} disabled={!canEdit} value={html} onChange={onChange} onPaste={paste}
        placeholder="Paste the HTML, or copy the signature itself from Gmail or Outlook and paste it here"
        hint={viaHermes ? 'Added when n8n sends the email. Hermes is chosen below and sends plain text.' : 'Goes under every email sent from this account.'} />
      <div className="space-y-2">
        <Heading size="label">Preview</Heading>
        {html ? <SignaturePreview html={html} address={account.address} /> : <p className="text-sm text-muted">Nothing to show yet.</p>}
        {html.length > SIGNATURE_LIMIT && <Notice tone="danger">This signature is too long to send. Link to pictures on the web instead of pasting them in.</Notice>}
        {signatureHasLocalImages(html) && <Notice tone="warning">A picture in here has no web address, so most people won&apos;t see it. Use one that starts with https://.</Notice>}
      </div>
    </div>
  );
}

/** On white, as an email shows it. The frame can't run scripts; same-origin only lets the app read how tall it is. */
function SignaturePreview({ html, address, className }) {
  const page = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:12px;font:14px Arial,sans-serif;color:#222;background:#fff}</style>${cleanSignature(html)}`;
  const [height, setHeight] = useState(96);
  const fit = (e) => setHeight(Math.min(400, Math.max(48, (e.currentTarget.contentDocument?.body?.offsetHeight || 72) + 26)));
  return <iframe title={`Signature for ${address}`} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={page} onLoad={fit} style={{ height }} className={`block w-full rounded-lg border border-line ${className || ''}`} />;
}

function ConnectGuide() {
  return (
    <div className="mb-4 rounded-lg border border-line bg-paper/60 p-3">
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink/90">
        <li><a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-inbox.json" href={inboxWorkflow}>Download the n8n workflow</a> and import it into your n8n.</li>
        <li>Connect <b>Incoming mail</b> to the mailbox by IMAP (Gmail: imap.gmail.com, port 993, TLS, app password). Leave messages unread.</li>
        <li>In <b>Screen text only</b>, set <code>account</code> to the address as listed here. Make one copy of the workflow per account.</li>
        <li>On both HTTP nodes set the header <code>Authorization: Bearer &lt;API_TOKEN&gt;</code> and your NectarOS address.</li>
        <li>For Track sent mail, copy the workflow again for the Sent folder and set <code>sentCopy</code> to true.</li>
      </ol>
      <p className="mt-2 text-xs text-muted">n8n sends every message to NectarOS. The rules below (and AI, if on) decide what is kept. The rest are dropped.</p>
    </div>
  );
}

/** Senders whose mail always needs attention (F-416). What an email says decides if it is urgent, and being listed here counts towards it. */
function UrgentCard({ form, set, canEdit, types }) {
  const setRow = (i, patch) => set({ domains: form.domains.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <Card title="What counts as urgent mail" info="What an email says decides, such as a leak, a legal notice or a deadline, whoever sent it. Mail from the senders you list always needs attention, and it takes less for it to be urgent">
      <div className="space-y-3 sm:space-y-4">
        <section>
          <Heading info="Covers their subdomains too. The type labels the email, and the sender if you add them to Contacts." className="mb-1.5">Senders who matter</Heading>
          <ul className="space-y-2">
            {form.domains.map((r, i) => (
              <li key={i} className="rounded-lg border border-line p-2.5">
                <div className="flex flex-wrap items-end gap-2">
                  <TextInput className="min-w-[180px] flex-1" placeholder="lettingagent.co.uk" disabled={!canEdit} value={r.domain || ''} onChange={(domain) => setRow(i, { domain })} />
                  <Select disabled={!canEdit} value={r.type || types[0]} onChange={(type) => setRow(i, { type })} options={types.map((t) => ({ value: t, label: t }))} />
                  {canEdit && <Button onClick={() => set({ domains: form.domains.filter((_, j) => j !== i) })}>Remove</Button>}
                </div>
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                  <Toggle label="Draft replies" checked={r.autoDraft !== false} onChange={(v) => canEdit && setRow(i, { autoDraft: v })} />
                  <Toggle label="Offer to file attachments" checked={r.attachPdfs !== false} onChange={(v) => canEdit && setRow(i, { attachPdfs: v })} />
                  {/letting/i.test(r.type || '') && <Toggle label="Read statements" checked={r.readStatements !== false} onChange={(v) => canEdit && setRow(i, { readStatements: v })} />}
                </div>
              </li>
            ))}
          </ul>
          {canEdit && <Button className="mt-2" onClick={() => set({ domains: [...form.domains, { domain: '', type: types[0] }] })}>Add domain</Button>}
        </section>

        <section className="rounded-lg border border-line p-3">
          <Toggle label="Let AI judge what is urgent" info={<>AI reads each email and flags what needs you. For accounts that don&apos;t import every email it also decides what is about your property business. It uses the agent for Email scraping &amp; triage in <a className="underline" href="#/settings/ai">AI and Hermes</a>. With no agent set, key words such as leak or eviction are used instead.</>}
            checked={form.aiTriage === true} onChange={(aiTriage) => canEdit && set({ aiTriage })} />
          {form.aiTriage && (
            <TextArea className="mt-3" rows={3} label="Tell the AI what matters to you (optional)" disabled={!canEdit}
              placeholder="I also run a short-let at the coast. Mail from my accountant and my broker counts. Ignore my football club."
              value={form.triageNotes || ''} onChange={(triageNotes) => set({ triageNotes })} />
          )}
        </section>
      </div>
    </Card>
  );
}

function RulesCard({ form, set, canEdit }) {
  const contactsLoad = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 5000 }).catch(() => []), 'email-contacts-list');
  const contactEmails = useMemo(() => [...new Set((contactsLoad.data || []).map(emailOf).filter((e) => ADDRESS.test(e)))], [contactsLoad.data]);
  const [newContact, setNewContact] = useState('');
  const [ignoreText, setIgnoreText] = useState((form.ignoreDomains || []).join(', '));
  const addContact = (e) => {
    e.preventDefault();
    const items = splitList(newContact).filter((a) => ADDRESS.test(a));
    if (!items.length) return;
    set({ contacts: [...new Set([...form.contacts, ...items])] });
    setNewContact('');
  };
  return (
    <Card title="Who to keep and who to ignore" info="Accounts set to Import every email bring in everything except the ignored ones. For the others, only mail that matches a rule here, a domain above, or a property, tenant or letting agent comes in">
      <div className="space-y-3 sm:space-y-4">
        <section>
          <Heading info="Single addresses, without their whole domain." className="mb-1.5">People to follow</Heading>
          {form.contacts.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {form.contacts.map((email) => (
                <AddressPill key={email} email={email} onRemove={canEdit && (() => set({ contacts: form.contacts.filter((c) => c !== email) }))} />
              ))}
            </div>
          )}
          {canEdit && (
            <form className="flex items-end gap-2" onSubmit={addContact}>
              <TextInput className="min-w-0 flex-1 sm:max-w-sm" placeholder="Type an address or pick a contact" list="email-contacts" value={newContact} onChange={setNewContact} />
              <datalist id="email-contacts">{contactEmails.filter((e) => !form.contacts.includes(e)).map((e) => <option key={e} value={e} />)}</datalist>
              <Button type="submit" disabled={!newContact.trim()}>Add</Button>
            </form>
          )}
        </section>

        {form.ignoreSenders.length > 0 && (
          <section>
            <Heading info="Added with Always ignore on an email. Their mail is kept but never shows in To do. Remove one to see its new mail again." className="mb-1.5">Always ignored</Heading>
            <div className="flex flex-wrap gap-1.5">
              {form.ignoreSenders.map((email) => (
                <AddressPill key={email} email={email} onRemove={canEdit && (() => set({ ignoreSenders: form.ignoreSenders.filter((x) => x !== email) }))} />
              ))}
            </div>
          </section>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Phrases" placeholder="mortgage offer, gas safety certificate" disabled={!canEdit}
            info="Comma separated, four characters or more. Matches subject or body"
            value={form.propertyPhrases || ''} onChange={(propertyPhrases) => set({ propertyPhrases })} />
          <TextInput label="Never import from" placeholder="newsletter.example.com" disabled={!canEdit}
            info="Domains to always drop, even if AI or a phrase matches"
            value={ignoreText} onChange={(v) => { setIgnoreText(v); set({ ignoreDomains: splitList(v).map((d) => d.replace(/^.*@/, '')) }); }} />
        </div>
      </div>
    </Card>
  );
}

function AddressPill({ email, onRemove }) {
  return (
    <span className="chip border border-line bg-paper/60">
      {email}
      {onRemove && <IconButton icon="close" label={`Remove ${email}`} tone="danger" onClick={onRemove} />}
    </span>
  );
}

function SkippedCard({ onFollow }) {
  const skipped = useLoad(() => api.get('/api/email/skipped', { limit: 20 }), 'email-skipped');
  const rows = skipped.data || [];
  return (
    <Card title="Recently skipped by AI" info="Sender and subject only. Follow a sender to always import them"
      actions={<RefreshButton busy={skipped.loading} onClick={skipped.reload} />}>
      <ErrorNotice error={skipped.error} />
      {skipped.loading ? <Loading /> : rows.length === 0 ? <p className="text-sm text-muted">Nothing skipped in the last 30 days.</p> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={`${r.message_id}|${r.mailbox}`} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-ink">{r.subject || '(no subject)'}</div>
                <div className="truncate text-xs text-muted">{r.from_address} · {r.reason || r.method} · {new Date(r.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div>
              </div>
              {r.from_address && <Button onClick={() => onFollow(r.from_address.toLowerCase())}>Follow sender</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RepliesCard({ form, set, canEdit }) {
  return (
    <Card title="Replies and follow-ups">
      <div className="space-y-3">
        <Toggle label="Draft a reply to each new email" checked={form.autoDraft !== false} onChange={(autoDraft) => canEdit && set({ autoDraft })} />
        <Toggle label="Propose a maintenance project when the linked letting agent reports a repair"
          checked={!!form.proposeMaintenance} onChange={(proposeMaintenance) => canEdit && set({ proposeMaintenance })} />
        <Toggle label="Add a reference code to emails sent from NectarOS" info="A short line such as Ref: NOS-1A2B3C4D5E at the end. A reply that includes it is always imported."
          checked={form.replyCode !== false} onChange={(replyCode) => canEdit && set({ replyCode })} />
        <TextArea label="How replies should sound" rows={3} disabled={!canEdit} value={form.replyInstructions || ''} onChange={(replyInstructions) => set({ replyInstructions })} />
        <TextArea label="Text signature" info="Drafts end with this. An account with its own HTML signature uses that instead in the email people see." rows={2} disabled={!canEdit} value={form.signature || ''} onChange={(signature) => set({ signature })} />
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Learn from last" type="number" min={0} disabled={!canEdit} hint="replies you sent"
            value={String(form.examples ?? 6)} onChange={(v) => set({ examples: Number(v) || 0 })} />
          <TextInput label="Follow up after (days)" type="number" min={0} step={1} disabled={!canEdit} info="Shows on Today when no one has replied"
            value={String(form.followUpDays ?? 0)} onChange={(v) => set({ followUpDays: Number(v) })} />
          <TextInput label="Remind me at" type="time" disabled={!canEdit} info="Time of day used by Remind me: tomorrow, next week and in a month"
            value={form.remindAt || '09:00'} onChange={(remindAt) => set({ remindAt })} />
        </div>
      </div>
    </Card>
  );
}

/** Who sends what you approve, whether it is working, and anything stuck (F-378). */
function SendingCard({ form, set, saved }) {
  const box = useLoad(() => api.get('/api/email/outbox'), 'email-outbox');
  const [guide, setGuide] = useState(false);
  const [gmail, setGmail] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const via = form.sendVia || 'hermes';
  const waiting = box.data?.waiting || [];
  const act = async (id, work) => {
    setBusy(id);
    setError(null);
    try { await work(); box.reload(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  return (
    <Card title="Sending approved emails" info="NectarOS keeps no mail password. When you press Send, n8n or Hermes collects the email, sends it from your mailbox and reports back."
      actions={via === 'n8n' && <TextButton onClick={() => setGuide((g) => !g)}>{guide ? 'Hide setup' : 'How to connect'}</TextButton>}>
      <ErrorNotice error={error || box.error} onRetry={box.reload} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select className="w-56" label="Sent by" value={via} onChange={(sendVia) => { set({ sendVia }); setGuide(sendVia === 'n8n'); }}
          options={[{ value: 'google', label: 'Google Direct (NectarOS)' }, { value: 'n8n', label: 'n8n' }, { value: 'hermes', label: 'Hermes' }]} />
        {box.data && <p className="text-xs text-muted">{box.data.last_sent_at ? `Last sent ${new Date(box.data.last_sent_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Nothing has been sent yet'}</p>}
      </div>
      {via === 'google' && (
        <p className="mt-2 text-xs text-muted">
          Approved emails send immediately from your connected Google account without n8n or Hermes. Connect Google in{' '}
          <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/autopilot">Settings › Autopilot &amp; rules</a>.
        </p>
      )}
      {via === 'n8n' && form.accounts.some((a) => a.signatureHtml) && (
        <p className="mt-2 text-xs text-muted">Signatures need the sending workflow from 23 December 2026 or later. If yours is older, <a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-send-gmail.json" href={gmailWorkflow}>download the Gmail one</a> or <a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-send.json" href={sendWorkflow}>the SMTP one</a> and import it again. Until then emails go as plain text.</p>
      )}
      {via === 'n8n' && (
        <p className="mt-2 text-xs text-muted">Emails with a file, such as an invoice, need the sending workflow from 28 December 2026 or later. If yours is older, <a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-send-gmail.json" href={gmailWorkflow}>download the Gmail one</a> or <a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-send.json" href={sendWorkflow}>the SMTP one</a> and import it again.</p>
      )}
      {via === 'hermes' && <p className="mt-2 text-xs text-muted">Hermes can’t send files, and sends only when its scheduled email job runs (below). If you use n8n for incoming mail, choose n8n here too.</p>}
      {(guide || (via === 'n8n' && box.data && !box.data.last_sent_at)) && via === 'n8n' && (
        <div className="mt-3 rounded-lg border border-line bg-paper/60 p-3 text-sm text-ink/90">
        <Segmented value={gmail ? 'gmail' : 'smtp'} onChange={(v) => setGmail(v === 'gmail')} options={[{ value: 'gmail', label: 'Gmail account in n8n' }, { value: 'smtp', label: 'Other mailbox (SMTP)' }]} />
        <ol className="mt-3 list-decimal space-y-1.5 pl-5">
          <li>{(saved.sendVia || 'hermes') === 'n8n' ? 'n8n is chosen above.' : 'Save this page with n8n chosen.'}</li>
          <li><a className="font-medium text-ink underline decoration-edge underline-offset-2" download={gmail ? 'nectaros-send-gmail.json' : 'nectaros-send.json'} href={gmail ? gmailWorkflow : sendWorkflow}>Download the sending workflow</a> and import it into your n8n.</li>
          {gmail ? <li>On <b>Which Gmail account</b>, <b>Find the conversation</b>, <b>Send email</b> and <b>Read its message ID</b>, choose the same Gmail sign-in (Gmail OAuth2). If they differ, nothing is sent.</li>
            : <li>On <b>Send email</b>, add an SMTP credential (Gmail: smtp.gmail.com, port 465, SSL, app password).</li>}
          <li>On the three NectarOS nodes, use the same header credential and address as your incoming workflow.</li>
          {gmail ? <li>With several Gmail accounts, make one copy for each and choose that account’s sign-in on all four steps. The account must be listed above.</li>
            : <li>With several mailboxes, make one copy for each and put its address in <b>Collect approved emails</b>, between the quotes after <code>mailbox</code>.</li>}
          <li>If a Hermes job sends approved emails, pause it, so only n8n does.</li>
          <li>Switch the workflow on. It looks for approved emails every minute.</li>
        </ol>
        </div>
      )}
      {waiting.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {waiting.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-sm font-medium text-ink">{m.subject || '(no subject)'}</p>
                <p className="break-words text-xs text-muted">To {m.to.join(', ')}</p>
                <p className={m.late ? 'text-xs text-rose-700' : 'text-xs text-muted'}>{m.why || 'On its way'}</p>
              </div>
              {m.late && <Button disabled={busy === m.id} onClick={() => act(m.id, () => api.post(`/api/email/outbox/${m.id}/send-again`))}>Send again</Button>}
              <Button disabled={busy === m.id} onClick={() => act(m.id, () => api.post(`/api/approvals/${m.id}/complete`, { ok: false, result: { error: 'Cancelled before it was sent' } }))}>Don&apos;t send</Button>
            </li>
          ))}
        </ul>
      )}
      {waiting.some((m) => m.late) && <div className="mt-2"><Notice>Emails approved more than a day ago stay here until you press Send again.</Notice></div>}
    </Card>
  );
}

const hermesPrompt = `Every run: first call nectaros email_settings and use the accounts, domains (with their types), contacts and lookbackDays it returns. Never use a fixed list, it changes. In each of my mailboxes, find emails from the last lookbackDays days sent from any of those domains, their subdomains, or listed contact addresses, and every email in an account with importAll. For each one, call nectaros submit_email once with the message id, sender, recipients, mailbox (the address of the mailbox it is in), stable thread_ref, subject, date, plain text and any attachments (base64). Only for accounts with sent true, check the sent folder for that date range. Skip a sent message unless at least one To address is on a followed domain/contact and every To and Cc address is on a followed domain/contact or one of my accounts. Set sent_copy to true, include mailbox and thread_ref and omit attachments, money_lines and drafts for sent messages. For incoming messages only, if an attachment is an invoice, bill or statement, read it and add money_lines (money out negative). If you are sure which property it is about, add property_id from list_properties. Then call emails_to_send and send each approved reply from the right mailbox exactly as written, as a reply to inReplyTo, and call report_sent. Never send anything that is not in emails_to_send.`;

function HermesJobCard({ form, set, canEdit }) {
  const [open, setOpen] = useState(false);
  const [schedule, setSchedule] = useState('daily at 7am');
  const [copied, setCopied] = useState(false);
  const command = `hermes cron create "${schedule}" "${hermesPrompt.replace(/"/g, '\\"')}" --name "NectarOS email"`;
  return (
    <Card title="Hermes reads mail instead (optional)" info="Only if you don't use n8n. Check with Hermes appears on the Email page only when no email accounts are configured"
      actions={<TextButton onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Show'}</TextButton>}>
      {open && (
        <>
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <TextInput label="Look back (days)" type="number" disabled={!canEdit} value={String(form.lookbackDays ?? 2)} onChange={(v) => set({ lookbackDays: Number(v) || 1 })} />
            <Select label="How often" value={schedule} onChange={(v) => { setSchedule(v); setCopied(false); }}
              options={[{ value: 'daily at 7am', label: 'Daily at 7am' }, { value: 'every 2h', label: 'Every 2 hours' }, { value: 'weekdays at 8am', label: 'Weekdays at 8am' }]} />
          </div>
          <pre tabIndex={0} className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-paper p-3 text-xs">{command}</pre>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button onClick={async () => { await navigator.clipboard?.writeText(command); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
            <span className="text-xs text-muted">Run on the Hermes machine. Needs the NectarOS tools in Hermes. The agent is the one for Email scraping &amp; triage.</span>
          </div>
        </>
      )}
    </Card>
  );
}

/** Contact timelines and the Chrome extension: two short domain lists kept in their own settings. */
function TimelineCard({ settings, canEdit, onSaved }) {
  const [logText, setLogText] = useState((settings.email_logging?.ignoreDomains || []).join(', '));
  const [freeText, setFreeText] = useState((settings.contact_capture?.freeEmailDomains || []).join(', '));
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const save = async () => {
    setError(null);
    try {
      await api.put('/api/config/settings/email_logging', { value: { ...(settings.email_logging || {}), ignoreDomains: splitList(logText) } });
      await api.put('/api/config/settings/contact_capture', { value: { ...(settings.contact_capture || {}), freeEmailDomains: splitList(freeText) } });
      setDone(true);
      onSaved();
    } catch (e) { setError(e); }
  };
  return (
    <Card title="Contacts from email" actions={canEdit && <Button onClick={save}>{done ? 'Saved' : 'Save'}</Button>}>
      <ErrorNotice error={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Don't log on contact timelines" info="Domains, e.g. property portal alerts" disabled={!canEdit}
          value={logText} onChange={(v) => { setLogText(v); setDone(false); }} />
        <TextInput label="Personal email providers" info="No company is added for these (Chrome extension)" disabled={!canEdit}
          value={freeText} onChange={(v) => { setFreeText(v); setDone(false); }} />
      </div>
    </Card>
  );
}

