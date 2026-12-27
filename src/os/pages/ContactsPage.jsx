// CRM table, HubSpot style: choose columns (custom fields included), sort, filter by trade,
// star the core team, save views, act on many rows at once.
import EnrolRecords from '../components/EnrolRecords.jsx';
import { useMemo, useRef, useState } from 'react';
import { Button, Card, EmptyState, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx, Chip, IconButton, TextButton, Heading, tabClass, DataTable, Input, Picker, Glyph, StarButton, Info } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import InlineCell from '../components/InlineCell.jsx';
import RecordDrawer from '../components/RecordDrawer.jsx';
import { navigate, useNewLink } from '../../router.js';
import ObjectActions from '../components/ObjectActions.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, ErrorNotice, PageHeader, RequireServer, SkeletonTable, formatCustom, useContextMenu, useFieldDefs } from '../components.jsx';
import { dayMonth, initials } from '../format.js';
import { ownerName } from '../components/RecordOwner.jsx';

import { companyLookup, tradeCounts } from '../../lib/contactDirectory.js';
import FormModal, { Fields, More, Rows } from '../components/FormModal.jsx';
import { needsOwnFields } from '../../lib/formWords.js';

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
  { key: 'owner_user_id', label: 'Record owner' },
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
  'Estate agent': 'bg-brand-soft text-brand',
  'Letting agent': 'bg-sky-50 text-sky-800',
  Tradesperson: 'bg-amber-50 text-amber-800',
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
  const [selected, setSelected] = useState(new Set());
  const [enrolling, setEnrolling] = useState(false);
  const [editing, setEditing] = useState(null);
  useNewLink('contact', () => setEditing({}));
  const [error, setError] = useState(null);
  const [showArchive, setShowArchive] = useState(false);
  const [contactLayout, setContactLayout] = useState(defaultLayout);
  const [companyLayout, setCompanyLayout] = useState(defaultLayout);
  const [companyQ, setCompanyQ] = useState('');
  const [companySort, setCompanySort] = useState({ key: 'name', dir: 'asc' });
  const [editingCompany, setEditingCompany] = useState(null);
  const [companyError, setCompanyError] = useState(null);
  const [companyToast, setCompanyToast] = useState('');
  const [peek, setPeek] = useState(null);
  const menu = useContextMenu();
  const canWrite = session.isOwner || session.me?.write?.length > 0;
  const recipes = session.isOwner && session.can('recipes');

  // Delete = archive. Archived contacts are deleted for good after Settings > archive.contactDays.
  const archive = async (ids) => {
    const names = ids.map((id) => contactById.get(id)?.name).filter(Boolean);
    if (!(await confirmDialog({
      title: `Delete ${names.length === 1 ? names[0] : `${names.length} contacts`}?`,
      message: 'You can bring them back from the Contacts archive for 90 days.',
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
        recipes && { label: 'Enrol in a recipe', onClick: () => setEnrolling(true) },
        { label: 'Export CSV', onClick: exportCsv },
        canWrite && 'divider',
        canWrite && { label: `Delete ${selected.size} contacts`, danger: true, onClick: () => archive([...selected]) },
      ]);
      return;
    }
    menu.openAt(e, [
      { label: 'Quick peek', onClick: () => setPeek({ type: 'contact', id: c.id }) },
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
      title: `Delete ${co.name}?`,
      message: 'The people in it stay in Contacts.',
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
      { label: 'Quick peek', onClick: () => setPeek({ type: 'company', id: co.id }) },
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
  const saveView = async () => {
    const name = await promptDialog({ title: 'Save this view', label: 'View name', value: view.name === 'All' ? '' : view.name, confirmLabel: 'Save view' });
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
      const v = k.startsWith('custom.') ? c.custom?.[k.slice(7)] : k === 'owner_user_id' ? ownerName(session, c[k]) : c[k];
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

  const saveContactInline = async (c, patch) => {
    await api.patch(`/api/contacts/${c.id}`, patch);
    contacts.reload();
    toastSaved('Contact updated');
  };
  const saveCompanyInline = async (co, patch) => {
    await api.patch(`/api/companies/${co.id}`, patch);
    companies.reload();
    toastSaved('Company updated');
  };

  const renderCell = (c, key) => {
    const col = allColumns.find((x) => x.key === key);
    if (col?.def) return formatCustom(col.def, c.custom?.[col.def.key]);
    switch (key) {
      case 'kind':
        return <span className={cx('chip', KIND_TONE[c.kind] || 'bg-paper text-ink/80')}>{c.kind}</span>;
      case 'company': {
        const co = companyFor(c);
        const label = co?.name || c.company;
        if (!label) return '—';
        return co?.id ? (
          <a href={companyHref(co)} className="font-medium text-ink hover:underline">
            {label}
          </a>
        ) : (
          label
        );
      }
      case 'email':
        return (
          <InlineCell
            field="email"
            type="email"
            label={`${c.name} email`}
            value={c.email || ''}
            display={c.email ? <a href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()} className="text-ink hover:underline">{c.email}</a> : '—'}
            canEdit={canWrite}
            onSave={(patch) => saveContactInline(c, patch)}
          />
        );
      case 'phone':
        return (
          <InlineCell
            field="phone"
            type="tel"
            label={`${c.name} phone`}
            value={c.phone || ''}
            display={c.phone && !c.do_not_call ? <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()} className="text-ink hover:underline">{c.phone}</a> : c.phone || '—'}
            canEdit={canWrite}
            onSave={(patch) => saveContactInline(c, patch)}
          />
        );
      case 'next_follow_up_on':
        return (
          <InlineCell
            field="next_follow_up_on"
            type="date"
            label={`${c.name} next follow-up`}
            value={c.next_follow_up_on || ''}
            display={c.next_follow_up_on ? dayMonth(c.next_follow_up_on) : '—'}
            canEdit={canWrite}
            onSave={(patch) => saveContactInline(c, patch)}
          />
        );
      case 'trades':
      case 'tags':
        return c[key]?.length ? (
          <span className="flex flex-wrap gap-1">
            {c[key].map((t) => <span key={t} className={cx('chip', key === 'trades' ? 'bg-amber-50 text-amber-800' : 'bg-paper text-ink/80')}>{t}</span>)}
          </span>
        ) : '—';
      case 'owner_user_id':
        return ownerName(session, c[key]) || '—';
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
        <Input
          type="search"
          value={companyQ}
          onChange={(e) => { setCompanyQ(e.target.value); setCompanyLimit(PAGE_SIZE); }}
          placeholder="Search companies"
          aria-label="Search companies"
          className="min-w-[160px] flex-1"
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
        <div className="p-3 sm:p-4"><SkeletonTable rows={6} cols={4} /></div>
      ) : companyLayout === 'cards' ? (
        companyRows.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted">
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
                  className="panel flex flex-col gap-1.5 p-2.5 transition hover:border-brand/40 hover:shadow-card-hover"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a href={companyHref(co)} className="flex min-w-0 items-center gap-2 text-left font-semibold text-ink hover:text-brand hover:underline">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-2xs font-bold text-brand">{initials(co.name)}</span>
                      <span className="truncate text-sm">{co.name}</span>
                    </a>
                    <div className="flex shrink-0 items-center gap-1">
                      <a
                        href={companyHref(co)}
                        className="chip bg-paper tabular-nums text-brand ring-1 ring-inset ring-line hover:bg-brand-soft"
                        title="Attached contacts"
                      >
                        {count}
                      </a>
                      <IconButton icon="more" label={`Actions for ${co.name}`} onClick={(e) => { e.stopPropagation(); companyMenu(e, co); }} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {co.kind && (
                      <span className={cx('chip', KIND_TONE[co.kind] || 'bg-paper text-ink/80')}>
                        {co.kind}
                      </span>
                    )}
                    {co.tags?.map((t) => (
                      <span key={t} className="chip bg-paper text-ink/80">
                        {t}
                      </span>
                    ))}
                  </div>
                  {(co.email || co.phone || co.website) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                      {co.phone && <a href={`tel:${co.phone}`} className="truncate text-ink hover:underline">{co.phone}</a>}
                      {co.email && <a href={`mailto:${co.email}`} className="truncate text-ink hover:underline">{co.email}</a>}
                      {co.website && (
                        <a href={companyUrl(co.website)} target="_blank" rel="noreferrer" className="truncate text-ink hover:underline">
                          {co.website.replace(/^https?:\/\//i, '')}
                        </a>
                      )}
                    </div>
                  )}
                  {canWrite && (
                    <div className="mt-auto flex items-center justify-end">
                      <IconButton icon="more" label={`Actions for ${co.name}`} onClick={(e) => companyMenu(e, co)} />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : (
        <div className="overflow-x-auto">
          <DataTable>
            <thead>
              <tr>
                {[
                  ['name', 'Name'],
                  ['kind', 'Type'],
                  ['contacts', 'Contacts'],
                  ['email', 'Email'],
                  ['phone', 'Phone'],
                  ['website', 'Website'],
                  ['tags', 'Tags'],
                  ...(session.accounts.length > 1 ? [['owner_user_id', 'Record owner']] : []),
                ].map(([key, label]) => (
                  <th
                    key={key}
                    scope="col"
                    className="whitespace-nowrap"
                    aria-sort={companySort.key === key ? (companySort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    <button type="button" onClick={() => sortCompaniesBy(key)} className="inline-flex items-center gap-1 hover:text-ink">
                      {label}
                      {companySort.key === key && <Glyph name={companySort.dir === 'asc' ? 'up' : 'down'} className="!h-3 !w-3" />}
                    </button>
                  </th>
                ))}
                {canWrite && <th scope="col" className="whitespace-nowrap text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {companyRows.slice(0,companyLimit).map((co) => {
                const count = contactCountByCompany.get(co.id) || 0;
                return (
                  <tr key={co.id} onContextMenu={(e) => companyMenu(e, co)} className="hover:bg-paper/50">
                    <td className="whitespace-nowrap">
                      <a href={companyHref(co)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-brand hover:underline">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-2xs font-bold text-brand">{initials(co.name)}</span>
                        {co.name}
                      </a>
                    </td>
                    <td className="whitespace-nowrap">
                      {co.kind ? (
                        <span className={cx('chip', KIND_TONE[co.kind] || 'bg-paper text-ink/80')}>{co.kind}</span>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap tabular-nums">
                      <a href={companyHref(co)} className="font-medium text-ink hover:underline">
                        {count}
                      </a>
                    </td>
                    <td className="whitespace-nowrap">
                      <InlineCell
                        field="email"
                        type="email"
                        label={`${co.name} email`}
                        value={co.email || ''}
                        display={co.email ? <a href={`mailto:${co.email}`} onClick={(e) => e.stopPropagation()} className="text-ink hover:underline">{co.email}</a> : '—'}
                        canEdit={canWrite}
                        onSave={(patch) => saveCompanyInline(co, patch)}
                      />
                    </td>
                    <td className="whitespace-nowrap">
                      <InlineCell
                        field="phone"
                        type="tel"
                        label={`${co.name} phone`}
                        value={co.phone || ''}
                        display={co.phone ? <a href={`tel:${co.phone}`} onClick={(e) => e.stopPropagation()} className="text-ink hover:underline">{co.phone}</a> : '—'}
                        canEdit={canWrite}
                        onSave={(patch) => saveCompanyInline(co, patch)}
                      />
                    </td>
                    <td className="whitespace-nowrap">
                      {co.website ? (
                        <a href={companyUrl(co.website)} target="_blank" rel="noreferrer" className="text-ink hover:underline">
                          {co.website.replace(/^https?:\/\//i, '')}
                        </a>
                      ) : '—'}
                    </td>
                    <td className="whitespace-nowrap">
                      {co.tags?.length ? (
                        <span className="flex flex-wrap gap-1">
                          {co.tags.map((t) => <span key={t} className="chip bg-paper text-ink/80">{t}</span>)}
                        </span>
                      ) : '—'}
                    </td>
                    {session.accounts.length > 1 && <td className="whitespace-nowrap">{ownerName(session, co.owner_user_id) || '—'}</td>}
                    {canWrite && (
                      <td className="whitespace-nowrap text-right">
                        <span className="inline-flex items-center gap-0.5">
                          <IconButton icon="eye" label={`Quick peek ${co.name}`} onClick={() => setPeek({ type: 'company', id: co.id })} />
                          <IconButton icon="more" label={`Actions for ${co.name}`} onClick={(e) => companyMenu(e, co)} />
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
          {companyRows.length === 0 && (
            <p className="p-4 text-center text-sm text-muted">
              {companyList.length ? 'No companies match.' : 'No companies yet. Add agencies, brokers, solicitors and contractors.'}
            </p>
          )}
        </div>
      )}
      <div className="flex justify-between border-t border-line px-2.5 py-1.5 text-2xs text-muted">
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
          main={canWrite && { label: 'New company', onClick: () => setEditingCompany({}) }}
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
        <RecordDrawer
          type={peek?.type}
          id={peek?.id}
          ids={companyRows.map((x) => x.id)}
          onClose={() => setPeek(null)}
          onPickId={(nextId) => setPeek((p) => (p ? { ...p, id: nextId } : null))}
          onSaved={() => { companies.reload(); contacts.reload(); }}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        menu={[{ label: showArchive ? 'All contacts' : 'Archive', onClick: () => setShowArchive((a) => !a) }]}
        main={canWrite && !showArchive && { label: 'New contact', onClick: () => setEditing({}) }}
      />
      {companyToast && (
        <div className="mb-2">
          <Notice tone="success">
            <div className="flex items-center justify-between gap-2">
              <span>{companyToast}</span>
              <IconButton icon="close" label="Dismiss" onClick={() => setCompanyToast('')} />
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
                    className={cx('-mb-px', tabClass(on))}
                  >
                    {v.name} {!saved && <span className="text-2xs tabular-nums text-muted">{viewCounts.get(v.name)}</span>}
                  </button>
                  {saved && on && (
                    <IconButton label={`Delete view ${v.name}`} onClick={() => deleteView(v.name)} />
                  )}
                </span>
              );
            })}
            <TextButton className="shrink-0 whitespace-nowrap px-2.5" onClick={saveView}>Save view</TextButton>
          </div>

          {/* Trade chips only matter on the Trades view (F-261). */}
          {(view.filter?.kinds?.includes('Tradesperson') || trade) && <div className="no-scrollbar mb-2 flex items-center gap-1 overflow-x-auto sm:flex-wrap">
            <span className="mr-1 shrink-0 text-xs font-medium text-muted">Trade</span>
            {trades.map((t) => (
              <Chip active={trade === t}
                key={t}
                onClick={() => { setTrade(trade === t ? null : t); setContactLimit(PAGE_SIZE); setSelected(new Set()); }}
              >
                {t} <span className="opacity-70">{counts.get(t) || 0}</span>
              </Chip>
            ))}
            {session.isAdmin && (
              <a href="#/settings/lists" className="ml-1 shrink-0 whitespace-nowrap text-xs font-medium text-ink underline decoration-edge underline-offset-2">
                Edit
              </a>
            )}
          </div>}

          <Card padded={false}>
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-line px-2.5 py-2">
              <Input
                type="search"
                value={q}
                onChange={(e) => { setQ(e.target.value); setContactLimit(PAGE_SIZE); setSelected(new Set()); }}
                placeholder="Search contacts"
                aria-label="Search contacts"
                className="min-w-0 flex-1"
              />
              {(q || trade || view.name !== 'All') && <Button size="sm" onClick={() => {setQ(''); applyView(DEFAULT_VIEW);}}>Reset</Button>}
              <Segmented
                size="sm"
                label="Contacts layout"
                value={contactLayout}
                onChange={(layout) => { setContactLayout(layout); }}
                options={[
                  { value: 'list', label: 'List' },
                  { value: 'table', label: 'Table' },
                  { value: 'cards', label: 'Cards' },
                ]}
              />
              {contactLayout === 'table' && (
                <ObjectActions size="sm" label="Add column">
                  {allColumns.filter((c) => !view.columns.includes(c.key)).map((c) => (
                    <button key={c.key} type="button" onClick={() => toggleColumn(c.key)}>
                      <Glyph name="add" className="text-muted" />
                      <span className="min-w-0 flex-1 truncate">{c.label}</span>
                      {c.def && <span className="text-xs font-normal text-muted">Custom</span>}
                    </button>
                  ))}
                  {allColumns.every((c) => view.columns.includes(c.key)) && <p className="px-2.5 py-1.5 text-xs text-muted">Every field is already shown.</p>}
                  {session.isAdmin && <><hr className="border-line" /><a href="#/settings/fields"><Glyph name="settings" className="text-muted" />New custom field</a></>}
                </ObjectActions>
              )}
            </div>
            {selected.size > 0 && canWrite && (
              <div className="no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto bg-solid px-3 py-2">
                <span className="mr-1 shrink-0 whitespace-nowrap text-xs font-semibold text-brand-bright">{selected.size} selected</span>
                <Button size="sm" variant="inverse" onClick={() => patchMany(() => ({ core_team: false }))}>
                  Remove from core team
                </Button>
                <Picker look="bare"
                  aria-label="Tag trade"
                  className="h-7 shrink-0 rounded-lg border-0 bg-white/10 px-2 text-xs text-white"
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
                </Picker>
                <Button
                  size="sm"
                  variant="inverse"
                  onClick={async () => {
                    const t = await promptDialog({ title: 'Add a tag', label: 'Tag', confirmLabel: 'Add tag' });
                    if (t) patchMany((c) => (c.tags?.includes(t) ? null : { tags: [...(c.tags || []), t] }));
                  }}
                >
                  Add tag
                </Button>
                {recipes && <Button size="sm" variant="inverse" onClick={() => setEnrolling(true)}>Enrol in a recipe</Button>}
                <Button size="sm" variant="inverse" onClick={exportCsv}>
                  Export CSV
                </Button>
                <Button size="sm" variant="danger" onClick={() => archive([...selected])}>
                  Delete
                </Button>
                <div className="ml-auto shrink-0">
                  <Button size="sm" variant="primary" onClick={() => patchMany(() => ({ core_team: true }))}>
                    Add to core team
                  </Button>
                </div>
              </div>
            )}
            {enrolling && <EnrolRecords recordType="contact" recordIds={[...selected]} onClose={() => setEnrolling(false)} />}
            <div className="px-2.5">
              <ErrorNotice error={error || contacts.error} />
            </div>
            {contacts.loading ? (
              <div className="p-3 sm:p-4"><SkeletonTable rows={6} cols={5} /></div>
            ) : contactLayout === 'cards' ? (
              rows.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted">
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
                          'flex flex-col gap-1.5 rounded-xl border p-2.5 shadow-card transition hover:border-brand/40 hover:shadow-card-hover',
                          selected.has(c.id) ? 'border-brand/50 bg-brand-soft/30' : 'border-line bg-surface',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <input
                              type="checkbox"
                              aria-label={`Select ${c.name}`}
                              checked={selected.has(c.id)}
                              className="h-4 w-4 shrink-0 accent-brand"
                              onChange={() =>
                                setSelected((s) => {
                                  const n = new Set(s);
                                  n.has(c.id) ? n.delete(c.id) : n.add(c.id);
                                  return n;
                                })
                              }
                            />
                            <StarButton on={!!c.core_team} disabled={!canWrite} onClick={() => toggleStar(c)} label={c.core_team ? `Remove ${c.name} from core team` : `Add ${c.name} to core team`} />
                            <button
                              type="button"
                              onClick={() => navigate(`/contact/${c.id}`)}
                              className="flex min-w-0 items-center gap-2 text-left font-semibold text-ink hover:text-brand hover:underline"
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-2xs font-bold text-brand">
                                {initials(c.name)}
                              </span>
                              <span className="truncate text-sm">{c.name}</span>
                            </button>
                            {c.do_not_call && (
                              <Tag tone="danger" title="Do not call (hard block)">
                                DNC
                              </Tag>
                            )}
                          </div>
                          <IconButton icon="more" label={`Actions for ${c.name}`} onClick={(e) => { e.stopPropagation(); rowMenu(e, c); }} />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {c.kind && (
                            <span className={cx('chip', KIND_TONE[c.kind] || 'bg-paper text-ink/80')}>
                              {c.kind}
                            </span>
                          )}
                          {companyLabel && (
                            co?.id ? (
                              <a href={companyHref(co)} className="truncate font-medium text-ink hover:underline">
                                {companyLabel}
                              </a>
                            ) : (
                              <span className="truncate text-muted">{companyLabel}</span>
                            )
                          )}
                        </div>
                        {(c.phone || c.email) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                            {c.phone && <a href={`tel:${c.phone}`} className="truncate text-ink hover:underline">{c.phone}</a>}
                            {c.email && <a href={`mailto:${c.email}`} className="truncate text-ink hover:underline">{c.email}</a>}
                          </div>
                        )}
                        {(c.trades?.length > 0 || c.tags?.length > 0) && (
                          <div className="flex flex-wrap gap-1">
                            {(c.trades || []).map((t) => (
                              <span key={t} className="chip bg-amber-50 text-amber-800">
                                {t}
                              </span>
                            ))}
                            {(c.tags || []).map((t) => (
                              <span key={t} className="chip bg-paper text-ink/80">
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
                <DataTable>
                  <thead>
                    <tr>
                      <th className="w-8">
                        <input
                          type="checkbox"
                          aria-label="Select visible contacts"
                          checked={allSelected}
                          className="h-4 w-4 accent-brand"
                          onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)))}
                        />
                      </th>
                      <th className="w-7"><span className="sr-only">Core team</span></th>
                      {['name', ...visibleCols].map((k) => (
                        <th
                          key={k}
                          scope="col"
                          className="group whitespace-nowrap"
                          aria-sort={view.sort === k ? (view.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-ink">
                              {k === 'name' ? 'Name' : allColumns.find((c) => c.key === k)?.label}
                              {view.sort === k && <Glyph name={view.dir === 'asc' ? 'up' : 'down'} className="!h-3 !w-3" />}
                            </button>
                            {/* Hide a column from its header (F-262). */}
                            {k !== 'name' && (
                              <IconButton icon="close" label={`Hide ${allColumns.find((c) => c.key === k)?.label} column`} onClick={() => toggleColumn(k)} className="opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60" />
                            )}
                          </span>
                        </th>
                      ))}
                      <th className="w-9"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((c) => (
                      <tr
                        key={c.id}
                        onContextMenu={(e) => rowMenu(e, c)}
                        className={cx('hover:bg-paper/50', selected.has(c.id) && 'bg-brand-soft/40')}
                      >
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.name}`}
                            checked={selected.has(c.id)}
                            className="h-4 w-4 accent-brand"
                            onChange={() =>
                              setSelected((s) => {
                                const n = new Set(s);
                                n.has(c.id) ? n.delete(c.id) : n.add(c.id);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td>
                          <StarButton on={!!c.core_team} disabled={!canWrite} onClick={() => toggleStar(c)} label={c.core_team ? `Remove ${c.name} from core team` : `Add ${c.name} to core team`} />
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => navigate(`/contact/${c.id}`)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-brand hover:underline">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-2xs font-bold text-brand">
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
                          <td key={k} className="whitespace-nowrap">
                            {renderCell(c, k)}
                          </td>
                        ))}
                        <td className="text-right">
                          <span className="inline-flex items-center gap-0.5">
                            <IconButton icon="eye" label={`Quick peek ${c.name}`} onClick={() => setPeek({ type: 'contact', id: c.id })} />
                            <IconButton icon="more" label={`Actions for ${c.name}`} onClick={(e) => rowMenu(e, c)} />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
                {rows.length === 0 && (
                  <p className="p-4 text-center text-sm text-muted">
                    {contacts.data?.length ? 'No contacts match.' : 'No contacts yet. Add your agents, broker, solicitor and trades.'}
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-between border-t border-line px-2.5 py-1.5 text-2xs text-muted">
              <span className="tabular-nums" role="status">{contactLimit < rows.length ? contactLimit+' of ' : ''}{rows.length} contact{rows.length === 1 ? "" : "s"}</span>
              {contactLimit < rows.length && <Button size="sm" onClick={() => setContactLimit(n => n+PAGE_SIZE)}>Show more contacts</Button>}
              <span className="hidden sm:inline">Click a column name to sort</span>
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
      <RecordDrawer
        type={peek?.type}
        id={peek?.id}
        ids={visible.map((x) => x.id)}
        onClose={() => setPeek(null)}
        onPickId={(nextId) => setPeek((p) => (p ? { ...p, id: nextId } : null))}
        onSaved={() => { contacts.reload(); companies.reload(); }}
      />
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
        <Heading as="h2">Archive</Heading>
        <p className="text-xs text-muted">Deleted contacts stay here for {days} days, then go for good.</p>
      </div>
      <div className="px-2.5"><ErrorNotice error={error || list.error} /></div>
      {list.loading ? <div className="p-3 sm:p-4"><SkeletonTable rows={4} cols={4} /></div> : (list.data || []).length === 0 ? <EmptyState icon="archive" title="The archive is empty." /> : (
        <div className="overflow-x-auto">
          <DataTable>
            <thead>
              <tr>
                <th>Name</th>
                <th>Deleted</th>
                <th>Removed for good</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id} className="hover:bg-paper/50">
                  <td>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-muted">{[c.kind, c.company].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="whitespace-nowrap">{dayMonth(c.deleted_at.slice(0, 10))}</td>
                  <td className="whitespace-nowrap">{dayMonth(goesOn(c))}</td>
                  <td className="text-right">
                    {canWrite && (
                      <span className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => run(() => api.post(`/api/contacts/${c.id}/restore`))}>Restore</Button>
                        <Button size="sm" variant="danger" onClick={async () => {
                          if (!(await confirmDialog({
                            title: `Delete ${c.name} for good?`,
                            message: 'You can’t undo this.',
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
          </DataTable>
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
  const {isOwner}=useSession();
  const isEdit = Boolean(contact?.id);
  const [scanning,setScanning]=useState(false);
  const photo=useRef(null);
  async function scan(file){
    if(!file) return;
    setScanning(true);setError(null);
    try{
      const shot=await window.createImageBitmap(file);
      const factor=Math.min(1,1500/Math.max(shot.width,shot.height));
      const canvas=document.createElement('canvas');
      canvas.width=shot.width*factor;canvas.height=shot.height*factor;
      canvas.getContext('2d').drawImage(shot,0,0,canvas.width,canvas.height);
      shot.close();
      const result=await api.post('/api/ai/scan-contact',{image:canvas.toDataURL('image/jpeg',0.82)});
      setForm(current=>({...current,...Object.fromEntries(Object.entries(result).filter(([key])=>!current[key]))}));
    }catch(e){setError(e);} finally {setScanning(false);}
  }
  const [form, setForm] = useState(() => ({
    name: contact?.name || '', kind: contact?.kind || 'Other',
    company_id: contact?.company_id || '', company: contact?.company || '',
    email: contact?.email || '', phone: contact?.phone || '',
    preferred_channel: contact?.preferred_channel || '', do_not_call: !!contact?.do_not_call,
    owner_user_id: contact ? contact.owner_user_id ?? null : undefined,
    trades: contact?.trades || [], tags: (contact?.tags || []).join(', '), core_team: !!contact?.core_team, custom: contact?.custom || {},
    follow_up_days: contact?.follow_up_days ?? '', next_follow_up_on: contact?.next_follow_up_on || '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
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
      toastSaved();
      onSaved(saved, { createdCompany });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const typedCompany = (v) => set({ company: v, company_id: companyList.find((x) => x.name?.trim().toLowerCase() === v.trim().toLowerCase())?.id || '' });
  return (
    <FormModal title={isEdit ? 'Edit contact' : 'New contact'} owner={{ value: form.owner_user_id, onChange: (v) => set({ owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error}
      needs={[!form.name.trim() && 'a name', ...(isEdit ? [] : needsOwnFields(defs, form.custom))]}>
      <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
      <Fields>
        <Select label="Type" value={form.kind} onChange={(v) => set({ kind: v })} options={(lists?.contact_kinds || ['Other']).map((k) => ({ value: k, label: k }))} />
        <div>
          <TextInput label="Company" list="contact-company-options" info="Pick one you have, or type a new name to add it" value={form.company} onChange={typedCompany} />
          <datalist id="contact-company-options">{companyList.map((co) => <option key={co.id} value={co.name} />)}</datalist>
        </div>
        <TextInput label="Phone" type="tel" value={form.phone} onChange={(v) => set({ phone: v })} />
        <TextInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} />
      </Fields>
      <CustomFieldInputs only="needed" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      {!isEdit && isOwner && (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={scanning} onClick={() => photo.current?.click()}>{scanning ? 'Reading photo…' : 'Fill in from a photo'}</Button>
          <Info>Take a photo of a business card or van. AI reads it, and you check it before saving.</Info>
          <input ref={photo} type="file" className="hidden" aria-label="Fill in from a photo" accept="image/*" capture="environment" onChange={(e) => scan(e.target.files[0])} />
        </div>
      )}
      <Rows>
        <More name="contact:reach" label="Contacting them" hint={form.do_not_call ? 'Do not call' : isEdit ? 'Preferred way, do not call, follow-ups' : 'Preferred way, do not call'}
          values={[form.preferred_channel, form.follow_up_days, form.next_follow_up_on]}>
          <Fields>
            <Select label="Preferred way" value={form.preferred_channel} onChange={(v) => set({ preferred_channel: v })}
              options={[{ value: '', label: 'No preference' }, { value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }, { value: 'call', label: 'Phone call' }]} />
            {isEdit && <TextInput label="Follow up every (days)" info="Blank uses the usual gap for this type (Settings > Rules)" inputMode="numeric" value={String(form.follow_up_days ?? '')} onChange={(v) => set({ follow_up_days: v.replace(/[^0-9]/g, '') })} />}
            {isEdit && <TextInput label="Next follow-up" type="date" info="Used once instead of the usual gap" value={form.next_follow_up_on} onChange={(v) => set({ next_follow_up_on: v })} />}
          </Fields>
          <Toggle label="Do not call" info="Automated calls to this contact are always blocked" checked={form.do_not_call} onChange={(v) => set({ do_not_call: v })} />
        </More>
        <More name="contact" hint="Trades, core team, tags" values={isEdit ? [form.trades, form.core_team, form.tags, ...Object.values(form.custom)] : []}>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-muted">Trades</legend>
            <div className="flex flex-wrap gap-1.5">
              {(lists?.trades || []).map((t) => {
                const on = form.trades.includes(t);
                return <Chip active={on} key={t} onClick={() => set({ trades: on ? form.trades.filter((x) => x !== t) : [...form.trades, t] })}>{t}</Chip>;
              })}
            </div>
          </fieldset>
          <Toggle label="Core team" info="People you use again and again. Starred in the table." checked={form.core_team} onChange={(v) => set({ core_team: v })} />
          <Fields>
            <TextInput label="Tags" placeholder="Separate with commas" value={form.tags} onChange={(v) => set({ tags: v })} />
          </Fields>
          <CustomFieldInputs only="rest" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
        </More>
      </Rows>
    </FormModal>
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
    owner_user_id: company ? company.owner_user_id ?? null : undefined,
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
      const kept = isEdit ? await api.patch(`/api/companies/${company.id}`, body) : await api.post('/api/companies', body);
      toastSaved();
      onSaved(kept);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal title={isEdit ? 'Edit company' : 'New company'} owner={{ value: form.owner_user_id, onChange: (v) => set({ owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error}
      needs={[!form.name.trim() && 'a name', ...(isEdit ? [] : needsOwnFields(defs, form.custom))]}>
      <TextInput label="Company name" value={form.name} onChange={(v) => set({ name: v })} />
      <Fields>
        <div>
          <TextInput label="Type" list="company-kind-options" placeholder="Estate agent" value={form.kind} onChange={(v) => set({ kind: v })} />
          <datalist id="company-kind-options">{kindSuggestions.map((k) => <option key={k} value={k} />)}</datalist>
        </div>
        <TextInput label="Phone" type="tel" value={form.phone} onChange={(v) => set({ phone: v })} />
        <TextInput label="Email" type="email" value={form.email} onChange={(v) => set({ email: v })} />
        <TextInput label="Website" placeholder="https://example.co.uk" value={form.website} onChange={(v) => set({ website: v })} />
      </Fields>
      <CustomFieldInputs only="needed" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      <More name="company" hint="Address, notes, tags" values={isEdit ? [form.address, form.notes, form.tags, ...Object.values(form.custom)] : []}>
        <TextInput label="Address" value={form.address} onChange={(v) => set({ address: v })} />
        <TextArea label="Notes" rows={3} value={form.notes} onChange={(v) => set({ notes: v })} />
        <Fields>
          <TextInput label="Tags" placeholder="Separate with commas" value={form.tags} onChange={(v) => set({ tags: v })} />
        </Fields>
        <CustomFieldInputs only="rest" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      </More>
    </FormModal>
  );
}
