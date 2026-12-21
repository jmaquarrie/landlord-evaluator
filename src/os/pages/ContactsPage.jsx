// CRM table, HubSpot style: choose columns (custom fields included), sort, filter by trade,
// star the core team, save views, act on many rows at once.
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, ErrorNotice, Loading, PageHeader, RequireServer, formatCustom, useContextMenu, useFieldDefs } from '../components.jsx';
import { dayMonth, initials } from '../format.js';

import { companyLookup, tradeCounts } from '../../lib/contactDirectory.js';

const collator = new Intl.Collator('en-GB', { numeric:true });
const PAGE_SIZE = 50;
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

export default function ContactsPage({ initialTab = 'contacts' }) {
  return (
    <RequireServer title={initialTab === 'companies' ? 'Companies' : 'Contacts'}>
      <Contacts initialTab={initialTab} />
    </RequireServer>
  );
}

export function resolveCompany(contact, companyList = []) {
  return companyLookup(companyList)(contact);
}

export function companyHref(company) {
  return `#/company/${encodeURIComponent(company.id)}`;
}

function defaultLayout() {
  return typeof window !== 'undefined' && window.innerWidth < 640 ? 'cards' : 'table';
}

function Contacts({ initialTab = 'contacts' }) {
  const isCompanies = initialTab === 'companies';
  const session = useSession();
  const contacts = useLoad(() => api.get('/api/contacts', { limit: 5000 }), 'contacts');
  const companies = useLoad(() => api.get('/api/companies', { sort: 'name', limit: 5000 }), 'companies');
  const defs = useFieldDefs('contact');
  const companyDefs = useFieldDefs('company');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [view, setView] = useState(DEFAULT_VIEW);
  const [savedViews, setSavedViews] = useState(loadViews);
  const [q, setQ] = useState('');
  const [trade, setTrade] = useState(null);
  const [picker, setPicker] = useState(false);
  useEffect(() => {
    if (!picker) return undefined;
    const close = (e) => { if (!e.target.closest?.('[data-column-picker]')) setPicker(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [picker]);
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const [showArchive, setShowArchive] = useState(false);
  const [contactLayout, setContactLayout] = useState(defaultLayout);
  const [companyLayout, setCompanyLayout] = useState(defaultLayout);
  const [companyQ, setCompanyQ] = useState('');
  const [companySort, setCompanySort] = useState({ key: 'name', dir: 'asc' });
  const [editingCompany, setEditingCompany] = useState(null);
  const [companyError, setCompanyError] = useState(null);
  const [companyToast, setCompanyToast] = useState('');
  const menu = useContextMenu();
  const canWrite = session.isOwner || session.me?.write?.length > 0;

  // Delete = archive. Archived contacts are deleted for good after Settings > archive.contactDays.
  const archive = async (ids) => {
    const names = ids.map((id) => contactById.get(id)?.name).filter(Boolean);
    if (!(await confirmDialog({
      title: names.length === 1 ? 'Delete contact' : 'Delete contacts',
      message: `Delete ${names.length === 1 ? names[0] : `${names.length} contacts`}? ${names.length === 1 ? 'It goes' : 'They go'} to the archive and can be restored for 90 days.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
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
      { label: 'Call', hint: c.phone ? '' : 'no phone', disabled: !c.phone || c.do_not_call, onClick: () => { window.location.href = `tel:${c.phone}`; } },
      { label: 'Copy email', disabled: !c.email, onClick: () => navigator.clipboard?.writeText(c.email) },
      { label: 'Copy phone', disabled: !c.phone, onClick: () => navigator.clipboard?.writeText(c.phone) },
      canWrite && 'divider',
      canWrite && { label: c.core_team ? 'Remove from core team' : 'Add to core team', onClick: () => toggleStar(c) },
      canWrite && { label: 'Delete', danger: true, onClick: () => archive([c.id]) },
    ]);
  };

  const customDefs = (defs.data || []).filter((d) => !d.archived);
  const customCompanyDefs = (companyDefs.data || []).filter((d) => !d.archived);
  const allColumns = [...BUILT_IN_COLUMNS, ...customDefs.map((d) => ({ key: `custom.${d.key}`, label: d.label, def: d }))];
  const trades = lists.data?.trades || [];
  const companyList = useMemo(() => companies.data || [], [companies.data]);

  const companyFor = useMemo(() => companyLookup(companyList), [companyList]);
  const [contactLimit, setContactLimit] = useState(PAGE_SIZE);
  const [companyLimit, setCompanyLimit] = useState(PAGE_SIZE);
  const contactById = useMemo(() => new Map((contacts.data || []).map(c => [c.id,c])), [contacts.data]);
  const rows = useMemo(() => {
    let r = contacts.data || [];
    const f = view.filter || {};
    if (f.core) r = r.filter((c) => c.core_team);
    if (f.kinds) r = r.filter((c) => f.kinds.includes(c.kind));
    if (trade) r = r.filter((c) => c.trades?.includes(trade));
    if (q.trim()) {
      const n = q.trim().toLowerCase();
      r = r.filter((c) => {
        const linked = companyFor(c)?.name;
        return [c.name, c.company, linked, c.email, c.phone, ...(c.tags || []), ...(c.trades || [])].some((x) => x?.toLowerCase().includes(n));
      });
    }
    const val = (c) => {
      if (view.sort.startsWith('custom.')) return c.custom?.[view.sort.slice(7)];
      if (view.sort === 'company') return companyFor(c)?.name || c.company || '';
      const v = c[view.sort];
      return Array.isArray(v) ? v.join(', ') : v;
    };
    return [...r].sort((a, b) => {
      const x = val(a) ?? '';
      const y = val(b) ?? '';
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(x,y);
      return view.dir === 'desc' ? -cmp : cmp;
    });
  }, [contacts.data, companyFor, view, trade, q]);

  const contactCountByCompany = useMemo(() => {
    const counts = new Map();
    for (const c of contacts.data || []) {
      const co = companyFor(c);
      if (co?.id) counts.set(co.id, (counts.get(co.id) || 0) + 1);
    }
    return counts;
  }, [contacts.data, companyFor]);

  const companyRows = useMemo(() => {
    let r = companyList;
    if (companyQ.trim()) {
      const n = companyQ.trim().toLowerCase();
      r = r.filter((co) => [co.name, co.kind, co.email, co.phone, co.website, co.address, ...(co.tags || [])].some((x) => x?.toLowerCase().includes(n)));
    }
    return [...r].sort((a, b) => {
      const val = (co) => {
        if (companySort.key === 'contacts') return contactCountByCompany.get(co.id) || 0;
        const v = co[companySort.key];
        return Array.isArray(v) ? v.join(', ') : v ?? '';
      };
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(x,y);
      return companySort.dir === 'desc' ? -cmp : cmp;
    });
  }, [companyList, companyQ, companySort, contactCountByCompany]);

  const sortCompaniesBy = (key) => setCompanySort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  const deleteCompany = async (co) => {
    if (!(await confirmDialog({
      title: 'Delete company',
      message: `Delete ${co.name}? Attached contacts will stay in Contacts.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setCompanyError(null);
    try {
      await api.del(`/api/companies/${co.id}`);
      companies.reload();
      contacts.reload();
    } catch (e) {
      setCompanyError(e);
    }
  };
  const companyMenu = (e, co) => {
    menu.openAt(e, [
      { label: 'Open', onClick: () => navigate(`/company/${co.id}`) },
      { label: 'Open in new tab', onClick: () => window.open(`#/company/${co.id}`, '_blank') },
      canWrite && { label: 'Edit', onClick: () => setEditingCompany(co) },
      'divider',
      { label: 'Email', hint: co.email ? '' : 'no email', disabled: !co.email, onClick: () => { window.location.href = `mailto:${co.email}`; } },
      { label: 'Call', hint: co.phone ? '' : 'no phone', disabled: !co.phone, onClick: () => { window.location.href = `tel:${co.phone}`; } },
      canWrite && 'divider',
      canWrite && { label: 'Delete', danger: true, onClick: () => deleteCompany(co) },
    ]);
  };

  const counts = useMemo(() => tradeCounts(contacts.data || []), [contacts.data]);
  const viewCounts = useMemo(() => new Map(PRESET_VIEWS.map(v => [v.name, (contacts.data || []).filter(
    c => (!v.filter.core || c.core_team) && (!v.filter.kinds || v.filter.kinds.includes(c.kind))
  ).length])), [contacts.data]);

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
    setContactLimit(PAGE_SIZE);
    setTrade(v.trade ?? null);
    setSelected(new Set());
  };

  const patchMany = async (fn) => {
    setError(null);
    try {
      for (const id of selected) {
        const c = contactById.get(id);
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
      case 'company': {
        const co = companyFor(c);
        const label = co?.name || c.company;
        if (!label) return '—';
        return co?.id ? (
          <a href={companyHref(co)} className="font-medium text-teal hover:underline">
            {label}
          </a>
        ) : (
          label
        );
      }
      case 'email':
        return c.email ? <a href={'mailto:'+c.email} className="text-teal hover:underline">{c.email}</a> : '—';
      case 'phone':
        return c.phone && !c.do_not_call ? <a href={'tel:'+c.phone} className="text-teal hover:underline">{c.phone}</a> : c.phone || '—';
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

  const visible = rows.slice(0, contactLimit);
  const allSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));
  const visibleCols = contactLayout === 'list' ? [] : view.columns.filter((k) => allColumns.some((c) => c.key === k));

  const companyUrl = (w) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);

  const companiesCard = (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2.5 py-2">
        <input
          type="search"
          value={companyQ}
          onChange={(e) => { setCompanyQ(e.target.value); setCompanyLimit(PAGE_SIZE); }}
          placeholder="Search companies"
          aria-label="Search companies"
          className="h-8 min-w-[160px] flex-1 rounded-lg border border-line bg-paper/60 px-2.5 text-[13px] focus:border-teal focus:bg-white focus:outline-none"
        />
        <Segmented
          size="sm"
          label="Companies layout"
          value={companyLayout}
          onChange={setCompanyLayout}
          options={[
            { value: 'table', label: 'Table' },
            { value: 'cards', label: 'Cards' },
          ]}
        />
      </div>
      <div className="px-2.5"><ErrorNotice error={companyError || companies.error} /></div>
      {companies.loading ? (
        <Loading />
      ) : companyLayout === 'cards' ? (
        companyRows.length === 0 ? (
          <p className="p-4 text-center text-[13px] text-muted">
            {companyList.length ? 'No companies match.' : 'No companies yet. Add agencies, brokers, solicitors and contractors.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-1.5 p-2 sm:grid-cols-2 lg:grid-cols-3">
            {companyRows.slice(0,companyLimit).map((co) => {
              const count = contactCountByCompany.get(co.id) || 0;
              return (
                <article
                  key={co.id}
                  onContextMenu={(e) => companyMenu(e, co)}
                  className="flex flex-col gap-1.5 rounded-xl border border-line bg-white p-2.5 shadow-card transition hover:border-teal/40 hover:shadow-card-hover"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a href={companyHref(co)} className="flex min-w-0 items-center gap-2 text-left font-semibold text-ink hover:text-teal hover:underline">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-soft text-[11px] font-bold text-teal">{initials(co.name)}</span>
                      <span className="truncate text-[13px]">{co.name}</span>
                    </a>
                    <div className="flex shrink-0 items-center gap-1">
                      <a
                        href={companyHref(co)}
                        className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-semibold tabular-nums text-teal ring-1 ring-inset ring-line hover:bg-teal-soft"
                        title="Attached contacts"
                      >
                        {count}
                      </a>
                      <button
                        type="button"
                        aria-label={`Actions for ${co.name}`}
                        onClick={(e) => { e.stopPropagation(); companyMenu(e, co); }}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-paper hover:text-ink"
                      >
                        ⋯
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {co.kind && (
                      <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', KIND_TONE[co.kind] || 'bg-paper text-ink/80')}>
                        {co.kind}
                      </span>
                    )}
                    {co.tags?.map((t) => (
                      <span key={t} className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-ink/80">
                        {t}
                      </span>
                    ))}
                  </div>
                  {(co.email || co.phone || co.website) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                      {co.phone && <a href={`tel:${co.phone}`} className="truncate text-teal hover:underline">{co.phone}</a>}
                      {co.email && <a href={`mailto:${co.email}`} className="truncate text-teal hover:underline">{co.email}</a>}
                      {co.website && (
                        <a href={companyUrl(co.website)} target="_blank" rel="noreferrer" className="truncate text-teal hover:underline">
                          {co.website.replace(/^https?:\/\//i, '')}
                        </a>
                      )}
                    </div>
                  )}
                  {canWrite && (
                    <div className="mt-auto flex items-center justify-end gap-1 border-t border-line/60 pt-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setEditingCompany(co)}>Edit</Button>
                      <Button size="sm" variant="ghost" className="text-rose-700 hover:bg-rose-50" onClick={() => deleteCompany(co)}>Delete</Button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                {[
                  ['name', 'Name'],
                  ['kind', 'Type'],
                  ['contacts', 'Contacts'],
                  ['email', 'Email'],
                  ['phone', 'Phone'],
                  ['website', 'Website'],
                  ['tags', 'Tags'],
                ].map(([key, label]) => (
                  <th
                    key={key}
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-1.5 font-semibold"
                    aria-sort={companySort.key === key ? (companySort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    <button type="button" onClick={() => sortCompaniesBy(key)} className="inline-flex items-center gap-1 hover:text-ink">
                      {label}
                      {companySort.key === key && <span aria-hidden="true">{companySort.dir === 'asc' ? '↑' : '↓'}</span>}
                    </button>
                  </th>
                ))}
                {canWrite && <th scope="col" className="whitespace-nowrap px-2.5 py-1.5 text-right font-semibold">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {companyRows.slice(0,companyLimit).map((co) => {
                const count = contactCountByCompany.get(co.id) || 0;
                return (
                  <tr key={co.id} onContextMenu={(e) => companyMenu(e, co)} className="border-b border-line/80 last:border-0 hover:bg-paper/50">
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      <a href={companyHref(co)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-teal hover:underline">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-soft text-[10px] font-bold text-teal">{initials(co.name)}</span>
                        {co.name}
                      </a>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      {co.kind ? (
                        <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', KIND_TONE[co.kind] || 'bg-paper text-ink/80')}>{co.kind}</span>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums">
                      <a href={companyHref(co)} className="font-medium text-teal hover:underline">
                        {count}
                      </a>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      {co.email ? <a href={`mailto:${co.email}`} className="text-teal hover:underline">{co.email}</a> : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      {co.phone ? <a href={`tel:${co.phone}`} className="text-teal hover:underline">{co.phone}</a> : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      {co.website ? (
                        <a href={companyUrl(co.website)} target="_blank" rel="noreferrer" className="text-teal hover:underline">
                          {co.website.replace(/^https?:\/\//i, '')}
                        </a>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      {co.tags?.length ? (
                        <span className="flex flex-wrap gap-1">
                          {co.tags.map((t) => <span key={t} className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-ink/80">{t}</span>)}
                        </span>
                      ) : '—'}
                    </td>
                    {canWrite && (
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right">
                        <span className="inline-flex items-center gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setEditingCompany(co)}>Edit</Button>
                          <Button size="sm" variant="ghost" className="text-rose-700 hover:bg-rose-50" onClick={() => deleteCompany(co)}>Delete</Button>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {companyRows.length === 0 && (
            <p className="p-4 text-center text-[13px] text-muted">
              {companyList.length ? 'No companies match.' : 'No companies yet. Add agencies, brokers, solicitors and contractors.'}
            </p>
          )}
        </div>
      )}
      <div className="flex justify-between border-t border-line px-2.5 py-1.5 text-[11px] text-muted">
        <span className="tabular-nums" role="status">{companyLimit < companyRows.length ? companyLimit+' of ' : ''}{companyRows.length} companies</span>
        {companyLimit < companyRows.length && <Button size="sm" onClick={() => setCompanyLimit(n => n+PAGE_SIZE)}>Show more companies</Button>}
        <span className="hidden sm:inline">Click a company to view attached contacts and notes</span>
      </div>
    </Card>
  );

  if (isCompanies) {
    return (
      <>
        <PageHeader
          title="Companies"
          subtitle="Agencies, firms, lenders and contractors"
          actions={
            canWrite && (
              <Button size="sm" variant="primary" onClick={() => setEditingCompany({})}>
                Create company
              </Button>
            )
          }
        />
        {companiesCard}
        {menu.element}
        {editingCompany && (
          <CompanyModal
            company={editingCompany.id ? editingCompany : null}
            lists={lists.data}
            defs={customCompanyDefs}
            onClose={() => setEditingCompany(null)}
            onSaved={() => { setEditingCompany(null); companies.reload(); contacts.reload(); }}
          />
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        subtitle="Everyone you work with"
        actions={
          <>
            <Button size="sm" onClick={() => setShowArchive((a) => !a)} aria-pressed={showArchive}>
              {showArchive ? '← All contacts' : 'Archive'}
            </Button>
            {canWrite && !showArchive && (
              <Button size="sm" variant="primary" onClick={() => setEditing({})}>
                Create contact
              </Button>
            )}
          </>
        }
      />
      {companyToast && (
        <div className="mb-2">
          <Notice tone="success">
            <div className="flex items-center justify-between gap-2">
              <span>{companyToast}</span>
              <button type="button" onClick={() => setCompanyToast('')} aria-label="Dismiss" className="text-xs font-semibold opacity-70 hover:opacity-100">✕</button>
            </div>
          </Notice>
        </div>
      )}
      {showArchive ? (
        <ArchivedContacts canWrite={canWrite} onChanged={contacts.reload} />
      ) : (
        <>
          <div className="no-scrollbar mb-1.5 flex items-center gap-0.5 overflow-x-auto border-b border-line">
            {[...PRESET_VIEWS, ...savedViews].map((v) => {
              const on = view.name === v.name;
              const saved = savedViews.some((s) => s.name === v.name);
              return (
                <span key={v.name} className="inline-flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => applyView(v)}
                    aria-pressed={on}
                    className={cx(
                      '-mb-px whitespace-nowrap border-b-2 px-2.5 py-1.5 text-[13px] font-medium transition',
                      on ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
                    )}
                  >
                    {v.name} {!saved && <span className="text-[11px] tabular-nums text-muted">{viewCounts.get(v.name)}</span>}
                  </button>
                  {saved && on && (
                    <button type="button" onClick={() => deleteView(v.name)} className="ml-1 text-xs text-muted underline">
                      delete
                    </button>
                  )}
                </span>
              );
            })}
            <button type="button" onClick={saveView} className="shrink-0 whitespace-nowrap px-2.5 py-1.5 text-[13px] font-medium text-teal hover:text-ink">
              + Save view
            </button>
          </div>

          {/* Trade chips only matter on the Trades view (F-261). */}
          {(view.filter?.kinds?.includes('Tradesperson') || trade) && <div className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto sm:flex-wrap">
            <span className="mr-1 shrink-0 text-xs font-medium text-muted">Trade</span>
            {trades.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={trade === t}
                onClick={() => { setTrade(trade === t ? null : t); setContactLimit(PAGE_SIZE); setSelected(new Set()); }}
                className={cx(
                  'shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
                  trade === t ? 'border-orange-700 bg-orange-700 text-white' : 'border-orange-100 bg-orange-50 text-orange-800',
                )}
              >
                {t} <span className="opacity-70">{counts.get(t) || 0}</span>
              </button>
            ))}
            {session.isOwner && (
              <a href="#/settings/lists" className="ml-1 shrink-0 whitespace-nowrap text-xs font-medium text-teal underline">
                Edit
              </a>
            )}
          </div>}

          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-2">
              <input
                type="search"
                value={q}
                onChange={(e) => { setQ(e.target.value); setContactLimit(PAGE_SIZE); setSelected(new Set()); }}
                placeholder="Search contacts"
                aria-label="Search contacts"
                className="h-8 min-w-[160px] flex-1 rounded-lg border border-line bg-paper/60 px-2.5 text-[13px] focus:border-teal focus:bg-white focus:outline-none"
              />
              {(q || trade || view.name !== 'All') && <Button size="sm" variant="ghost" onClick={() => {setQ(''); applyView(DEFAULT_VIEW);}}>Reset</Button>}
              <Segmented
                size="sm"
                label="Contacts layout"
                value={contactLayout}
                onChange={(layout) => { setContactLayout(layout); setPicker(false); }}
                options={[
                  { value: 'list', label: 'List' },
                  { value: 'table', label: 'Table' },
                  { value: 'cards', label: 'Cards' },
                ]}
              />
              {contactLayout === 'table' && (
                <div className="relative" data-column-picker>
                  <Button size="sm" onClick={() => setPicker((p) => !p)} aria-expanded={picker} aria-haspopup="true">+ Column</Button>
                  {/* Add column: a dropdown of the fields not shown yet (F-262). */}
                  {picker && (
                    <div role="menu" aria-label="Add a column" className="absolute right-0 top-full z-30 mt-1 max-h-72 w-60 overflow-y-auto rounded-xl border border-line bg-white p-1.5 shadow-float">
                      {allColumns.filter((c) => !view.columns.includes(c.key)).map((c) => (
                        <button key={c.key} type="button" role="menuitem" onClick={() => { toggleColumn(c.key); setPicker(false); }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-ink hover:bg-paper">
                          <span className="truncate">{c.label}</span>
                          {c.def && <span className="rounded bg-violet-50 px-1.5 text-[10px] font-semibold text-violet-700">custom</span>}
                        </button>
                      ))}
                      {allColumns.every((c) => view.columns.includes(c.key)) && <p className="px-2.5 py-1.5 text-xs text-muted">Every field is already shown.</p>}
                      {session.isOwner && (
                        <a href="#/settings/fields" className="mt-1 block border-t border-line px-2.5 pb-1 pt-2 text-xs font-medium text-teal">+ Create custom field</a>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {selected.size > 0 && canWrite && (
              <div className="flex flex-wrap items-center gap-2 bg-ink px-3 py-2">
                <span className="mr-1 text-xs font-semibold text-lime">{selected.size} selected</span>
                <Button size="sm" variant="accent" onClick={() => patchMany(() => ({ core_team: true }))}>
                  Add to core team
                </Button>
                <Button size="sm" className="border-white/10 bg-white/10 text-white hover:bg-white/20" onClick={() => patchMany(() => ({ core_team: false }))}>
                  Remove from core team
                </Button>
                <select
                  aria-label="Tag trade"
                  className="h-7 rounded-lg border-0 bg-white/10 px-2 text-xs text-white"
                  value=""
                  onChange={(e) => {
                    const t = e.target.value;
                    if (t) patchMany((c) => (c.trades?.includes(t) ? null : { trades: [...(c.trades || []), t] }));
                  }}
                >
                  <option value="">Tag trade…</option>
                  {trades.map((t) => (
                    <option key={t} value={t} className="text-ink">
                      {t}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  className="border-white/10 bg-white/10 text-white hover:bg-white/20"
                  onClick={() => {
                    const t = window.prompt('Tag to add');
                    if (t) patchMany((c) => (c.tags?.includes(t) ? null : { tags: [...(c.tags || []), t] }));
                  }}
                >
                  Add tag
                </Button>
                <Button size="sm" className="border-white/10 bg-white/10 text-white hover:bg-white/20" onClick={exportCsv}>
                  Export CSV
                </Button>
                <Button size="sm" variant="danger" onClick={() => archive([...selected])}>
                  Delete
                </Button>
              </div>
            )}
            <div className="px-2.5">
              <ErrorNotice error={error || contacts.error} />
            </div>
            {contacts.loading ? (
              <Loading />
            ) : contactLayout === 'cards' ? (
              rows.length === 0 ? (
                <p className="p-4 text-center text-[13px] text-muted">
                  {contacts.data?.length ? 'No contacts match.' : 'No contacts yet. Add your agents, broker, solicitor and trades.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 p-2 sm:grid-cols-2 lg:grid-cols-3">
                  {visible.map((c) => {
                    const co = companyFor(c);
                    const companyLabel = co?.name || c.company;
                    return (
                      <article
                        key={c.id}
                        onContextMenu={(e) => rowMenu(e, c)}
                        className={cx(
                          'flex flex-col gap-1.5 rounded-xl border p-2.5 shadow-card transition hover:border-teal/40 hover:shadow-card-hover',
                          selected.has(c.id) ? 'border-teal/50 bg-teal-soft/30' : 'border-line bg-white',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <input
                              type="checkbox"
                              aria-label={`Select ${c.name}`}
                              checked={selected.has(c.id)}
                              className="h-4 w-4 shrink-0 accent-teal"
                              onChange={() =>
                                setSelected((s) => {
                                  const n = new Set(s);
                                  n.has(c.id) ? n.delete(c.id) : n.add(c.id);
                                  return n;
                                })
                              }
                            />
                            <button
                              type="button"
                              disabled={!canWrite}
                              onClick={() => toggleStar(c)}
                              aria-label={c.core_team ? `Remove ${c.name} from core team` : `Add ${c.name} to core team`}
                              className={cx('shrink-0 text-base leading-none', c.core_team ? 'text-ink' : 'text-muted/50 hover:text-muted')}
                            >
                              {c.core_team ? '★' : '☆'}
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate(`/contact/${c.id}`)}
                              className="flex min-w-0 items-center gap-2 text-left font-semibold text-ink hover:text-teal hover:underline"
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-soft text-[11px] font-bold text-teal">
                                {initials(c.name)}
                              </span>
                              <span className="truncate text-[13px]">{c.name}</span>
                            </button>
                            {c.do_not_call && (
                              <Tag tone="danger" title="Do not call (hard block)">
                                DNC
                              </Tag>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={`Actions for ${c.name}`}
                            onClick={(e) => { e.stopPropagation(); rowMenu(e, c); }}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-paper hover:text-ink"
                          >
                            ⋯
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {c.kind && (
                            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', KIND_TONE[c.kind] || 'bg-paper text-ink/80')}>
                              {c.kind}
                            </span>
                          )}
                          {companyLabel && (
                            co?.id ? (
                              <a href={companyHref(co)} className="truncate font-medium text-teal hover:underline">
                                {companyLabel}
                              </a>
                            ) : (
                              <span className="truncate text-muted">{companyLabel}</span>
                            )
                          )}
                        </div>
                        {(c.phone || c.email) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                            {c.phone && <a href={`tel:${c.phone}`} className="truncate text-teal hover:underline">{c.phone}</a>}
                            {c.email && <a href={`mailto:${c.email}`} className="truncate text-teal hover:underline">{c.email}</a>}
                          </div>
                        )}
                        {(c.trades?.length > 0 || c.tags?.length > 0) && (
                          <div className="flex flex-wrap gap-1">
                            {(c.trades || []).map((t) => (
                              <span key={t} className="rounded-full bg-orange-50 px-2 py-0.5 text-[10.5px] font-medium text-orange-800">
                                {t}
                              </span>
                            ))}
                            {(c.tags || []).map((t) => (
                              <span key={t} className="rounded-full bg-paper px-2 py-0.5 text-[10.5px] font-medium text-ink/80">
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                      <th className="w-8 px-2.5 py-1.5">
                        <input
                          type="checkbox"
                          aria-label="Select visible contacts"
                          checked={allSelected}
                          className="h-4 w-4 accent-teal"
                          onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)))}
                        />
                      </th>
                      <th className="w-7 px-1 py-1.5" aria-label="Core team" />
                      {['name', ...visibleCols].map((k) => (
                        <th
                          key={k}
                          scope="col"
                          className="group whitespace-nowrap px-2.5 py-1.5 font-semibold"
                          aria-sort={view.sort === k ? (view.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-ink">
                              {k === 'name' ? 'Name' : allColumns.find((c) => c.key === k)?.label}
                              {view.sort === k && <span aria-hidden="true">{view.dir === 'asc' ? '↑' : '↓'}</span>}
                            </button>
                            {/* Hide a column from its header (F-262). */}
                            {k !== 'name' && (
                              <button type="button" onClick={() => toggleColumn(k)} title="Hide column"
                                aria-label={`Hide ${allColumns.find((c) => c.key === k)?.label} column`}
                                className="flex h-5 w-5 items-center justify-center rounded text-muted opacity-0 transition hover:bg-paper hover:text-ink focus:opacity-100 group-hover:opacity-100">
                                ×
                              </button>
                            )}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((c) => (
                      <tr
                        key={c.id}
                        onContextMenu={(e) => rowMenu(e, c)}
                        className={cx('border-b border-line/80 last:border-0 hover:bg-paper/50', selected.has(c.id) && 'bg-teal-soft/40')}
                      >
                        <td className="px-2.5 py-1.5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.name}`}
                            checked={selected.has(c.id)}
                            className="h-4 w-4 accent-teal"
                            onChange={() =>
                              setSelected((s) => {
                                const n = new Set(s);
                                n.has(c.id) ? n.delete(c.id) : n.add(c.id);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td className="px-1 py-1.5">
                          <button
                            type="button"
                            disabled={!canWrite}
                            onClick={() => toggleStar(c)}
                            aria-label={c.core_team ? `Remove ${c.name} from core team` : `Add ${c.name} to core team`}
                            className={cx('text-base leading-none', c.core_team ? 'text-ink' : 'text-muted/50 hover:text-muted')}
                          >
                            {c.core_team ? '★' : '☆'}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => navigate(`/contact/${c.id}`)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-teal hover:underline">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-soft text-[10px] font-bold text-teal">
                                {initials(c.name)}
                              </span>
                              <span className="min-w-0 truncate">{c.name}
                                {contactLayout === 'list' && <span className="block truncate text-xs font-normal text-muted">{[companyFor(c)?.name, c.kind].filter(Boolean).join(' · ')}</span>}
                              </span>
                            </button>
                            {c.do_not_call && (
                              <Tag tone="danger" title="Do not call (hard block)">
                                DNC
                              </Tag>
                            )}
                          </div>
                        </td>
                        {visibleCols.map((k) => (
                          <td key={k} className="whitespace-nowrap px-2.5 py-1.5">
                            {renderCell(c, k)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length === 0 && (
                  <p className="p-4 text-center text-[13px] text-muted">
                    {contacts.data?.length ? 'No contacts match.' : 'No contacts yet. Add your agents, broker, solicitor and trades.'}
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-between border-t border-line px-2.5 py-1.5 text-[11px] text-muted">
              <span className="tabular-nums" role="status">{contactLimit < rows.length ? contactLimit+' of ' : ''}{rows.length} contacts</span>
              {contactLimit < rows.length && <Button size="sm" onClick={() => setContactLimit(n => n+PAGE_SIZE)}>Show more contacts</Button>}
              <span className="hidden sm:inline">Click a column name to sort · right-click a row for actions</span>
            </div>
          </Card>
        </>
      )}
      {menu.element}
      {editing && (
        <ContactModal
          contact={editing.id ? editing : null}
          lists={lists.data}
          defs={customDefs}
          companies={companyList}
          onClose={() => setEditing(null)}
          onSaved={(c, meta) => {
            setEditing(null);
            contacts.reload();
            if (meta?.createdCompany) {
              companies.reload();
              const msg = `Created company '${meta.createdCompany.name}'`;
              if (!editing.id) {
                try { sessionStorage.setItem('nectaros:contact-toast', msg); } catch { /* ignore */ }
              } else {
                setCompanyToast(msg);
              }
            }
            if (!editing.id) navigate(`/contact/${c.id}`);
          }}
        />
      )}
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
      <div className="border-b border-line px-3 py-2.5">
        <h2 className="text-[14px] font-semibold">Archive</h2>
        <p className="text-xs text-muted">Deleted contacts stay here for {days} days, then go for good.</p>
      </div>
      <div className="px-2.5"><ErrorNotice error={error || list.error} /></div>
      {list.loading ? <Loading /> : (list.data || []).length === 0 ? <p className="p-4 text-center text-[13px] text-muted">The archive is empty.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                <th className="px-2.5 py-1.5 font-semibold">Name</th>
                <th className="px-2.5 py-1.5 font-semibold">Deleted</th>
                <th className="px-2.5 py-1.5 font-semibold">Removed for good</th>
                <th className="px-2.5 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id} className="border-b border-line/80 last:border-0 hover:bg-paper/50">
                  <td className="px-2.5 py-1.5">
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-muted">{[c.kind, c.company].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-1.5">{dayMonth(c.deleted_at.slice(0, 10))}</td>
                  <td className="whitespace-nowrap px-2.5 py-1.5">{dayMonth(goesOn(c))}</td>
                  <td className="px-2.5 py-1.5 text-right">
                    {canWrite && (
                      <span className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => run(() => api.post(`/api/contacts/${c.id}/restore`))}>Restore</Button>
                        <Button size="sm" variant="danger" onClick={async () => {
                          if (!(await confirmDialog({
                            title: 'Delete permanently',
                            message: `Delete ${c.name} for good? This can't be undone.`,
                            confirmLabel: 'Delete',
                            cancelLabel: 'Cancel',
                            danger: true,
                          }))) return;
                          run(() => api.del(`/api/contacts/${c.id}?permanent=true`));
                        }}>Delete for good</Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function ContactModal({ contact, lists, defs, companies: companiesProp, onClose, onSaved }) {
  const loadedCompanies = useLoad(
    () => (companiesProp !== undefined ? Promise.resolve(companiesProp) : api.get('/api/companies', { sort: 'name', limit: 5000 })),
    companiesProp !== undefined ? 'provided' : 'modal-companies',
  );
  const companyList = companiesProp ?? loadedCompanies.data ?? [];
  const companyOptions = useMemo(() => [{ value:'', label:'— None —' }, ...companyList.map(co => ({
    value:co.id, label:co.kind ? co.name+' · '+co.kind : co.name,
  }))], [companyList]);
  const {isOwner}=useSession();
  const isEdit = Boolean(contact?.id);
  const [scanning,setScanning]=useState(false);
  async function scan(file){
    if(!file) return;
    setScanning(true);setError(null);
    try{
      const photo=await window.createImageBitmap(file);
      const factor=Math.min(1,1500/Math.max(photo.width,photo.height));
      const canvas=document.createElement('canvas');
      canvas.width=photo.width*factor;canvas.height=photo.height*factor;
      canvas.getContext('2d').drawImage(photo,0,0,canvas.width,canvas.height);
      photo.close();
      const result=await api.post('/api/ai/scan-contact',{image:canvas.toDataURL('image/jpeg',0.82)});
      setForm(current=>({...current,...Object.fromEntries(Object.entries(result).filter(([key])=>!current[key]))}));
    }catch(e){setError(e);} finally {setScanning(false);}
  }
  const [form, setForm] = useState(() => ({
    name: contact?.name || '', kind: contact?.kind || 'Other',
    company_id: contact?.company_id || '', company: contact?.company || '',
    email: contact?.email || '', phone: contact?.phone || '',
    preferred_channel: contact?.preferred_channel || '', do_not_call: !!contact?.do_not_call,
    trades: contact?.trades || [], tags: (contact?.tags || []).join(', '), core_team: !!contact?.core_team, custom: contact?.custom || {},
    follow_up_days: contact?.follow_up_days ?? '', next_follow_up_on: contact?.next_follow_up_on || '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const pickCompany = (companyId) => {
    const picked = companyList.find((x) => x.id === companyId);
    const prev = companyList.find((x) => x.id === form.company_id);
    set({
      company_id: companyId,
      company: picked ? picked.name : form.company === prev?.name ? '' : form.company,
    });
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = companiesProp === undefined && loadedCompanies.loading
        ? await api.get('/api/companies', { sort: 'name', limit: 5000 })
        : companyList;
      const typedName = form.company.trim();
      let companyId = form.company_id || null;
      let companyName = typedName;
      let createdCompany = null;
      if (typedName) {
        const picked = companyId ? list.find((x) => x.id === companyId) : null;
        if (!picked || picked.name?.trim().toLowerCase() !== typedName.toLowerCase()) {
          const existing = list.find((x) => x.name?.trim().toLowerCase() === typedName.toLowerCase());
          if (existing) {
            companyId = existing.id;
            companyName = existing.name;
          } else {
            createdCompany = await api.post('/api/companies', { name: typedName });
            companyId = createdCompany.id;
            companyName = createdCompany.name;
          }
        } else {
          companyName = picked.name;
        }
      } else if (companyId) {
        const picked = list.find((x) => x.id === companyId);
        companyName = picked?.name || '';
      }
      const body = {
        ...form,
        company_id: companyId,
        company: companyName,
        preferred_channel: form.preferred_channel || null,
        do_not_call: !!form.do_not_call,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        follow_up_days: form.follow_up_days === '' || form.follow_up_days === null ? null : Math.max(0, Math.round(Number(form.follow_up_days)) || 0),
        next_follow_up_on: form.next_follow_up_on || null,
      };
      const saved = isEdit ? await api.patch(`/api/contacts/${contact.id}`, body) : await api.post('/api/contacts', body);
      onSaved(saved, { createdCompany });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open wide title={isEdit ? 'Edit contact' : 'New contact'} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          {!isEdit && isOwner && <label className="cursor-pointer rounded-xl border border-dashed border-teal p-3 text-sm text-teal sm:col-span-2">
            {scanning?'Reading photo…':'Scan contact with AI'} · Send photo to your selected agent and review before saving
            <input className="block w-full text-xs" type="file" accept="image/*" capture="environment" disabled={scanning} onChange={e=>scan(e.target.files[0])}/>
          </label>}
          <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
          <Select label="Type" value={form.kind} onChange={(v) => set({ kind: v })} options={(lists?.contact_kinds || ['Other']).map((k) => ({ value: k, label: k }))} />
          <Select
            label="Attached company"
            value={form.company_id}
            onChange={pickCompany}
            options={companyOptions}
          />
          <div>
            <TextInput
              label="Company name"
              list="contact-company-options"
              hint="Matches existing company or creates a new one automatically"
              value={form.company}
              onChange={(v) => {
                const match = companyList.find((x) => x.name?.trim().toLowerCase() === v.trim().toLowerCase());
                set({ company: v, company_id: match ? match.id : '' });
              }}
            />
            <datalist id="contact-company-options">
              {companyList.map((co) => <option key={co.id} value={co.name} />)}
            </datalist>
          </div>
          <TextInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} />
          <TextInput label="Phone" value={form.phone} onChange={(v) => set({ phone: v })} />
          <Select
            label="Preferred channel"
            value={form.preferred_channel}
            onChange={(v) => set({ preferred_channel: v })}
            options={[
              { value: '', label: 'No preference' },
              { value: 'email', label: 'Email' },
              { value: 'sms', label: 'SMS' },
              { value: 'call', label: 'Phone call' },
            ]}
          />
          <TextInput label="Tags" hint="Separate with commas" value={form.tags} onChange={(v) => set({ tags: v })} />
          {isEdit && <><TextInput label="Follow up every (days)" hint="Blank uses the cadence for this type (Settings > Rules)" inputMode="numeric" value={String(form.follow_up_days ?? '')} onChange={(v) => set({ follow_up_days: v.replace(/[^0-9]/g, '') })} />
          <TextInput label="Next follow-up on" type="date" hint="Overrides the cadence once" value={form.next_follow_up_on} onChange={(v) => set({ next_follow_up_on: v })} /></>}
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
        <Toggle label="Do not call (hard block)" hint="Blocks automated outbound calls to this contact." checked={form.do_not_call} onChange={(v) => set({ do_not_call: v })} />
        <CustomFieldInputs defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      </div>
    </Modal>
  );
}

export function CompanyModal({ company, lists, defs, onClose, onSaved }) {
  const isEdit = Boolean(company?.id);
  const [form, setForm] = useState(() => ({
    name: company?.name || '',
    kind: company?.kind || '',
    email: company?.email || '',
    phone: company?.phone || '',
    website: company?.website || '',
    address: company?.address || '',
    tags: (company?.tags || []).join(', '),
    notes: company?.notes || '',
    custom: company?.custom || {},
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const kindSuggestions = lists?.contact_kinds || ['Estate agent', 'Letting agent', 'Broker', 'Lender', 'Solicitor', 'Surveyor', 'Accountant', 'Contractor', 'Other'];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...form,
        name: form.name.trim(),
        kind: form.kind.trim() || null,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        website: form.website.trim() || null,
        address: form.address.trim() || null,
        notes: form.notes.trim() || null,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      };
      onSaved(isEdit ? await api.patch(`/api/companies/${company.id}`, body) : await api.post('/api/companies', body));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open wide title={isEdit ? 'Edit company' : 'New company'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Company name" value={form.name} onChange={(v) => set({ name: v })} />
          <div>
            <TextInput label="Type" list="company-kind-options" placeholder="e.g. Estate agent, Contractor" value={form.kind} onChange={(v) => set({ kind: v })} />
            <datalist id="company-kind-options">
              {kindSuggestions.map((k) => <option key={k} value={k} />)}
            </datalist>
          </div>
          <TextInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} />
          <TextInput label="Phone" value={form.phone} onChange={(v) => set({ phone: v })} />
          <TextInput label="Website" placeholder="https://example.co.uk" value={form.website} onChange={(v) => set({ website: v })} />
          <TextInput label="Tags" hint="Separate with commas" value={form.tags} onChange={(v) => set({ tags: v })} />
          <TextInput className="sm:col-span-2" label="Address" value={form.address} onChange={(v) => set({ address: v })} />
        </div>
        <TextArea label="Notes" rows={3} value={form.notes} onChange={(v) => set({ notes: v })} />
        <CustomFieldInputs defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      </div>
    </Modal>
  );
}
