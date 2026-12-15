// CRM table, HubSpot style: choose columns (custom fields included), sort, filter by trade,
// star the core team, save views, act on many rows at once.
import { useMemo, useState } from 'react';
import { Button, Card, Modal, Select, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, ErrorNotice, Loading, PageHeader, RequireServer, formatCustom, useContextMenu, useFieldDefs } from '../components.jsx';
import { dayMonth, initials } from '../format.js';

const VIEWS_KEY = 'property-os:contact-views';
const PROFESSIONALS = ['Solicitor', 'Broker', 'Accountant', 'Surveyor', 'Lender'];

const BUILT_IN_COLUMNS = [
  { key: 'kind', label: 'Type' },
  { key: 'trades', label: 'Trades' },
  { key: 'company', label: 'Company' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'tags', label: 'Tags' },
  { key: 'updated_at', label: 'Last updated' },
  { key: 'created_at', label: 'Added' },
];
const DEFAULT_VIEW = { name: 'All', columns: ['kind', 'trades', 'company', 'phone', 'updated_at'], sort: 'name', dir: 'asc', filter: {} };
const PRESET_VIEWS = [
  DEFAULT_VIEW,
  { ...DEFAULT_VIEW, name: 'Core team', filter: { core: true } },
  { ...DEFAULT_VIEW, name: 'Trades', filter: { kinds: ['Tradesperson'] } },
  { ...DEFAULT_VIEW, name: 'Professionals', filter: { kinds: PROFESSIONALS } },
  { ...DEFAULT_VIEW, name: 'Estate agents', filter: { kinds: ['Estate agent', 'Letting agent'] } },
];

const KIND_TONE = {
  'Estate agent': 'bg-teal-soft text-teal',
  'Letting agent': 'bg-sky-50 text-sky-800',
  Tradesperson: 'bg-orange-50 text-orange-800',
  'JV partner': 'bg-violet-50 text-violet-800',
};

function loadViews() {
  try {
    return JSON.parse(localStorage.getItem(VIEWS_KEY) || '[]');
  } catch {
    return [];
  }
}

export default function ContactsPage() {
  return (
    <RequireServer title="Contacts">
      <Contacts />
    </RequireServer>
  );
}

function Contacts() {
  const session = useSession();
  const contacts = useLoad(() => api.get('/api/contacts', { limit: 5000 }), 'contacts');
  const defs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [view, setView] = useState(DEFAULT_VIEW);
  const [savedViews, setSavedViews] = useState(loadViews);
  const [q, setQ] = useState('');
  const [trade, setTrade] = useState(null);
  const [picker, setPicker] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const [showArchive, setShowArchive] = useState(false);
  const menu = useContextMenu();
  const canWrite = session.isOwner || session.me?.write?.length > 0;

  // Delete = archive. Archived contacts are deleted for good after Settings > archive.contactDays.
  const archive = async (ids) => {
    const names = ids.map((id) => contacts.data.find((x) => x.id === id)?.name).filter(Boolean);
    if (!window.confirm(`Delete ${names.length === 1 ? names[0] : `${names.length} contacts`}? ${names.length === 1 ? 'It goes' : 'They go'} to the archive and can be restored for 90 days.`)) return;
    setError(null);
    try {
      for (const id of ids) await api.del(`/api/contacts/${id}`);
      setSelected(new Set());
      contacts.reload();
    } catch (e) {
      setError(e);
    }
  };
  const rowMenu = (e, c) => {
    if (selected.size > 1 && selected.has(c.id)) {
      menu.openAt(e, [
        { label: `${selected.size} selected`, onClick: () => {}, disabled: true },
        'divider',
        canWrite && { label: 'Add to core team', onClick: () => patchMany(() => ({ core_team: true })) },
        canWrite && { label: 'Remove from core team', onClick: () => patchMany(() => ({ core_team: false })) },
        { label: 'Export CSV', onClick: exportCsv },
        canWrite && 'divider',
        canWrite && { label: `Delete ${selected.size} contacts`, danger: true, onClick: () => archive([...selected]) },
      ]);
      return;
    }
    menu.openAt(e, [
      { label: 'Open', onClick: () => navigate(`/contact/${c.id}`) },
      { label: 'Open in new tab', onClick: () => window.open(`#/contact/${c.id}`, '_blank') },
      canWrite && { label: 'Edit', onClick: () => setEditing(c) },
      'divider',
      { label: 'Email', hint: c.email ? '' : 'no email', disabled: !c.email, onClick: () => { window.location.href = `mailto:${c.email}`; } },
      { label: 'Call', hint: c.phone ? '' : 'no phone', disabled: !c.phone, onClick: () => { window.location.href = `tel:${c.phone}`; } },
      { label: 'Copy email', disabled: !c.email, onClick: () => navigator.clipboard?.writeText(c.email) },
      { label: 'Copy phone', disabled: !c.phone, onClick: () => navigator.clipboard?.writeText(c.phone) },
      canWrite && 'divider',
      canWrite && { label: c.core_team ? 'Remove from core team' : 'Add to core team', onClick: () => toggleStar(c) },
      canWrite && { label: 'Delete', danger: true, onClick: () => archive([c.id]) },
    ]);
  };

  const customDefs = (defs.data || []).filter((d) => !d.archived);
  const allColumns = [...BUILT_IN_COLUMNS, ...customDefs.map((d) => ({ key: `custom.${d.key}`, label: d.label, def: d }))];
  const trades = lists.data?.trades || [];

  const rows = useMemo(() => {
    let r = contacts.data || [];
    const f = view.filter || {};
    if (f.core) r = r.filter((c) => c.core_team);
    if (f.kinds) r = r.filter((c) => f.kinds.includes(c.kind));
    if (trade) r = r.filter((c) => c.trades?.includes(trade));
    if (q.trim()) {
      const n = q.trim().toLowerCase();
      r = r.filter((c) => [c.name, c.company, c.email, c.phone, ...(c.tags || []), ...(c.trades || [])].some((x) => x?.toLowerCase().includes(n)));
    }
    const val = (c) => {
      if (view.sort.startsWith('custom.')) return c.custom?.[view.sort.slice(7)];
      const v = c[view.sort];
      return Array.isArray(v) ? v.join(', ') : v;
    };
    return [...r].sort((a, b) => {
      const x = val(a) ?? '';
      const y = val(b) ?? '';
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-GB', { numeric: true });
      return view.dir === 'desc' ? -cmp : cmp;
    });
  }, [contacts.data, view, trade, q]);

  const viewCount = (v) => (contacts.data || []).filter((c) => (!v.filter?.core || c.core_team) && (!v.filter?.kinds || v.filter.kinds.includes(c.kind))).length;
  const tradeCount = (t) => (contacts.data || []).filter((c) => c.trades?.includes(t)).length;

  const sortBy = (key) => setView((v) => ({ ...v, sort: key, dir: v.sort === key && v.dir === 'asc' ? 'desc' : 'asc' }));
  const toggleColumn = (key) => setView((v) => ({ ...v, columns: v.columns.includes(key) ? v.columns.filter((k) => k !== key) : [...v.columns, key] }));
  const saveView = () => {
    const name = window.prompt('Name this view', view.name === 'All' ? '' : view.name);
    if (!name) return;
    const next = [...savedViews.filter((v) => v.name !== name), { ...view, name, trade }];
    setSavedViews(next);
    localStorage.setItem(VIEWS_KEY, JSON.stringify(next));
    setView({ ...view, name });
  };
  const deleteView = (name) => {
    const next = savedViews.filter((v) => v.name !== name);
    setSavedViews(next);
    localStorage.setItem(VIEWS_KEY, JSON.stringify(next));
  };
  const applyView = (v) => {
    setView(v);
    setTrade(v.trade ?? null);
    setSelected(new Set());
  };

  const patchMany = async (fn) => {
    setError(null);
    try {
      for (const id of selected) {
        const c = contacts.data.find((x) => x.id === id);
        const patch = fn(c);
        if (patch) await api.patch(`/api/contacts/${id}`, patch);
      }
      setSelected(new Set());
      contacts.reload();
    } catch (e) {
      setError(e);
    }
  };
  const toggleStar = async (c) => {
    try {
      const upd = await api.patch(`/api/contacts/${c.id}`, { core_team: !c.core_team });
      contacts.setData((list) => list.map((x) => (x.id === c.id ? upd : x)));
    } catch (e) {
      setError(e);
    }
  };
  const exportCsv = () => {
    const cols = ['name', ...view.columns];
    const picked = rows.filter((r) => selected.size === 0 || selected.has(r.id));
    const cell = (c, k) => {
      const v = k.startsWith('custom.') ? c.custom?.[k.slice(7)] : c[k];
      const s = Array.isArray(v) ? v.join('; ') : v ?? '';
      return `"${String(s).replace(/"/g, '""')}"`;
    };
    const head = cols.map((k) => `"${k === 'name' ? 'Name' : allColumns.find((c) => c.key === k)?.label ?? k}"`).join(',');
    const csv = [head, ...picked.map((c) => cols.map((k) => cell(c, k)).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderCell = (c, key) => {
    const col = allColumns.find((x) => x.key === key);
    if (col?.def) return formatCustom(col.def, c.custom?.[col.def.key]);
    switch (key) {
      case 'kind':
        return <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-medium', KIND_TONE[c.kind] || 'bg-paper text-ink/80')}>{c.kind}</span>;
      case 'trades':
      case 'tags':
        return c[key]?.length ? (
          <span className="flex flex-wrap gap-1">
            {c[key].map((t) => <span key={t} className={cx('rounded-full px-2 py-0.5 text-xs font-medium', key === 'trades' ? 'bg-orange-50 text-orange-800' : 'bg-paper text-ink/80')}>{t}</span>)}
          </span>
        ) : '—';
      case 'updated_at':
      case 'created_at':
        return dayMonth(c[key]?.slice(0, 10));
      default:
        return c[key] || '—';
    }
  };

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const visibleCols = view.columns.filter((k) => allColumns.some((c) => c.key === k));

  return (
    <>
      <PageHeader title="Contacts" subtitle="Everyone you work with" switcher={false}
        actions={<>
          <Button onClick={() => setShowArchive((a) => !a)} aria-pressed={showArchive}>{showArchive ? '← All contacts' : 'Archive'}</Button>
          {canWrite && !showArchive && <Button variant="primary" onClick={() => setEditing({})}>Create contact</Button>}
        </>} />
      {showArchive ? <ArchivedContacts canWrite={canWrite} onChanged={contacts.reload} /> : <>

      <div className="no-scrollbar mb-2 flex items-center gap-0.5 overflow-x-auto border-b border-line">
        {[...PRESET_VIEWS, ...savedViews].map((v) => {
          const on = view.name === v.name;
          const saved = savedViews.some((s) => s.name === v.name);
          return (
            <span key={v.name} className="inline-flex shrink-0 items-center">
              <button type="button" onClick={() => applyView(v)} aria-pressed={on}
                className={cx('-mb-px whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium', on ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink')}>
                {v.name} {!saved && <span className="text-xs text-muted">{viewCount(v)}</span>}
              </button>
              {saved && on && <button type="button" onClick={() => deleteView(v.name)} className="ml-1 text-xs text-muted underline">delete</button>}
            </span>
          );
        })}
        <button type="button" onClick={saveView} className="shrink-0 whitespace-nowrap px-2.5 py-2 text-sm font-medium text-teal hover:text-ink">+ Save view</button>
      </div>

      <div className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto sm:mb-3 sm:flex-wrap">
        <span className="mr-1 shrink-0 text-xs font-medium text-muted">Trade</span>
        {trades.map((t) => (
          <button key={t} type="button" aria-pressed={trade === t} onClick={() => setTrade(trade === t ? null : t)}
            className={cx('shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium', trade === t ? 'border-orange-700 bg-orange-700 text-white' : 'border-orange-100 bg-orange-50 text-orange-800')}>
            {t} <span className="opacity-70">{tradeCount(t)}</span>
          </button>
        ))}
        {session.isOwner && <a href="#/settings/lists" className="ml-1 shrink-0 whitespace-nowrap text-xs font-medium text-teal underline">Edit</a>}
      </div>

      <Card padded={false}>
        <div className="flex items-center gap-2 p-2 sm:p-3">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts"
            aria-label="Search contacts" className="h-8 min-w-0 flex-1 rounded-md border border-line bg-paper/60 px-2.5 text-sm focus:border-teal focus:outline-none" />
          <Button onClick={() => setPicker((p) => !p)} aria-expanded={picker}>{picker ? 'Done' : '+ Column'}</Button>
        </div>
        {picker && (
          <div className="border-t border-line bg-paper/40 px-4 py-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Columns</span>
              {session.isOwner && <a href="#/settings/fields" className="text-sm font-medium text-teal underline">+ Create custom field</a>}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {allColumns.map((c) => (
                <label key={c.key} className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={view.columns.includes(c.key)} onChange={() => toggleColumn(c.key)} className="h-4 w-4 accent-teal" />
                  {c.label}
                  {c.def && <span className="rounded bg-violet-50 px-1.5 text-[10px] font-semibold text-violet-700">custom</span>}
                </label>
              ))}
            </div>
          </div>
        )}
        {selected.size > 0 && canWrite && (
          <div className="flex flex-wrap items-center gap-2 bg-ink px-4 py-2.5">
            <span className="mr-2 text-sm font-semibold text-lime">{selected.size} selected</span>
            <Button size="sm" variant="accent" onClick={() => patchMany(() => ({ core_team: true }))}>Add to core team</Button>
            <Button size="sm" className="border-white/10 bg-white/10 text-white hover:bg-white/20" onClick={() => patchMany(() => ({ core_team: false }))}>Remove from core team</Button>
            <select aria-label="Tag trade" className="h-8 rounded-lg border-0 bg-white/10 px-2 text-xs text-white" value=""
              onChange={(e) => { const t = e.target.value; if (t) patchMany((c) => (c.trades?.includes(t) ? null : { trades: [...(c.trades || []), t] })); }}>
              <option value="">Tag trade…</option>
              {trades.map((t) => <option key={t} value={t} className="text-ink">{t}</option>)}
            </select>
            <Button size="sm" className="border-white/10 bg-white/10 text-white hover:bg-white/20"
              onClick={() => { const t = window.prompt('Tag to add'); if (t) patchMany((c) => (c.tags?.includes(t) ? null : { tags: [...(c.tags || []), t] })); }}>Add tag</Button>
            <Button size="sm" className="border-white/10 bg-white/10 text-white hover:bg-white/20" onClick={exportCsv}>Export CSV</Button>
            <Button size="sm" variant="danger" onClick={() => archive([...selected])}>Delete</Button>
          </div>
        )}
        <div className="px-4"><ErrorNotice error={error || contacts.error} /></div>
        {contacts.loading ? <Loading /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-line bg-paper/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="w-8 px-3 py-2">
                    <input type="checkbox" aria-label="Select all" checked={allSelected} className="h-4 w-4 accent-teal"
                      onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} />
                  </th>
                  <th className="w-8" aria-label="Core team" />
                  {['name', ...visibleCols].map((k) => (
                    <th key={k} scope="col" className="whitespace-nowrap px-3 py-2 font-medium" aria-sort={view.sort === k ? (view.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-ink">
                        {k === 'name' ? 'Name' : allColumns.find((c) => c.key === k)?.label}
                        {view.sort === k && <span aria-hidden="true">{view.dir === 'asc' ? '↑' : '↓'}</span>}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} onContextMenu={(e) => rowMenu(e, c)} className={cx('border-b border-line last:border-0 hover:bg-paper/40', selected.has(c.id) && 'bg-teal-soft/40')}>
                    <td className="px-3 py-2">
                      <input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} className="h-4 w-4 accent-teal"
                        onChange={() => setSelected((s) => { const n = new Set(s); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })} />
                    </td>
                    <td>
                      <button type="button" disabled={!canWrite} onClick={() => toggleStar(c)} aria-label={c.core_team ? `Remove ${c.name} from core team` : `Add ${c.name} to core team`}
                        className={cx('text-lg leading-none', c.core_team ? 'text-ink' : 'text-muted/50 hover:text-muted')}>
                        {c.core_team ? '★' : '☆'}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <button type="button" onClick={() => navigate(`/contact/${c.id}`)} className="flex items-center gap-2.5 text-left font-medium text-ink hover:underline">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-soft text-[11px] font-bold text-teal">{initials(c.name)}</span>
                        {c.name}
                      </button>
                    </td>
                    {visibleCols.map((k) => <td key={k} className="whitespace-nowrap px-3 py-2">{renderCell(c, k)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="p-4 text-center text-sm text-muted">{contacts.data?.length ? 'No contacts match.' : 'No contacts yet. Add your agents, broker, solicitor and trades.'}</p>}
          </div>
        )}
        <div className="flex justify-between border-t border-line px-3 py-2 text-xs text-muted">
          <span>{rows.length} contacts</span>
          <span className="hidden sm:inline">Click a column name to sort · right-click a row for actions</span>
        </div>
      </Card>
      </>}
      {menu.element}
      {editing && <ContactModal contact={editing.id ? editing : null} lists={lists.data} defs={customDefs}
        onClose={() => setEditing(null)} onSaved={(c) => { setEditing(null); contacts.reload(); if (!editing.id) navigate(`/contact/${c.id}`); }} />}
    </>
  );
}

/** Deleted contacts: restore, or delete for good. Removed automatically after the archive period. */
function ArchivedContacts({ canWrite, onChanged }) {
  const list = useLoad(() => api.get('/api/contacts', { archived: 'true', sort: 'name', limit: 5000 }), 'contacts-archive');
  const cfg = useLoad(() => api.get('/api/config/settings').then((all) => all.archive || {}).catch(() => ({})), 'archive-cfg');
  const [error, setError] = useState(null);
  const days = Number(cfg.data?.contactDays ?? 90);
  const run = async (fn) => {
    setError(null);
    try { await fn(); list.reload(); onChanged(); } catch (e) { setError(e); }
  };
  const goesOn = (c) => new Date(Date.parse(c.deleted_at) + days * 86400000).toISOString().slice(0, 10);
  return (
    <Card padded={false}>
      <div className="border-b border-line px-3 sm:px-4 py-4">
        <h2 className="text-[15px] font-semibold">Archive</h2>
        <p className="text-sm text-muted">Deleted contacts stay here for {days} days, then go for good.</p>
      </div>
      <div className="px-4"><ErrorNotice error={error || list.error} /></div>
      {list.loading ? <Loading /> : (list.data || []).length === 0 ? <p className="p-4 text-center text-sm text-muted">The archive is empty.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-paper/60 text-left text-xs text-muted"><th className="px-4 py-2.5 font-medium">Name</th><th className="px-3 py-2.5 font-medium">Deleted</th><th className="px-3 py-2.5 font-medium">Removed for good</th><th /></tr></thead>
          <tbody>
            {list.data.map((c) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2"><div className="font-medium">{c.name}</div><div className="text-xs text-muted">{[c.kind, c.company].filter(Boolean).join(' · ')}</div></td>
                <td className="whitespace-nowrap px-3 py-2">{dayMonth(c.deleted_at.slice(0, 10))}</td>
                <td className="whitespace-nowrap px-3 py-2">{dayMonth(goesOn(c))}</td>
                <td className="px-4 py-2.5 text-right">
                  {canWrite && (
                    <span className="flex justify-end gap-2">
                      <Button size="sm" onClick={() => run(() => api.post(`/api/contacts/${c.id}/restore`))}>Restore</Button>
                      <Button size="sm" variant="danger" onClick={() => window.confirm(`Delete ${c.name} for good? This can't be undone.`) && run(() => api.del(`/api/contacts/${c.id}?permanent=true`))}>Delete for good</Button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function ContactModal({ contact, lists, defs, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    name: contact?.name || '', kind: contact?.kind || 'Other', company: contact?.company || '', email: contact?.email || '', phone: contact?.phone || '',
    trades: contact?.trades || [], tags: (contact?.tags || []).join(', '), core_team: !!contact?.core_team, custom: contact?.custom || {},
    follow_up_days: contact?.follow_up_days ?? '', next_follow_up_on: contact?.next_follow_up_on || '',
  }));
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    try {
      const body = {
        ...form, tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        follow_up_days: form.follow_up_days === '' || form.follow_up_days === null ? null : Math.max(0, Math.round(Number(form.follow_up_days)) || 0),
        next_follow_up_on: form.next_follow_up_on || null,
      };
      onSaved(contact ? await api.patch(`/api/contacts/${contact.id}`, body) : await api.post('/api/contacts', body));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open wide title={contact ? 'Edit contact' : 'New contact'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!form.name}>Save</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
          <Select label="Type" value={form.kind} onChange={(v) => set({ kind: v })} options={(lists?.contact_kinds || ['Other']).map((k) => ({ value: k, label: k }))} />
          <TextInput label="Company" value={form.company} onChange={(v) => set({ company: v })} />
          <TextInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} />
          <TextInput label="Phone" value={form.phone} onChange={(v) => set({ phone: v })} />
          <TextInput label="Tags" hint="Separate with commas" value={form.tags} onChange={(v) => set({ tags: v })} />
          <TextInput label="Follow up every (days)" hint="Blank uses the cadence for this type (Settings > Rules)" inputMode="numeric" value={String(form.follow_up_days ?? '')} onChange={(v) => set({ follow_up_days: v.replace(/[^0-9]/g, '') })} />
          <TextInput label="Next follow-up on" type="date" hint="Overrides the cadence once" value={form.next_follow_up_on} onChange={(v) => set({ next_follow_up_on: v })} />
        </div>
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-muted">Trades</legend>
          <div className="flex flex-wrap gap-1.5">
            {(lists?.trades || []).map((t) => {
              const on = form.trades.includes(t);
              return (
                <button key={t} type="button" aria-pressed={on} onClick={() => set({ trades: on ? form.trades.filter((x) => x !== t) : [...form.trades, t] })}
                  className={cx('rounded-full border px-2.5 py-1 text-xs font-medium', on ? 'border-orange-700 bg-orange-700 text-white' : 'border-line bg-white')}>
                  {t}
                </button>
              );
            })}
          </div>
        </fieldset>
        <Toggle label="Core team" hint="People you use again and again. Starred in the table." checked={form.core_team} onChange={(v) => set({ core_team: v })} />
        <CustomFieldInputs defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      </div>
    </Modal>
  );
}
