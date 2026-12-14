import { useState } from 'react';
import { Button, Card, Modal, Row, Select, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { AttachmentsPanel, ErrorNotice, Loading, PageHeader, RequireServer, formatCustom, useFieldDefs } from '../components.jsx';
import { dayMonth, initials } from '../format.js';
import { ContactModal } from './ContactsPage.jsx';
import { AllFieldsModal } from './ContactFields.jsx';

// Records a contact can be linked to, and how to list them.
const LINKABLE = {
  property: { path: 'properties', label: 'Property', href: (id) => `#/property/${id}` },
  project: { path: 'projects', label: 'Project', href: (id) => `#/project/${id}` },
  deal: { path: 'deals', label: 'Deal', href: (id) => `#/deal/${id}`, name: (r) => r.data?.address || r.data?.title || r.id },
  entity: { path: 'entities', label: 'Entity', href: (id) => `#/entity/${id}` },
};

export default function ContactPage({ id }) {
  return (
    <RequireServer title="Contact">
      <Contact id={id} />
    </RequireServer>
  );
}

function Contact({ id }) {
  const session = useSession();
  const contact = useLoad(() => api.get(`/api/contacts/${id}`), id);
  const defs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const links = useLoad(() => api.get('/api/record-links', { contact_id: id }), id);
  const history = useLoad(() => (session.isOwner ? api.get('/api/audit', { record_type: 'contacts', record_id: id, limit: 20 }) : Promise.resolve([])), id);
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [allFields, setAllFields] = useState(false);
  const canWrite = session.isOwner || session.me?.write?.length > 0;

  if (contact.loading) return <Loading />;
  if (contact.error) return <ErrorNotice error={contact.error} />;
  const c = contact.data;
  const removeLink = async (l) => {
    await api.del(`/api/record-links/${l.id}`);
    links.reload();
  };
  return (
    <>
      <a href="#/contacts" className="text-sm text-muted hover:text-ink">← Contacts</a>
      <PageHeader
        title={<span className="inline-flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-soft text-base font-bold text-teal">{initials(c.name)}</span>{c.name}{c.core_team && <span className="text-2xl" title="Core team">★</span>}</span>}
        subtitle={[c.kind, c.company].filter(Boolean).join(' · ')}
        switcher={false}
        actions={canWrite && <Button onClick={() => setEditing(true)}>Edit</Button>}
      />
      <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card title="Details">
            <Row label="Email" value={c.email ? <a className="text-teal underline" href={`mailto:${c.email}`}>{c.email}</a> : '—'} />
            <Row label="Phone" value={c.phone ? <a className="text-teal underline" href={`tel:${c.phone}`}>{c.phone}</a> : '—'} />
            <Row label="Trades" value={c.trades?.length ? <span className="flex flex-wrap justify-end gap-1">{c.trades.map((t) => <Tag key={t} tone="warning">{t}</Tag>)}</span> : '—'} />
            <Row label="Tags" value={c.tags?.length ? <span className="flex flex-wrap justify-end gap-1">{c.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—'} />
            {(defs.data || []).filter((d) => !d.archived && d.starred).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, c.custom?.[d.key])} />)}
            <Row label="Follow up" value={c.next_follow_up_on ? `On ${dayMonth(c.next_follow_up_on)}` : c.follow_up_days ? `Every ${c.follow_up_days} days` : 'Cadence for the type'} />
            <Row label="Added" value={dayMonth(c.created_at?.slice(0, 10))} />
            <button type="button" onClick={() => setAllFields(true)} className="mt-3 text-sm font-medium text-teal hover:underline">Edit custom fields</button>
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Works on" subtitle="Where they're involved" actions={canWrite && <Button size="sm" onClick={() => setLinking(true)}>Link</Button>}>
            <ErrorNotice error={links.error} />
            {(links.data || []).length === 0 ? <p className="text-sm text-muted">Not linked to anything yet.</p> : (
              <ul className="divide-y divide-line">
                {links.data.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 py-2 text-sm">
                    <Tag>{LINKABLE[l.record_type]?.label ?? l.record_type}</Tag>
                    <LinkedName link={l} />
                    {l.role && <span className="text-muted">as {l.role}</span>}
                    {canWrite && <button type="button" onClick={() => removeLink(l)} className="ml-auto text-xs text-muted underline">Remove</button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Timeline contactId={c.id} canWrite={canWrite} kinds={lists.data?.activity_kinds} onLogged={contact.reload} />
          <AttachmentsPanel recordType="contact" recordId={c.id} canWrite={canWrite} title="Documents" />
          {session.isOwner && (
            <Card title="Change history" subtitle="Edits to this contact's details">
              {(history.data || []).map((h) => (
                <div key={h.id} className="flex justify-between border-t border-line py-2 text-sm first:border-t-0">
                  <span>{h.action === 'create' ? 'Added' : h.action === 'update' ? 'Updated' : h.action} by {h.actor}</span>
                  <span className="text-muted">{new Date(h.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                </div>
              ))}
            </Card>
          )}
        </div>
      </div>
      {editing && <ContactModal contact={c} lists={lists.data} defs={(defs.data || []).filter((d) => !d.archived)} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); contact.reload(); }} />}
      {allFields && <AllFieldsModal contact={c} canWrite={canWrite} onClose={() => { setAllFields(false); defs.reload(); }} onSaved={() => { contact.reload(); defs.reload(); }} />}
      {linking && <LinkModal contactId={c.id} onClose={() => setLinking(false)} onSaved={() => { setLinking(false); links.reload(); }} />}
    </>
  );
}

function LinkedName({ link }) {
  const def = LINKABLE[link.record_type];
  const rec = useLoad(() => (def ? api.get(`/api/${def.path}/${link.record_id}`) : Promise.resolve(null)), link.record_id);
  const name = rec.data ? (def.name ? def.name(rec.data) : rec.data.name) : rec.error ? '(no access)' : '…';
  return def ? <a className="font-medium text-teal hover:underline" href={def.href(link.record_id)}>{name}</a> : <span>{link.record_id}</span>;
}

function LinkModal({ contactId, onClose, onSaved }) {
  const [type, setType] = useState('property');
  const def = LINKABLE[type];
  const options = useLoad(() => api.get(`/api/${def.path}`, { limit: 1000 }), type);
  const [recordId, setRecordId] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api.post('/api/record-links', { contact_id: contactId, record_type: type, record_id: recordId, role: role || null });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open title="Link to a record" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!recordId} onClick={save}>Link</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error || options.error} />
        <Select label="Type" value={type} onChange={(v) => { setType(v); setRecordId(''); }} options={Object.entries(LINKABLE).map(([k, v]) => ({ value: k, label: v.label }))} />
        <Select label={def.label} value={recordId} onChange={setRecordId}
          options={[{ value: '', label: 'Choose…' }, ...(options.data || []).map((r) => ({ value: r.id, label: def.name ? def.name(r) : r.name }))]} />
        <Select label="Role" value={role} onChange={setRole}
          options={[{ value: '', label: '—' }, ...['Selling agent', 'Letting agent', 'Builder', 'Electrician', 'Plumber', 'Gas Safe engineer', 'Solicitor', 'Broker', 'Surveyor', 'Accountant', 'Vendor', 'JV partner'].map((r) => ({ value: r, label: r }))]} />
      </div>
    </Modal>
  );
}

const KIND_ICON = { call: '☎', email: '✉', meeting: '◎', viewing: '⌂', offer: '£', message: '✎', note: '•' };

/** Calls, emails, meetings, viewings and notes, newest first, with a quick log form. */
function Timeline({ contactId, canWrite, kinds, onLogged }) {
  const list = useLoad(() => api.get('/api/contact-activities', { contact_id: contactId, sort: 'happened_at', dir: 'desc', limit: 100 }), contactId);
  const [form, setForm] = useState({ kind: 'call', summary: '', direction: 'out', next: '' });
  const [error, setError] = useState(null);
  const log = async () => {
    if (!form.summary.trim()) return;
    setError(null);
    try {
      await api.post('/api/contact-activities', { contact_id: contactId, kind: form.kind, summary: form.summary.trim(), direction: ['note'].includes(form.kind) ? null : form.direction });
      // Logging a contact clears a one-off follow-up date unless a new one is given.
      await api.patch(`/api/contacts/${contactId}`, { next_follow_up_on: form.next || null });
      setForm((f) => ({ ...f, summary: '', next: '' }));
      list.reload();
      onLogged?.();
    } catch (e) {
      setError(e);
    }
  };
  const remove = async (a) => {
    await api.del(`/api/contact-activities/${a.id}`);
    list.reload();
  };
  return (
    <Card title="Timeline" subtitle="Calls, emails and meetings">
      {canWrite && (
        <div className="mb-4 space-y-2 rounded-xl bg-paper p-3">
          <ErrorNotice error={error} />
          <div className="flex flex-wrap gap-2">
            <select aria-label="Kind" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {(kinds || Object.keys(KIND_ICON)).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
            </select>
            {form.kind !== 'note' && (
              <select aria-label="Direction" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}>
                <option value="out">I contacted them</option>
                <option value="in">They contacted me</option>
              </select>
            )}
            <label className="flex items-center gap-1 text-xs text-muted">Next follow-up
              <input type="date" className="h-9 rounded-lg border border-line bg-white px-2 text-sm text-ink" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
            </label>
          </div>
          <div className="flex gap-2">
            <input aria-label="What happened" placeholder="What happened?" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-white px-3 text-sm" value={form.summary}
              onChange={(e) => setForm({ ...form, summary: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && log()} />
            <Button variant="primary" onClick={log} disabled={!form.summary.trim()}>Log</Button>
          </div>
        </div>
      )}
      <ErrorNotice error={list.error} onRetry={list.reload} />
      {(list.data || []).length === 0 ? <p className="text-sm text-muted">Nothing logged yet.</p> : (
        <ol className="space-y-3">
          {list.data.map((a) => (
            <li key={a.id} className="flex gap-3 text-sm">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-soft text-teal" aria-hidden="true">{KIND_ICON[a.kind] || '•'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{a.kind[0].toUpperCase() + a.kind.slice(1)}{a.direction === 'in' ? ', from them' : a.direction === 'out' ? ', by me' : ''}</span>
                  <span className="text-xs text-muted">{new Date(a.happened_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  {canWrite && <button type="button" className="ml-auto text-xs text-muted underline" onClick={() => remove(a)}>Remove</button>}
                </div>
                <p className="whitespace-pre-wrap text-ink">{a.summary}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
