import { useEffect, useMemo, useRef, useState } from 'react';
import { hashQuery } from '../../router.js';
import { Button, Card, Field, Modal, Notice, Select, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { dayAfter, expandMail } from '../../lib/engagement.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer, useFieldDefs } from '../components.jsx';
import { useSession } from '../session.jsx';

const root = '/api/engagement';
const link = 'text-sm font-medium text-teal underline';
const approval = (id) => '#/?approval=' + encodeURIComponent(id);

const inputClass =
  'h-9 w-full rounded-md border border-line bg-white px-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-teal focus:outline-none focus:ring-2 focus:ring-teal-soft';

const PRIMARY_TOKENS = [
  { key: 'first_name', label: 'first name', group: 'Contact' },
  { key: 'buy_box', label: 'buy box', group: 'Criteria' },
  { key: 'signature', label: 'signature', group: 'Email' },
  { key: 'full_name', label: 'full name', group: 'Contact' },
  { key: 'email', label: 'email', group: 'Contact' },
  { key: 'phone', label: 'phone', group: 'Contact' },
  { key: 'company', label: 'company', group: 'Contact' },
];

const EXTRA_CONTACT_TOKENS = [
  { key: 'kind', label: 'type', group: 'Contact' },
  { key: 'trades', label: 'trades', group: 'Contact' },
  { key: 'tags', label: 'tags', group: 'Contact' },
];

const RESERVED_KEYS = new Set([
  ...PRIMARY_TOKENS.map((t) => t.key),
  ...EXTRA_CONTACT_TOKENS.map((t) => t.key),
  'name',
]);

const MAX_VISIBLE_CHIPS = 10;

function slugifyKey(label) {
  return String(label || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1');
}

function agentLabel(agent, agents = []) {
  if (!agent) return '';
  const match = agents.find((a) => a.id === agent);
  if (match) return match.name ? `${match.icon || '✦'} ${match.name} · ${match.model}` : `${match.connectionLabel} · ${match.model}`;
  return agent.startsWith('workshop::') ? 'Saved agent' : agent.split('::').slice(1).join('::') || agent;
}

function renderDraftPreview(template, { contact, criteria, signature, autofillItems = [] }) {
  const base = expandMail(template, { contact: contact?.name, criteria, signature });
  const c = contact || {};
  const baseValues = {
    first_name: c.name?.trim().split(/\s+/)[0] || 'there',
    full_name: c.name || '',
    name: c.name || '',
    email: template.recipient || c.email || c.addresses?.[0] || '',
    phone: c.phone || '',
    company: c.company || '',
    kind: c.kind || '',
    trades: Array.isArray(c.trades) ? c.trades.join(', ') : '',
    tags: Array.isArray(c.tags) ? c.tags.join(', ') : '',
    buy_box: criteria || '',
    signature: signature || 'Many thanks',
  };
  for (const [k, v] of Object.entries(c.custom || {})) {
    const str = Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? '' : String(v);
    baseValues['custom.' + k] = str;
    if (!Object.hasOwn(baseValues, k)) baseValues[k] = str;
  }
  const values = { ...baseValues };
  for (const item of autofillItems) {
    if (!item?.key) continue;
    const raw = String(item.value ?? item.template ?? '');
    values[item.key] = raw.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (m, k) =>
      Object.hasOwn(baseValues, k) ? baseValues[k] : m,
    );
  }
  const replaceExtra = (s) =>
    String(s || '').replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (m, k) => (Object.hasOwn(values, k) ? values[k] : m));
  return {
    subject: replaceExtra(base.subject).replace(/[\r\n]/g, ' '),
    body: replaceExtra(base.body),
  };
}

function Composer({ data, agents, defaultAgent, autofillItems, onAutofillSaved, initial, close, saved }) {
  const { templates, criteria, contacts, signature, today } = data;
  const contactDefs = useFieldDefs('contact');
  const source = initial || {};
  const isEditing = Boolean(source._editing && source.id);
  const selected = contacts.find((c) => c.id === (source.contact_id || hashQuery().contact));
  const [form, set] = useState({
    contact_id: selected?.id || source.contact_id || '',
    recipient: source.recipient || selected?.addresses[0] || '',
    start_on: source.start_on || today,
    end_on: source.end_on || dayAfter(today, source.duration || 90),
    cadence: source.cadence || 14,
    name: source.name || '',
    subject: source.subject || '',
    body: source.body || '',
    agent: source.agent || '',
  });
  const [brief, describe] = useState('');
  const [busy, waiting] = useState('');
  const [error, fail] = useState(null);
  const [notice, tell] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreFilter, setMoreFilter] = useState('');
  const [editingAutofill, setEditingAutofill] = useState(false);

  const subjectRef = useRef(null);
  const bodyRef = useRef(null);
  const activeFieldRef = useRef('body');
  const selectionRef = useRef({
    subject: { start: 0, end: 0 },
    body: { start: 0, end: 0 },
  });
  const moreRef = useRef(null);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const onDown = (e) => {
      if (!moreRef.current?.contains(e.target)) setMoreOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const update = (patch) => set((v) => ({ ...v, ...patch }));
  const contact = contacts.find((c) => c.id === form.contact_id);
  const preview = renderDraftPreview(form, { contact, criteria, signature, autofillItems });
  const complete = form.name.trim() && form.subject.trim() && form.body.trim();
  const duration = Math.round((Date.parse(form.end_on) - Date.parse(form.start_on)) / 86400000);
  const count = duration >= 0 && form.cadence > 0 ? 1 + Math.floor(duration / form.cadence) : 0;

  const agentOptions = useMemo(() => {
    const defLabel = defaultAgent ? `Default (${agentLabel(defaultAgent, agents)})` : 'Default engagement agent';
    const opts = [
      { value: '', label: defLabel },
      ...agents.map((a) => ({
        value: a.id,
        label: a.name ? `${a.icon || '✦'} ${a.name} · ${a.model}` : `${a.connectionLabel} · ${a.model}`,
      })),
    ];
    if (form.agent && !agents.some((a) => a.id === form.agent)) {
      opts.splice(1, 0, { value: form.agent, label: `${agentLabel(form.agent, agents)} (saved)` });
    }
    return opts;
  }, [agents, defaultAgent, form.agent]);

  const customFieldTokens = useMemo(
    () =>
      (contactDefs.data || [])
        .filter((d) => !d.archived)
        .map((d) => ({ key: `custom.${d.key}`, label: d.label, group: 'Custom contact fields' })),
    [contactDefs.data],
  );

  const customAutofillTokens = useMemo(
    () =>
      (autofillItems || [])
        .filter((it) => it?.key)
        .map((it) => ({ key: it.key, label: it.label || it.key, group: 'Custom auto-fill', isCustom: true })),
    [autofillItems],
  );

  const { visibleChips, moreTokens } = useMemo(() => {
    const directPool = [...PRIMARY_TOKENS, ...customAutofillTokens];
    const visible = directPool.slice(0, MAX_VISIBLE_CHIPS);
    const visibleKeys = new Set(visible.map((t) => t.key));
    const all = [...PRIMARY_TOKENS, ...customAutofillTokens, ...EXTRA_CONTACT_TOKENS, ...customFieldTokens];
    const remaining = all.filter((t) => !visibleKeys.has(t.key));
    return { visibleChips: visible, moreTokens: remaining };
  }, [customAutofillTokens, customFieldTokens]);

  const filteredMore = useMemo(() => {
    const needle = moreFilter.trim().toLowerCase();
    if (!needle) return moreTokens;
    return moreTokens.filter(
      (t) => t.label.toLowerCase().includes(needle) || t.key.toLowerCase().includes(needle),
    );
  }, [moreTokens, moreFilter]);

  const recordSelection = (field, el) => {
    if (!el) return;
    activeFieldRef.current = field;
    if (typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      selectionRef.current[field] = { start: el.selectionStart, end: el.selectionEnd };
    }
  };

  const insertToken = (key) => {
    const target = activeFieldRef.current === 'subject' ? 'subject' : 'body';
    const el = target === 'subject' ? subjectRef.current : bodyRef.current;
    const current = form[target] || '';
    const savedPos = selectionRef.current[target];
    const hasLivePos =
      document.activeElement === el && typeof el?.selectionStart === 'number' && typeof el?.selectionEnd === 'number';
    const rawStart = hasLivePos
      ? el.selectionStart
      : typeof savedPos?.start === 'number'
        ? savedPos.start
        : typeof el?.selectionStart === 'number'
          ? el.selectionStart
          : current.length;
    const rawEnd = hasLivePos
      ? el.selectionEnd
      : typeof savedPos?.end === 'number'
        ? savedPos.end
        : typeof el?.selectionEnd === 'number'
          ? el.selectionEnd
          : rawStart;
    const start = Math.max(0, Math.min(rawStart, current.length));
    const end = Math.max(start, Math.min(rawEnd, current.length));
    const token = `{{${key}}}`;
    const nextValue = current.slice(0, start) + token + current.slice(end);
    const nextCursor = start + token.length;
    selectionRef.current[target] = { start: nextCursor, end: nextCursor };
    set((v) => ({ ...v, [target]: nextValue }));
    setMoreOpen(false);
    requestAnimationFrame(() => {
      const node = target === 'subject' ? subjectRef.current : bodyRef.current;
      if (!node) return;
      node.focus();
      try {
        node.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // Ignore if input type does not support selection range.
      }
    });
  };

  const use = (t) => {
    if (t)
      update({
        name: t.name,
        subject: t.subject,
        body: t.body,
        cadence: t.cadence,
        end_on: dayAfter(form.start_on, t.duration),
      });
  };

  async function run(which) {
    fail(null);
    waiting(which);
    tell('');
    try {
      if (which === 'ai') {
        update(await api.post(root + '/generate', { brief, agent: form.agent || undefined }));
        tell('Review and edit the suggested message before saving.');
      }
      if (which === 'template') {
        const t = await api.post(root + '/templates', { ...form, duration: Math.max(1, duration) });
        tell('Saved ' + t.name + ' to templates.');
        saved(null);
      }
      if (which === 'plan') {
        const payload = { ...form, agent: form.agent || null };
        const p = isEditing
          ? await api.patch(root + '/plans/' + source.id, { ...payload, revision: source.revision })
          : await api.post(root + '/plans', payload);
        saved(p, isEditing);
      }
    } catch (e) {
      fail(e);
    } finally {
      waiting('');
    }
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <Card
        title={isEditing ? 'Edit email workflow' : 'Email workflow'}
        actions={
          <Button size="sm" onClick={close} disabled={!!busy}>
            Cancel
          </Button>
        }
      >
        <div className="space-y-3">
          {!isEditing && (
            <Select
              label="Start from a template"
              value=""
              onChange={(id) => use(templates.find((t) => t.id === id))}
              options={[
                { value: '', label: 'Choose to replace the message…' },
                ...templates.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput
              label="Workflow name"
              maxLength={120}
              value={form.name}
              onChange={(name) => update({ name })}
              placeholder="Fortnightly listing check"
            />
            <Select
              label="Agent"
              value={form.agent}
              onChange={(agent) => update({ agent })}
              options={agentOptions}
            />
          </div>
          <Select
            label="Contact"
            value={form.contact_id}
            options={[
              { value: '', label: 'Choose a contact with an email address' },
              ...contacts.map((c) => ({ value: c.id, label: c.name + ' · ' + c.addresses[0] })),
            ]}
            onChange={(id) =>
              update({ contact_id: id, recipient: contacts.find((c) => c.id === id)?.addresses[0] || '' })
            }
          />
          {!contacts.length && (
            <a className={link} href="#/contacts">
              Add a contact with an email address
            </a>
          )}
          {contact?.addresses.length > 1 && (
            <Select
              label="Recipient"
              value={form.recipient}
              options={contact.addresses.map((a) => ({ value: a, label: a }))}
              onChange={(recipient) => update({ recipient })}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput
              type="date"
              label="First draft"
              value={form.start_on}
              onChange={(start_on) => update({ start_on })}
            />
            <TextInput
              type="date"
              label="End date"
              value={form.end_on}
              min={form.start_on}
              onChange={(end_on) => update({ end_on })}
            />
            <TextInput
              type="number"
              label="Every (days)"
              min={1}
              max={3650}
              value={form.cadence}
              onChange={(cadence) => update({ cadence })}
            />
          </div>
          <details className="rounded-lg border border-line p-3">
            <summary className="cursor-pointer text-sm font-medium">Draft a template with AI</summary>
            <div className="mt-3 space-y-2">
              <TextArea
                label="What should the email ask for?"
                value={brief}
                onChange={describe}
                rows={2}
                maxLength={1500}
              />
              <p className="text-xs text-muted">
                The selected engagement agent (or default) receives this brief, your search areas and price ceiling.
                Keep contact details out of the brief.
              </p>
              <Button disabled={!!busy || !brief.trim()} onClick={() => run('ai')}>
                {busy === 'ai' ? 'Drafting…' : 'Generate template'}
              </Button>
            </div>
          </details>

          <Field label="Subject">
            {(id) => (
              <input
                id={id}
                ref={subjectRef}
                className={inputClass}
                value={form.subject ?? ''}
                maxLength={200}
                onFocus={(e) => recordSelection('subject', e.currentTarget)}
                onClick={(e) => recordSelection('subject', e.currentTarget)}
                onKeyUp={(e) => recordSelection('subject', e.currentTarget)}
                onSelect={(e) => recordSelection('subject', e.currentTarget)}
                onBlur={(e) => recordSelection('subject', e.currentTarget)}
                onChange={(e) => {
                  recordSelection('subject', e.currentTarget);
                  update({ subject: e.target.value });
                }}
              />
            )}
          </Field>

          <Field label="Message">
            {(id) => (
              <textarea
                id={id}
                ref={bodyRef}
                rows={7}
                maxLength={12000}
                className={cx(inputClass, 'h-auto py-2')}
                value={form.body ?? ''}
                onFocus={(e) => recordSelection('body', e.currentTarget)}
                onClick={(e) => recordSelection('body', e.currentTarget)}
                onKeyUp={(e) => recordSelection('body', e.currentTarget)}
                onSelect={(e) => recordSelection('body', e.currentTarget)}
                onBlur={(e) => recordSelection('body', e.currentTarget)}
                onChange={(e) => {
                  recordSelection('body', e.currentTarget);
                  update({ body: e.target.value });
                }}
              />
            )}
          </Field>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {visibleChips.map((t) => (
                <Button
                  size="sm"
                  key={t.key}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertToken(t.key)}
                  title={`Insert {{${t.key}}} at cursor`}
                >
                  + {t.label}
                </Button>
              ))}
              <div ref={moreRef} className="relative inline-block">
                <Button
                  size="sm"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setMoreOpen((o) => !o);
                    setMoreFilter('');
                  }}
                >
                  More ▾
                </Button>
                {moreOpen && (
                  <div
                    role="menu"
                    className="absolute left-0 top-full z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-2 shadow-xl"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="search"
                      value={moreFilter}
                      onChange={(e) => setMoreFilter(e.target.value)}
                      placeholder="Filter properties…"
                      aria-label="Filter auto-fill properties"
                      className="mb-1.5 h-8 w-full rounded-md border border-line bg-paper/60 px-2.5 text-xs focus:border-teal focus:outline-none"
                    />
                    <div className="max-h-60 overflow-y-auto">
                      {filteredMore.length === 0 ? (
                        <p className="px-2 py-2 text-xs text-muted">No matching properties.</p>
                      ) : (
                        filteredMore.map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            role="menuitem"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => insertToken(t.key)}
                            className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-paper"
                          >
                            <span className="truncate font-medium text-ink">{t.label}</span>
                            <span className="shrink-0 font-mono text-[11px] text-muted">{`{{${t.key}}}`}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="text-teal"
                onClick={() => setEditingAutofill(true)}
              >
                + Add new
              </Button>
            </div>
            <p className="text-xs text-muted">
              Click inside Subject or Message, then click a token to insert at the cursor.
            </p>
          </div>
        </div>
      </Card>

      <div className="space-y-3 xl:sticky xl:top-4">
        <Card title="Draft preview" subtitle={form.recipient || 'Choose the recipient'}>
          <div className="break-words rounded-lg bg-paper p-4 text-sm">
            <h3 className="font-semibold">{preview.subject || 'No subject yet'}</h3>
            <p className="mt-3 whitespace-pre-wrap">{preview.body || 'Write your message or choose a template.'}</p>
          </div>
          <p className="mt-3 text-xs text-muted">
            Each new draft uses your latest{' '}
            <a className="underline" href="#/buy-box" target="_blank" rel="noreferrer">
              buy box
            </a>{' '}
            areas and maximum price. Your return targets stay private.
          </p>
          <p className="mt-3 text-sm">
            {count
              ? 'Up to ' + count + ' drafts · every ' + form.cadence + ' day' + (Number(form.cadence) === 1 ? '' : 's')
              : 'Check dates and frequency'}
          </p>
          <p className="mt-2 text-xs text-muted">
            Approve each message on Today for delivery by {data.sendVia}. Dates use UK time. Missed drafts are skipped.
          </p>
          <ErrorNotice error={error} />
          {notice && <Notice tone="success">{notice}</Notice>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              disabled={!!busy || !complete || !form.recipient || !count}
              variant="primary"
              onClick={() => run('plan')}
            >
              {busy === 'plan' ? 'Saving…' : isEditing ? 'Save changes' : 'Start workflow'}
            </Button>
            <Button disabled={!!busy || !complete || !count} onClick={() => run('template')}>
              Save as template
            </Button>
          </div>
        </Card>
      </div>

      {editingAutofill && (
        <AutofillEditorModal
          items={autofillItems}
          onClose={() => setEditingAutofill(false)}
          onSaved={(nextItems) => onAutofillSaved(nextItems)}
        />
      )}
    </div>
  );
}

function AutofillEditorModal({ items, onClose, onSaved }) {
  const [list, setList] = useState(() => (Array.isArray(items) ? items : []));
  const [editIndex, setEditIndex] = useState(null);
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const resetForm = () => {
    setEditIndex(null);
    setLabel('');
    setKey('');
    setKeyTouched(false);
    setValue('');
    setError(null);
  };

  const startEdit = (idx) => {
    const it = list[idx];
    setEditIndex(idx);
    setLabel(it.label || it.key || '');
    setKey(it.key || '');
    setKeyTouched(true);
    setValue(it.value ?? it.template ?? '');
    setError(null);
  };

  const persist = async (nextList) => {
    setBusy(true);
    setError(null);
    try {
      await api.put('/api/config/settings/engagement_autofill', { value: nextList });
      setList(nextList);
      onSaved(nextItemsCopy(nextList));
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const nextItemsCopy = (arr) => arr.map((x) => ({ ...x }));

  const saveItem = async (e) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const cleanKey = (key.trim() || slugifyKey(cleanLabel)).toLowerCase();
    if (!cleanLabel) {
      setError(new Error('Enter a label for this auto-fill item.'));
      return;
    }
    if (!/^[a-z_][a-z0-9_]*$/.test(cleanKey)) {
      setError(new Error('Key must use lowercase letters, numbers and underscores only (e.g. calendly_link).'));
      return;
    }
    if (RESERVED_KEYS.has(cleanKey)) {
      setError(new Error(`"${cleanKey}" is a built-in token. Choose another key.`));
      return;
    }
    const duplicate = list.findIndex((it, i) => it.key === cleanKey && i !== editIndex);
    if (duplicate >= 0) {
      setError(new Error(`A custom auto-fill item with key "${cleanKey}" already exists.`));
      return;
    }
    const entry = { key: cleanKey, label: cleanLabel, value };
    const nextList =
      editIndex === null ? [...list, entry] : list.map((it, i) => (i === editIndex ? entry : it));
    if (await persist(nextList)) resetForm();
  };

  const removeItem = async (idx) => {
    const nextList = list.filter((_, i) => i !== idx);
    if (await persist(nextList) && editIndex === idx) resetForm();
  };

  return (
    <Modal
      open
      wide
      title="Auto-fill item editor"
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <form onSubmit={saveItem} className="space-y-3 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">
              {editIndex === null ? 'New auto-fill token' : 'Edit auto-fill token'}
            </h3>
            {editIndex !== null && (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                Cancel edit
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput
              label="Label"
              placeholder="e.g. Calendly link"
              value={label}
              onChange={(v) => {
                setLabel(v);
                if (!keyTouched && editIndex === null) setKey(slugifyKey(v));
              }}
            />
            <TextInput
              label="Token key"
              hint="Inserted as {{key}}"
              placeholder="e.g. calendly_link"
              value={key}
              onChange={(v) => {
                setKeyTouched(true);
                setKey(v.replace(/\s+/g, '_').toLowerCase());
              }}
            />
          </div>
          <TextArea
            label="Value or template"
            rows={3}
            placeholder="Text to insert when drafting (supports {{first_name}}, {{buy_box}}, etc.)"
            value={value}
            onChange={setValue}
          />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving…' : editIndex === null ? 'Add auto-fill item' : 'Update item'}
            </Button>
          </div>
        </form>

        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            Saved custom tokens ({list.length})
          </h3>
          {list.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line p-4 text-center text-sm text-muted">
              No custom auto-fill items yet. Add snippets like booking links, phone intros or company bios above.
            </p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {list.map((it, idx) => (
                <li key={it.key} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{it.label || it.key}</span>
                      <code className="rounded bg-paper px-1.5 py-0.5 text-xs text-teal">{`{{${it.key}}}`}</code>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">
                      {it.value ?? it.template ?? ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => startEdit(idx)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-700 hover:bg-rose-50"
                      disabled={busy}
                      onClick={() => removeItem(idx)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Engagement() {
  const { syncNow } = useStore();
  const data = useLoad(async () => {
    await syncNow(false);
    return api.get(root);
  }, 'engagement');
  const agentsRes = useLoad(() => api.get('/api/hermes/agents').catch(() => ({ agents: [] })), 'engagement-agents');
  const settingsRes = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'engagement-settings');
  const [edit, show] = useState(hashQuery().contact ? {} : null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState(null);
  const [msg, tell] = useState('');
  const [review, select] = useState('');
  const [autofillOverride, setAutofillOverride] = useState(null);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;

  const { plans, templates, schedulerEnabled, today } = data.data;
  const agents = agentsRes.data?.agents || [];
  const defaultAgent =
    data.data.defaultAgent ||
    settingsRes.data?.agent_defaults?.engagement ||
    settingsRes.data?.hermes_chat?.agent ||
    '';
  const autofillItems =
    autofillOverride ??
    (Array.isArray(settingsRes.data?.engagement_autofill)
      ? settingsRes.data.engagement_autofill
      : data.data.autofill || []);

  const start = (t) => {
    show(t);
    tell('');
    select('');
    fail(null);
    window.scrollTo(0, 0);
  };
  const act = async (fn) => {
    setBusy(true);
    fail(null);
    tell('');
    select('');
    try {
      await fn();
      data.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const prepare = async (p) => {
    const result = await api.post(root + '/plans/' + p.id + '/prepare', {});
    if (result.approval) {
      tell('Draft ready for approval.');
      select(result.approval.id);
      window.dispatchEvent(new Event('nectar:approvals'));
    } else tell('No new draft due. Check the workflow and last delivery.');
  };
  const change = async (p, status) => {
    if (
      status === 'removed' &&
      !(await confirmDialog({
        title: 'Remove workflow',
        message: 'Remove this workflow and withdraw its pending draft? Already approved messages can still be delivered.',
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        danger: true,
      }))
    )
      return;
    act(() => api.patch(root + '/plans/' + p.id, { status, revision: p.revision }));
  };
  const changeAgent = (p, agent) => {
    act(() => api.patch(root + '/plans/' + p.id, { agent: agent || null, revision: p.revision }));
  };
  const saved = (p, wasEdit = false) => {
    if (!p) {
      data.reload();
      return;
    }
    show(null);
    if (wasEdit) {
      tell('Workflow updated.');
      data.reload();
      return;
    }
    if (p.next_on <= today) act(() => prepare(p));
    else {
      tell('Workflow scheduled for ' + p.next_on + '.');
      data.reload();
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Engagement"
        subtitle="Keep in touch with your contacts"
        actions={
          !edit && (
            <>
              <Button onClick={data.reload}>Refresh</Button>
              <Button onClick={() => start({})} variant="primary">
                + New workflow
              </Button>
            </>
          )
        }
      />
      <ErrorNotice error={error || data.error} onRetry={data.reload} />
      {msg && (
        <Notice tone="success">
          {msg}{' '}
          {review && (
            <a className={link} href={approval(review)}>
              Review on Today
            </a>
          )}
        </Notice>
      )}
      {!schedulerEnabled && (
        <Notice tone="warning">Automatic preparation is off. Use Prepare draft when a workflow is due.</Notice>
      )}
      {edit ? (
        <Composer
          data={data.data}
          agents={agents}
          defaultAgent={defaultAgent}
          autofillItems={autofillItems}
          onAutofillSaved={(next) => {
            setAutofillOverride(next);
            settingsRes.reload();
          }}
          initial={edit}
          close={() => show(null)}
          saved={saved}
        />
      ) : (
        <>
          <Card title="Workflows" subtitle="Each email needs your approval. Pausing withdraws pending drafts.">
            {!plans.length ? (
              <p className="text-sm text-muted">Choose a template below or start with a blank email.</p>
            ) : (
              <ul className="divide-y divide-line">
                {plans.map((p) => {
                  const rowAgents =
                    p.agent && !agents.some((a) => a.id === p.agent)
                      ? [{ id: p.agent, name: agentLabel(p.agent, agents), model: 'saved' }, ...agents]
                      : agents;
                  return (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                      <div className="min-w-0 space-y-1 break-words">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold">{p.name}</h3>
                          <Tag tone={p.status === 'active' ? 'success' : 'neutral'}>{p.status}</Tag>
                        </div>
                        <div>
                          {p.contact ? (
                            <a className={link} href={'#/contact/' + encodeURIComponent(p.contact_id)}>
                              {p.contact}
                            </a>
                          ) : (
                            'Unavailable contact'
                          )}{' '}
                          · <span className="text-sm text-muted">{p.recipient}</span>
                        </div>
                        <p className="text-xs text-muted">
                          {p.start_on} – {p.end_on} · every {p.cadence} days{' '}
                          {p.next_on && p.status === 'active' && ' · Next ' + p.next_on}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <label className="text-xs text-muted" htmlFor={`plan-agent-${p.id}`}>
                            Agent
                          </label>
                          <select
                            id={`plan-agent-${p.id}`}
                            aria-label={`Agent for ${p.name}`}
                            disabled={busy}
                            value={p.agent || ''}
                            onChange={(e) => changeAgent(p, e.target.value)}
                            className="h-7 max-w-[260px] rounded-md border border-line bg-white px-2 text-xs text-ink focus:border-teal focus:outline-none"
                          >
                            <option value="">
                              {defaultAgent ? `Default (${agentLabel(defaultAgent, agents)})` : 'Default engagement agent'}
                            </option>
                            {rowAgents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name ? `${a.icon || '✦'} ${a.name} · ${a.model}` : `${a.connectionLabel} · ${a.model}`}
                              </option>
                            ))}
                          </select>
                        </div>
                        {p.delivery && (
                          <p className="text-sm">
                            Last draft · {p.delivery}{' '}
                            {p.delivery === 'pending' && (
                              <a className={link} href={approval(p.last_approval_id)}>
                                Review draft
                              </a>
                            )}
                          </p>
                        )}
                        {p.issue && <p className="text-sm text-rose-700">{p.issue}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {p.status === 'active' && p.next_on <= today && !['pending', 'approved'].includes(p.delivery) && (
                          <Button disabled={busy} size="sm" onClick={() => act(() => prepare(p))}>
                            Prepare draft
                          </Button>
                        )}
                        {p.status !== 'finished' && (
                          <Button
                            size="sm"
                            disabled={busy || (p.status === 'paused' && p.end_on < today)}
                            onClick={() => change(p, p.status === 'paused' ? 'active' : 'paused')}
                          >
                            {p.status === 'active' ? 'Pause' : 'Resume'}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            start({
                              ...p,
                              _editing: true,
                              duration: Math.round((Date.parse(p.end_on) - Date.parse(p.start_on)) / 86400000),
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            const { id: _id, revision: _rev, status: _st, last_approval_id: _aid, delivery: _del, issue: _iss, ...rest } = p;
                            start({
                              ...rest,
                              duration: Math.round((Date.parse(p.end_on) - Date.parse(p.start_on)) / 86400000),
                            });
                          }}
                        >
                          Duplicate
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(p, 'removed')}>
                          Remove
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <h2 className="font-display text-xl font-semibold">Templates</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {templates.map((t) => (
              <Card key={t.id} title={t.name} subtitle={'Every ' + t.cadence + ' days · ' + t.duration + ' days'}>
                <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted">{t.body}</p>
                <div className="mt-3 flex gap-2">
                  <Button onClick={() => start(t)}>Use template</Button>
                  <Button
                    disabled={busy}
                    variant="ghost"
                    onClick={async () => {
                      if (!(await confirmDialog({
                        title: 'Delete template',
                        message: 'Delete this template? Existing workflows keep their own copies.',
                        confirmLabel: 'Delete',
                        cancelLabel: 'Cancel',
                        danger: true,
                      }))) return;
                      act(() => api.del(root + '/templates/' + t.id));
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default function EngagementPage() {
  const session = useSession();
  return (
    <RequireServer title="Engagement">
      {session.isOwner ? <Engagement /> : <Notice>Only the owner can manage email workflows.</Notice>}
    </RequireServer>
  );
}
