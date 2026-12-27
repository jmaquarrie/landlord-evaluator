// Property › Attached: the people, projects, deals, events and recipes joined to a property, in one list (F-582).
import { useState } from 'react';
import { Button, Card, Heading, IconButton, Modal, Select, Tag } from '../../components/ui.jsx';
import { stored } from '../../lib/format.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';

const ROLES = ['Letting agent', 'Builder', 'Electrician', 'Plumber', 'Gas Safe engineer', 'Solicitor', 'Broker', 'Surveyor', 'Accountant', 'Selling agent', 'Vendor'];

export default function LinkedRecords({ p, canWrite }) {
  const session = useSession();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);
  const may = { people: session.can('contacts'), projects: session.can('work'), deals: session.isOwner && session.can('deals'), events: session.can('calendar') && session.isOwner, recipes: session.isOwner && session.can('recipes') };
  const all = useLoad(async () => {
    const ask = (on, path, query) => (on ? api.get(path, query) : Promise.resolve([]));
    const [links, projects, deals, events, recipes, contacts] = await Promise.all([
      ask(may.people, '/api/record-links', { record_type: 'property', record_id: p.id }),
      ask(may.projects, '/api/projects', { property_id: p.id }),
      ask(may.deals, '/api/deals', { property_id: p.id }),
      ask(may.events, '/api/viewings', { property_id: p.id, sort: 'scheduled_for', dir: 'desc', limit: 20 }),
      ask(may.recipes, '/api/recipes', { attached_record_type: 'property', attached_record_id: p.id }),
      ask(may.people, '/api/contacts', { limit: 5000, sort: 'name' }),
    ]);
    return { links, projects, deals, events, recipes, contacts };
  }, `linked-${p.id}`);
  if (all.error) return <ErrorNotice error={all.error} onRetry={all.reload} />;
  if (!all.data) return <Loading />;
  const { links, projects, deals, events, recipes, contacts } = all.data;
  const named = new Map(contacts.map((c) => [c.id, c]));
  const unlink = async (id) => {
    setError(null);
    try { await api.del(`/api/record-links/${id}`); all.reload(); } catch (e) { setError(e); }
  };
  const agent = p.letting_agent_id && !links.some((l) => l.contact_id === p.letting_agent_id) && named.get(p.letting_agent_id);
  const groups = [
    { label: 'People', rows: [
      ...(agent ? [{ id: 'agent', name: agent.company || agent.name, href: `#/contact/${agent.id}`, note: 'Letting agent' }] : []),
      ...links.map((l) => ({ id: l.id, name: named.get(l.contact_id)?.name || 'Contact', href: `#/contact/${l.contact_id}`, note: l.role, remove: () => unlink(l.id) })),
    ] },
    { label: 'Projects', rows: projects.map((x) => ({ id: x.id, name: x.name, href: `#/project/${encodeURIComponent(x.id)}`, note: x.stage && stored(x.stage) })) },
    { label: 'Deals', rows: deals.map((x) => ({ id: x.id, name: x.data?.address || 'Deal', href: `#/deal/${encodeURIComponent(x.id)}`, note: x.stage })) },
    { label: 'Calendar', rows: events.map((x) => ({ id: x.id, name: x.title, href: `#/viewings/${encodeURIComponent(x.id)}`, note: dayMonth(x.scheduled_for) })) },
    { label: 'Recipes', rows: recipes.map((x) => ({ id: x.id, name: x.name, href: `#/recipes/${encodeURIComponent(x.id)}`, note: x.is_one_shot ? 'One-shot' : null })) },
  ].filter((g) => g.rows.length);
  return (
    <Card title="Linked records" actions={canWrite && may.people && <Button size="sm" onClick={() => setAdding(true)}>Add contact</Button>}>
      <ErrorNotice error={error} />
      {!groups.length && <p className="text-sm text-muted">Nothing is linked to this property yet.</p>}
      <div className="grid gap-x-6 gap-y-3 md:grid-cols-2">
        {groups.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <Heading size="label">{g.label} ({g.rows.length})</Heading>
            <ul className="divide-y divide-line">
              {g.rows.map((r) => (
                <li key={r.id} className="flex min-h-[40px] items-center gap-2 py-1 text-sm">
                  <a href={r.href} className="min-w-0 flex-1 truncate font-medium text-ink hover:text-brand hover:underline">{r.name}</a>
                  {r.note && <Tag>{r.note}</Tag>}
                  {r.remove && canWrite && <IconButton icon="close" label={`Unlink ${r.name}`} onClick={r.remove} />}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {adding && <AddContact p={p} contacts={contacts.filter((c) => !links.some((l) => l.contact_id === c.id))} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); all.reload(); }} />}
    </Card>
  );
}

function AddContact({ p, contacts, onClose, onSaved }) {
  const [form, setForm] = useState({ contact_id: '', role: '' });
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api.post('/api/record-links', { contact_id: form.contact_id, record_type: 'property', record_id: p.id, role: form.role || null });
      toastSaved();
      onSaved();
    } catch (e) { setError(e); }
  };
  return (
    <Modal open title="Add contact" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!form.contact_id} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Select label="Contact" value={form.contact_id} onChange={(contact_id) => setForm({ ...form, contact_id })} options={[{ value: '', label: 'Choose…' }, ...contacts.map((c) => ({ value: c.id, label: [c.name, c.company].filter(Boolean).join(', ') }))]} />
        <Select label="Role" value={form.role} onChange={(role) => setForm({ ...form, role })} options={[{ value: '', label: '—' }, ...ROLES.map((r) => ({ value: r, label: r }))]} />
      </div>
    </Modal>
  );
}
