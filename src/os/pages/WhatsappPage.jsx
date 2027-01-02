import {newSms} from '../components/DirectCall.jsx';
import {ContactStar,useImportant} from '../components/ImportantContacts.jsx';
import { SelectVisible, InboxActions, useInboxBatch } from '../components/InboxBatch.jsx';
import { tagTone } from '../../lib/inboxTag.js';
// WhatsApp inbox: view threads linked to contacts and properties, configure webhook/n8n/Cloud API,
// and send replies, straight away or after an approval, as Settings › Message approval says.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackLink, Button, Field, Heading, Input, Modal, Picker, Tag, TextArea, TextButton, Toggle, cx } from '../../components/ui.jsx';
import { InlineNote } from '../components/Activity.jsx';
import { navigate, hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import InboxBar, { InboxCount, withCount } from '../components/InboxBar.jsx';
import { filterThreads, needsReply } from '../../lib/whatsappFilter.js';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';
import { AsksFirstHint, saySent, useAsksFirst } from '../components/AsksFirst.jsx';

const ANY = { show: 'active', replyOnly: false, who: '', property: '', q: '' };

const formatTime = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(iso);
  }
};

function SetupModal({ open, onClose }) {
  const cfg = useLoad(() => (open ? api.get('/api/whatsapp/config') : Promise.resolve(null)), `wa-cfg:${open}`);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && cfg.data) {
      setForm({
        enabled: Boolean(cfg.data.enabled),
        mode: cfg.data.mode || 'n8n',
        n8n_outbound_url: cfg.data.n8n_outbound_url || '',
        cloud_phone_number_id: cfg.data.cloud_phone_number_id || '',
        verify_token: cfg.data.verify_token || '',
        webhook_secret: cfg.data.webhook_secret || '',
      });
    }
  }, [open, cfg.data]);

  const webhookUrl = `${window.location.origin}/api/whatsapp/webhook`;

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      await api.put('/api/whatsapp/config', form);
      showToast('WhatsApp settings saved.', { tone: 'ok' });
      onClose();
    } catch (err) {
      showToast(err?.message || 'Could not save WhatsApp settings.', { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="WhatsApp setup"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving || !form} onClick={save}>
            {saving ? 'Saving…' : 'Save settings'}
          </Button>
        </>
      }
    >
      {cfg.error && <ErrorNotice error={cfg.error} />}
      {!form ? <Loading /> : (
        <div className="space-y-4">
          <Toggle
            checked={form.enabled}
            onChange={(enabled) => setForm({ ...form, enabled })}
            label="Enable WhatsApp intake"
            hint="Accept verified inbound messages from Meta Cloud API or n8n."
          />
          <Field label="Inbound webhook URL" hint="Point Meta Cloud API or your n8n workflow here.">
            <div className="flex items-center gap-2">
              <Input readOnly value={webhookUrl} aria-label="Inbound webhook URL" />
              <Button
                onClick={() => {
                  navigator.clipboard?.writeText(webhookUrl);
                  showToast('Webhook URL copied.');
                }}
              >
                Copy
              </Button>
            </div>
          </Field>
          <Field label="Outbound transport">
            <Picker
              aria-label="Outbound transport"
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value })}
            >
              <option value="n8n">n8n webhook</option>
              <option value="cloud">Meta WhatsApp Cloud API</option>
            </Picker>
          </Field>
          {form.mode === 'n8n' ? (
            <Field label="n8n outbound webhook URL" hint="Called when a message is sent.">
              <Input
                value={form.n8n_outbound_url}
                onChange={(e) => setForm({ ...form, n8n_outbound_url: e.target.value })}
                placeholder="https://n8n.example.com/webhook/whatsapp-send"
              />
            </Field>
          ) : (
            <Field
              label="Cloud API phone number ID"
              hint={`Set WHATSAPP_ACCESS_TOKEN (${cfg.data?.has_access_token ? 'set' : 'not set'}) and WHATSAPP_APP_SECRET (${cfg.data?.has_app_secret ? 'set' : 'not set'}) in server environment variables.`}
            >
              <Input
                value={form.cloud_phone_number_id}
                onChange={(e) => setForm({ ...form, cloud_phone_number_id: e.target.value })}
                placeholder="123456789012345"
              />
            </Field>
          )}
          <Field label="Meta verify token" hint="Matched during GET /api/whatsapp/webhook setup handshake.">
            <Input
              value={form.verify_token}
              onChange={(e) => setForm({ ...form, verify_token: e.target.value })}
              placeholder="Choose a random phrase"
            />
          </Field>
          <Field label="Webhook secret" hint="Matched against X-Webhook-Secret for n8n webhooks.">
            <Input
              type="password"
              value={form.webhook_secret}
              onChange={(e) => setForm({ ...form, webhook_secret: e.target.value })}
              placeholder="Shared secret"
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}

export function WhatsappSetup() {
  const [open,setOpen] = useState(false);
  return <><Button onClick={()=>setOpen(true)}>WhatsApp setup</Button>
    <SetupModal open={open} onClose={()=>setOpen(false)} /></>;
}
function WhatsappInner({ embedded,phoneParam }) {
  const {order,highlight}=useImportant();
  const session = useSession();
  const [filter, setFilter] = useState(() => hashQuery().unread ? { ...ANY, show: 'unread' } : ANY);
  const narrow = (patch) => setFilter((f) => ({ ...f, ...patch }));
  const [selected, setSelected] = useState(phoneParam ? decodeURIComponent(phoneParam) : null);
  const [checked, setChecked] = useState([]);
  const [tag, setTag] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  useEffect(() => setChecked([]), [filter, tagFilter]);
  const [drafts, setDrafts] = useState({});
  const [history, setHistory] = useState(null);
  const [sending, setSending] = useState(false);
  const [composeOpen, setComposeOpen] = useState(() => Boolean(hashQuery().compose));
  const [composeForm, setComposeForm] = useState({ contactId: '', phone: '', body: '' });
  const asks = useAsksFirst('direct_whatsapp');

  useEffect(() => {
    const onHash = () => {
      if (hashQuery().compose) {
        setComposeOpen(true);
        navigate('/whatsapp');
      }
    };
    if (hashQuery().compose) navigate('/whatsapp');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);


  const threads = useLoad(() => api.get('/api/whatsapp/threads', { limit: 1000 }), 'wa-threads');
  const contacts = useLoad(() => api.get('/api/contacts', { limit: 200 }), 'wa-contacts');
  const properties = useLoad(() => api.get('/api/properties', { limit: 200 }), 'wa-properties');
  const activeThread = useLoad(
    () => (selected ? api.get(`/api/whatsapp/threads/${encodeURIComponent(selected)}`) : Promise.resolve(null)),
    `wa-thread:${selected || ''}`,
  );

  useEffect(() => {
    setSelected(phoneParam ? decodeURIComponent(phoneParam) : null);
  }, [phoneParam]);

  // useLoad subscribes to WhatsApp and approval changes. Only time passing needs a timer.
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(...(threads.data || []).map(t => Date.parse(t.remind_at)).filter(at => at > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(threads.reload, Math.min(2147483647, next - now + 250));
    return () => clearTimeout(timer);
  }, [threads.data, threads.reload]);
  const incoming = activeThread.data?.messages?.findLast((m) => m.direction === 'in')?.id ?? null;
  const draft = drafts[selected];
  const reply = draft?.text || '';
  const setReply = (text) => setDrafts((all) => ({
    ...all, [selected]: text ? { text, target: all[selected] ? all[selected].target : incoming } : null,
  }));
  const older = history?.phone === selected && history.anchor === activeThread.data?.messages?.[0]?.id ? history : null;
  const loadEarlier = async () => {
    const before = (older?.messages || activeThread.data.messages)[0]?.id;
    try {
      const page = await api.get(`/api/whatsapp/threads/${encodeURIComponent(selected)}`, { before });
      setHistory({ phone: selected, anchor: activeThread.data.messages[0].id, more: page.more, messages: [...page.messages, ...(older?.messages || [])] });
    } catch (e) { showToast(e.message, { tone: 'danger' }); }
  };

  const sendReply = async () => {
    if (!selected || !reply.trim() || activeThread.data?.thread_phone !== selected) return;
    if (draft.target !== incoming) {
      showToast('A newer message arrived. Read it before you reply.', { tone: 'warning' });
      return;
    }
    setSending(true);
    try {
      const res = await api.post('/api/whatsapp/reply', {
        to_phone: selected,
        body: reply.trim(),
        contact_id: activeThread.data?.contact_id || null,
        property_id: activeThread.data?.property_id || null,
        reply_to_id: draft.target,
      });
      setReply('');
      saySent(res, 'Message sent.');
      activeThread.reload();
      threads.reload();
    } catch (err) {
      showToast(err?.message || 'Could not send your message.', { tone: 'danger' });
    } finally {
      setSending(false);
    }
  };

  const patchThread = async (patch, msg) => {
    if (!selected) return;
    try {
      await api.patch(`/api/whatsapp/threads/${encodeURIComponent(selected)}`, patch);
      if (msg) showToast(msg, { tone: 'ok' });
      activeThread.reload();
      threads.reload();
    } catch (err) {
      showToast(err?.message || 'Could not update thread.', { tone: 'danger' });
    }
  };

  const all = threads.data || [];
  const currentSummary = useMemo(() => all.find((t) => t.thread_phone === selected) || null, [all, selected]);
  const currentUnread = Number(currentSummary?.unread_count || 0) > 0;
  const currentArchived = (currentSummary?.status || activeThread.data?.status) === 'archived';
  const selectThread = (phone) => {
    setSelected(phone);
    navigate(phone ? `/whatsapp/${encodeURIComponent(phone)}` : '/whatsapp');
  };
  const autoMarkedRef = useRef('');
  useEffect(() => {
    if (!selected) {
      autoMarkedRef.current = '';
      return;
    }
    const due = currentSummary?.remind_at && Date.parse(currentSummary.remind_at) <= Date.now();
    if ((currentUnread || due) && autoMarkedRef.current !== selected) {
      autoMarkedRef.current = selected;
      api.patch(`/api/whatsapp/threads/${encodeURIComponent(selected)}`, { status: 'read', ...(due ? {remind_at:null} : {}) })
        .then(() => threads.reload())
        .catch(() => {});
    }
  }, [selected, currentUnread, currentSummary?.remind_at, threads.reload]);

  const list = order(useMemo(() => filterThreads(threads.data || [], filter).filter((t) => !tagFilter || t.tags?.includes(tagFilter)), [threads.data, filter, tagFilter]));
  const picked = list.filter((t) => checked.includes(t.thread_phone));
  const { busy:updating, run, bar } = useInboxBatch({
    keyOf:t => t.thread_phone, checked:setChecked,
    write:async (t, patch) => {
      const result = await api.patch('/api/whatsapp/threads/' + encodeURIComponent(t.thread_phone),
        patch.tags || patch.undo ? patch : {...patch, captureUndo:true});
      return result.undo ? {undo:result.undo} : null;
    },
    after:() => setTag(''),
    refresh:() => Promise.all([threads.reload(), activeThread.reload()]),
  });
  const apply = patch => run(picked, patch);
  const filtered = Object.keys(ANY).some((k) => filter[k] !== ANY[k]);

  return (
    <>
      <PageHeader
        title="WhatsApp"
        menu={[
          currentSummary && !currentSummary.contact_id && session.can('contacts') && {
            label: 'Create contact', icon: 'people', onClick: () => navigate('/contacts?' + new URLSearchParams({ new: 'contact', phone: selected, name: currentSummary.sender_name || '' })),
          },

        ]}

      />

      <ListFrame className={embedded?"!mx-0":undefined}>
        {!embedded&&<><InboxBar name="WhatsApp" hideOnPhone={Boolean(selected)}
          show={{ value: filter.show, onChange: (show) => narrow({ show }), options: [
            { value: 'active', label: 'Active' },
            { value: 'unread', label: withCount('Unread', all.filter((t) => t.unread_count > 0).length) },
            { value: 'later', label: 'Later' },
            { value: 'replied', label: 'Replied' },
            { value: 'archived', label: 'Archived' },
            { value: 'all', label: 'All' },
          ] }}
          chips={[{ label: 'Needs reply', active: filter.replyOnly, count: all.filter(needsReply).length, onClick: () => narrow({ replyOnly: !filter.replyOnly }) }]}
          menus={[
            { label: 'Filter by tag', value: tagFilter, onChange: setTagFilter, options: [{ value: '', label: 'All tags' }, ...[...new Set(all.flatMap((t) => t.tags || []))].map((t) => ({ value: t, label: '#' + t }))] },
            { label: 'Who from', value: filter.who, onChange: (who) => narrow({ who }),
              options: [{ value: '', label: 'Everyone' }, { value: 'known', label: 'In Contacts' }, { value: 'unknown', label: 'Not in Contacts' }] },
            { label: 'Property', value: filter.property, onChange: (property) => narrow({ property }),
              options: [{ value: '', label: 'All properties' }, ...(properties.data || []).map((p) => ({ value: p.id, label: p.name })), { value: 'none', label: 'No property' }] },
          ]}
          search={{ label: 'Search WhatsApp', value: filter.q, onChange: (q) => narrow({ q }) }}
          onClear={filtered || tagFilter ? () => { setFilter(ANY); setTagFilter(''); } : undefined}
        />
        </>}<div className={embedded?"":"lg:grid lg:min-h-[calc(100dvh-105px)] lg:grid-cols-[360px_minmax(0,1fr)]"}>{!embedded&&
          <aside className={cx('min-w-0 lg:flex lg:flex-col lg:border-r lg:border-line', selected && 'max-lg:hidden')}>
            {bar}
            {list.length > 0 && <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <SelectVisible label="Select all conversations" disabled={updating} ids={list.map(t => t.thread_phone)} count={picked.length} onChange={setChecked} />
              <InboxCount n={list.length} one="conversation" />
              {!!picked.length && <>
                <InboxActions busy={updating} label={filter.show === 'archived' ? 'Restore' : 'Archive'}
                  archive={() => apply(() => ({status:filter.show === 'archived' ? 'read' : 'archived'}))}
                  remind={at => apply(() => ({remind_at:at, status:'read'}))} />
                {filter.show === 'later' && <Button disabled={updating} onClick={() => apply(() => ({remind_at:null}))}>Show now</Button>}
                <Button disabled={updating} onClick={() => apply(() => ({ status: 'read' }))}>Mark read</Button>
                <Input aria-label="Tag" placeholder="Tag" maxLength={60} value={tag} onChange={(e) => setTag(e.target.value.replace(/^#/, '').toLowerCase())} />
                <Button disabled={updating || !tag.trim()} onClick={() => apply((t) => ({ tags: [...new Set([...(t.tags || []), tag.trim()])] }))}>Add tag</Button>
                <Button disabled={updating || !tag.trim()} onClick={() => apply((t) => ({ tags: (t.tags || []).filter((x) => x !== tag.trim()) }))}>Remove tag</Button>
              </>}
            </div>}
            <ErrorNotice error={threads.error} />
            {threads.loading ? <div className="p-4"><Loading /></div> : threads.error && !all.length ? null : list.length === 0 ? (
              <p className="p-4 text-sm text-muted">
                {all.length > 0
                  ? filtered ? 'No conversations match these filters.' : 'All done'
                  : <>No WhatsApp messages yet.</>}
              </p>
            ) : (
              <ul className="divide-y divide-line border-b border-line lg:flex-1 lg:overflow-y-auto">
                {list.map((t) => {
                  const isActive = selected === t.thread_phone;
                  const title = t.contact_name || t.sender_name || t.thread_phone;
                  return (
                    <li
                      key={t.thread_phone}
                      className={cx(
                        'flex items-start transition',
                        highlight(t),isActive ? 'bg-brand-soft/45 shadow-[inset_2px_0_0_rgb(var(--brand))]' : checked.includes(t.thread_phone) ? 'bg-brand-soft/45' : 'hover:bg-paper/60',
                      )}
                    >
                      <label className="flex w-9 shrink-0 cursor-pointer justify-center py-3"><input disabled={updating} type="checkbox" aria-label={'Select ' + title} checked={checked.includes(t.thread_phone)} className="h-4 w-4 accent-brand"
                        onChange={(e) => setChecked(e.target.checked ? [...checked, t.thread_phone] : checked.filter((id) => id !== t.thread_phone))} /></label>
                      <button
                        type="button"
                        onClick={() => selectThread(t.thread_phone)}
                        className="flex min-w-0 flex-1 items-start justify-between gap-2 px-3 py-2.5 text-left sm:px-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-ink">{title}</span>
                            {t.remind_at && <Tag tone="neutral">{Date.parse(t.remind_at) > Date.now() ? new Date(t.remind_at).toLocaleString('en-GB') : 'Reminder due'}</Tag>}
                            {t.unread_count > 0 && <Tag tone="brand">{t.unread_count}</Tag>}
                          </div>
                          <p className="truncate text-xs leading-snug text-muted">{t.last_message || '(no text)'}</p>
                          <p className="mt-0.5 text-xs leading-snug text-muted">{t.property_name || t.thread_phone}</p>
                          {(t.tags || []).map((tag) => <Tag key={tag} tone={tagTone(tag)}>#{tag}</Tag>)}
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-muted">{formatTime(t.last_at)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>}

          <section aria-label="Conversation" className={cx('min-w-0 flex flex-col', !selected && 'max-lg:hidden')}>
            {!selected ? (
              <div className="flex min-h-[320px] flex-1 items-center justify-center p-8 text-center text-sm text-muted">
                Choose a WhatsApp conversation to read or answer it.
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-3 sm:px-5">
                  <div className="min-w-0">
                    <div className="lg:hidden">
                      <BackLink href={embedded?'#/inbox':'#/whatsapp'}>WhatsApp</BackLink>
                    </div>
                    <Heading as="h2" size="section" className="truncate">
                      <ContactStar row={currentSummary||{thread_phone:selected}}/>{activeThread.data?.contact_name || activeThread.data?.sender_name || selected}
                    </Heading>
                    <p className="text-xs leading-snug text-muted">{selected}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {session.isOwner&&session.can('calls')&&<Button onClick={()=>newSms(currentSummary?.contact_id,selected)}>New SMS</Button>}
                    {currentUnread && <Button onClick={() => patchThread({ status: 'read' }, 'Marked as read.')}>Mark read</Button>}
                    {currentArchived
                      ? <Button onClick={() => patchThread({ status: 'read' }, 'Thread restored.')}>Restore</Button>
                      : <Button onClick={() => patchThread({ status: 'archived' }, 'Thread archived.')}>Archive</Button>}
                  </div>
                </div>

                <div className="grid gap-2.5 border-b border-line bg-paper/40 px-3 py-2.5 sm:grid-cols-2 sm:px-5">
                  <Field label="Linked contact">
                    <div className="flex items-center gap-2">
                      <Picker
                        aria-label="Linked contact"
                        className="min-w-0 flex-1"
                        value={activeThread.data?.contact_id || ''}
                        onChange={(e) => patchThread({ contact_id: e.target.value || null }, 'Contact updated on latest message.')}
                      >
                        <option value="">Not linked</option>
                        {(contacts.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </Picker>
                      {activeThread.data?.contact_id && (
                        <a href={`#/contact/${encodeURIComponent(activeThread.data.contact_id)}`} className="shrink-0 text-xs font-medium text-ink underline decoration-edge underline-offset-2">Open</a>
                      )}
                    </div>
                  </Field>
                  <Field label="Linked property">
                    <div className="flex items-center gap-2">
                      <Picker
                        aria-label="Linked property"
                        className="min-w-0 flex-1"
                        value={activeThread.data?.property_id || ''}
                        onChange={(e) => patchThread({ property_id: e.target.value || null }, 'Property updated on latest message.')}
                      >
                        <option value="">Not linked</option>
                        {(properties.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </Picker>
                      {activeThread.data?.property_id && (
                        <a href={`#/property/${encodeURIComponent(activeThread.data.property_id)}`} className="shrink-0 text-xs font-medium text-ink underline decoration-edge underline-offset-2">Open</a>
                      )}
                    </div>
                  </Field>
                </div>

                <div className="flex-1 space-y-2.5 px-3 py-3 sm:px-5 sm:py-4">
                  <ErrorNotice error={activeThread.error} />
                  {activeThread.loading ? <Loading /> : (
                    <>
                      <InlineNote type="whatsapp" id={selected} />
                      {(older?.more ?? activeThread.data?.more) && <Button onClick={loadEarlier}>Earlier messages</Button>}
                      {[...(older?.messages || []), ...(activeThread.data?.messages || [])].map((m) => (
                        <div
                          key={m.id}
                          className={cx(
                            'max-w-[85%] rounded-xl border px-3 py-2 text-sm leading-snug',
                            m.direction === 'out'
                              ? 'ml-auto border-brand/30 bg-brand-soft text-ink'
                              : 'mr-auto border-line bg-paper/40 text-ink',
                          )}
                        >
                          <p className="whitespace-pre-wrap break-words">{m.body || '(media message)'}</p>
                          <p className="mt-1 text-xs leading-snug text-muted">
                            {m.direction === 'out' ? 'Sent' : (m.sender_name || m.from_phone || 'Received')} · {formatTime(m.received_at)}
                          </p>
                        </div>
                      ))}
                      {(activeThread.data?.pending_approvals || []).map((a) => (
                        <div key={a.id} className="ml-auto max-w-[85%] rounded-xl border border-brand/30 bg-brand-soft/30 px-3 py-2 text-sm leading-snug">
                          <div className="mb-1 flex items-center gap-1.5">
                            {a.status === 'failed' ? <Tag tone="danger">Not sent</Tag> : (
                              <>
                                <Tag tone="check">{a.status === 'approved' ? 'Sending' : 'Waiting for you'}</Tag>
                                {a.status === 'pending' && <a href="#/" className="text-xs font-medium text-ink underline decoration-edge underline-offset-2">Review</a>}
                              </>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap break-words text-ink">{a.payload?.body || a.summary}</p>
                          {a.status === 'failed' && <p className="mt-1 text-xs leading-snug text-muted">{a.result?.error || 'No reason was given.'}</p>}
                        </div>
                      ))}
                    </>
                  )}
                </div>

                <div className="space-y-2 border-t border-line px-3 py-3 sm:px-5">
                  {draft && draft.target !== incoming && (
                    <div className="text-sm text-muted">
                      A newer message arrived. Review it before replying.
                      <TextButton onClick={() => setDrafts((all) => ({ ...all, [selected]: { ...draft, target: incoming } }))}>Reply to latest message</TextButton>
                    </div>
                  )}
                  <TextArea
                    disabled={sending || activeThread.data?.thread_phone !== selected}
                    label="Message"
                    hint={asks ? <AsksFirstHint /> : undefined}
                    value={reply}
                    onChange={setReply}
                    rows={3}
                    placeholder="Write a message"
                  />
                  <Button variant="primary" disabled={sending || !reply.trim() || draft?.target !== incoming} onClick={sendReply}>
                    {sending ? 'Sending…' : asks ? 'Send for approval' : 'Send'}
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>
      </ListFrame>


      {composeOpen && (
        <Modal title="New WhatsApp message" onClose={() => setComposeOpen(false)}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const contact = (contacts.data?.items || contacts.data || []).find((c) => c.id === composeForm.contactId);
              const toPhone = (composeForm.phone || contact?.phone || '').trim();
              if (!toPhone || !composeForm.body.trim()) return;
              setSending(true);
              try {
                const res = await api.post('/api/whatsapp/reply', {
                  to_phone: toPhone,
                  body: composeForm.body.trim(),
                  contact_id: contact?.id || null,
                });
                saySent(res, 'Message sent.');
                setComposeOpen(false);
                setComposeForm({ contactId: '', phone: '', body: '' });
                threads.reload();
                setSelected(toPhone);
              } catch (err) {
                showToast(err?.message || 'Could not send your message.', { tone: 'danger' });
              } finally {
                setSending(false);
              }
            }}
          >
            <Field label="Contact">
              <Picker
                aria-label="Choose contact"
                value={composeForm.contactId}
                onChange={(e) => {
                  const id = e.target.value;
                  const c = (contacts.data?.items || contacts.data || []).find((x) => x.id === id);
                  setComposeForm((f) => ({ ...f, contactId: id, phone: c?.phone || f.phone }));
                }}
              >
                <option value="">Choose a contact (or enter number below)…</option>
                {(contacts.data?.items || contacts.data || []).filter((c) => c.phone).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>
                ))}
              </Picker>
            </Field>
            <Field label="Phone number">
              <Input
                type="tel"
                placeholder="+447..."
                value={composeForm.phone}
                onChange={(e) => setComposeForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </Field>
            <TextArea
              label="Message"
              rows={4}
              placeholder="Write your WhatsApp message…"
              value={composeForm.body}
              onChange={(body) => setComposeForm((f) => ({ ...f, body }))}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button onClick={() => setComposeOpen(false)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={sending || !composeForm.phone.trim() || !composeForm.body.trim()}>
                {sending ? 'Sending…' : asks ? 'Queue for approval' : 'Send'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

export default function WhatsappPage({ embedded,id }) {
  return (
    <RequireServer>
      <WhatsappInner embedded={embedded} phoneParam={id} />
    </RequireServer>
  );
}
