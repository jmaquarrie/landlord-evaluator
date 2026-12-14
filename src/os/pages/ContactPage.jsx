import { useState } from 'react';
import { Button, Card, Modal, Row, Select, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { AttachmentsPanel, ErrorNotice, Loading, PageHeader, RequireServer, formatCustom, useFieldDefs } from '../components.jsx';
import { dayMonth, initials } from '../format.js';
import { ContactModal } from './ContactsPage.jsx';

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
            {(defs.data || []).filter((d) => !d.archived).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, c.custom?.[d.key])} />)}
            <Row label="Added" value={dayMonth(c.created_at?.slice(0, 10))} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Works on" subtitle="Properties, projects, deals and entities this contact is involved with" actions={canWrite && <Button size="sm" onClick={() => setLinking(true)}>Link</Button>}>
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
          <AttachmentsPanel recordType="contact" recordId={c.id} canWrite={canWrite} title="Documents" />
          {session.isOwner && (
            <Card title="History" subtitle="Changes to this contact. Emails and calls are logged here from Phase 3.">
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
