// Lazy-loaded Advanced search modal (extracted from App.jsx).
import { useEffect, useState } from 'react';
import { Button, Chip, Input, Modal, Tag, TextButton, TextInput } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { More } from './FormModal.jsx';

// `nav` is the menu page each kind is on, so a kind you can't open isn't offered.
const SEARCH_TYPES = [
  { id: 'properties', nav: 'portfolio', label: 'Properties', singular: 'Property' },
  { id: 'deals', nav: 'deals', label: 'Deals', singular: 'Deal' },
  { id: 'projects', nav: 'projects', label: 'Projects', singular: 'Project' },
  { id: 'tasks', nav: 'projects', label: 'Tasks', singular: 'Task' },
  { id: 'contacts', nav: 'contacts', label: 'Contacts', singular: 'Contact' },
  { id: 'companies', nav: 'companies', label: 'Companies', singular: 'Company' },
  { id: 'emails', nav: 'email', label: 'Emails', singular: 'Email' },
  { id: 'documents', nav: 'ask', label: 'Documents', singular: 'Document' },
];

const ALL_SEARCH_TYPES = SEARCH_TYPES.map((t) => t.id);

/** `initial` is a search to carry on with, every filter as it was. `onSelect` gets the result and the search that found it. */
export default function AdvancedSearchModal({ initialQuery = '', initial = null, onClose, onSelect }) {
  const session = useSession();
  const { deals } = useStore();
  const [query, setQuery] = useState(initial?.query ?? initialQuery);
  const [types, setTypes] = useState(initial?.types || ALL_SEARCH_TYPES);
  const [dateFrom, setDateFrom] = useState(initial?.dateFrom || '');
  const [dateTo, setDateTo] = useState(initial?.dateTo || '');
  const [statusFilter, setStatusFilter] = useState(initial?.statusFilter || '');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  const offered = SEARCH_TYPES.filter((t) => session.canOpen(t.nav));
  const toggleType = (id) => {
    setTypes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  useEffect(() => {
    const selected = new Set(types.filter((id) => offered.some((t) => t.id === id)));
    if (!selected.size) {
      setResults([]);
      setLoading(false);
      return undefined;
    }
    let live = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      const term = query.trim();
      const lowerTerm = term.toLowerCase();
      const statusTerm = statusFilter.trim().toLowerCase();
      const ready = session.status === 'ready';
      const entityQuery = session.entity ? { entity_id: session.entity.id } : {};

      const matchesDate = (dateVal) => {
        const d = String(dateVal || '').slice(0, 10);
        if (dateFrom && (!d || d < dateFrom)) return false;
        if (dateTo && (!d || d > dateTo)) return false;
        return true;
      };
      const matchesStatus = (...vals) => {
        if (!statusTerm) return true;
        return vals.some((v) => String(v || '').toLowerCase().includes(statusTerm));
      };

      const tasks = [];
      if (ready && selected.has('properties')) {
        tasks.push(
          api.get('/api/properties', { ...(term ? { q: term } : {}), ...entityQuery, limit: 100 })
            .then((rows) => (rows || []).map((p) => ({
              id: `property:${p.id}`,
              type: 'Property',
              title: p.name,
              sub: [p.address, p.postcode].filter(Boolean).join(' · '),
              status: p.status,
              date: (p.acquired_on || p.created_at || '').slice(0, 10),
              path: `/property/${p.id}`,
            })))
            .catch(() => []),
        );
      }
      if (selected.has('deals')) {
        const matchedDeals = (deals || [])
          .filter((d) => !lowerTerm || [d.address, d.postcode, d.notes, d.agent, d.stage].some((x) => String(x || '').toLowerCase().includes(lowerTerm)))
          .map((d) => ({
            id: `deal:${d.id}`,
            type: 'Deal',
            title: d.address || 'Untitled deal',
            sub: [d.postcode, d.agent].filter(Boolean).join(' · '),
            status: d.stage,
            date: (d.createdAt || '').slice(0, 10),
            path: `/deal/${d.id}`,
          }));
        tasks.push(Promise.resolve(matchedDeals));
      }
      if (ready && selected.has('projects')) {
        tasks.push(
          api.get('/api/projects', { ...(term ? { q: term } : {}), ...entityQuery, limit: 100 })
            .then((rows) => (rows || []).map((p) => ({
              id: `project:${p.id}`,
              type: 'Project',
              title: p.name,
              sub: p.stage ? `Stage: ${p.stage}` : '',
              status: p.stage,
              date: (p.created_at || '').slice(0, 10),
              path: `/project/${p.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('tasks')) {
        tasks.push(
          api.get('/api/tasks', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((t) => ({
              id: `task:${t.id}`,
              type: 'Task',
              title: t.name,
              sub: t.due_on ? `Due ${t.due_on}` : '',
              status: t.done_at ? 'done' : (t.stage || 'open'),
              date: (t.due_on || t.created_at || '').slice(0, 10),
              path: `/project/${t.project_id}?task=${encodeURIComponent(t.id)}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('contacts')) {
        tasks.push(
          api.get('/api/contacts', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((c) => ({
              id: `contact:${c.id}`,
              type: 'Contact',
              title: c.name,
              sub: [c.kind, c.company, c.email].filter(Boolean).join(' · '),
              status: c.kind,
              date: (c.created_at || '').slice(0, 10),
              path: `/contact/${c.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('companies')) {
        tasks.push(
          api.get('/api/companies', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((c) => ({
              id: `company:${c.id}`,
              type: 'Company',
              title: c.name,
              sub: [c.kind, c.email, c.phone].filter(Boolean).join(' · '),
              status: c.kind,
              date: (c.created_at || '').slice(0, 10),
              path: `/company/${c.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('emails')) {
        tasks.push(
          api.get('/api/email', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((e) => ({
              id: `email:${e.id}`,
              type: 'Email',
              title: e.subject || '(no subject)',
              sub: [e.from_address, e.type].filter(Boolean).join(' · '),
              status: e.status,
              date: (e.received_at || '').slice(0, 10),
              path: `/email/${e.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('documents')) {
        tasks.push(
          Promise.all([
            api.get('/api/documents/library', { ...(term ? { q: term } : {}) }).catch(() => []),
            term.length >= 2 ? api.get('/api/documents/search', { q: term, limit: 30 }).catch(() => []) : Promise.resolve([]),
          ]).then(([libRows, textRows]) => {
            const seen = new Map();
            for (const d of [...(libRows || []), ...(textRows || [])]) {
              if (!d?.id || seen.has(d.id)) continue;
              seen.set(d.id, {
                id: `document:${d.id}`,
                type: 'Document',
                title: d.filename,
                sub: [d.label || d.record_type, ...(d.tags || [])].filter(Boolean).join(' · '),
                status: d.text_status,
                date: (d.created_at || '').slice(0, 10),
                path: `file/${d.id}`,
                googleId: d.google_id || null,
              });
            }
            return [...seen.values()];
          }),
        );
      }

      const batches = await Promise.all(tasks);
      if (!live) return;
      const merged = batches
        .flat()
        .filter((r) => matchesDate(r.date) && matchesStatus(r.status, r.type))
        .slice(0, 150);
      setResults(merged);
      setLoading(false);
    }, 200);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, types, dateFrom, dateTo, statusFilter, session.status, session.entity, session.canOpen, deals, nonce]);

  const reset = () => {
    setQuery('');
    setTypes(ALL_SEARCH_TYPES);
    setDateFrom('');
    setDateTo('');
    setStatusFilter('');
  };

  return (
    <Modal
      open
      wide
      title="Advanced search"
      onClose={onClose}
      footer={
        <>
          <Button onClick={reset}>Clear</Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setNonce((n) => n + 1);
          }}
          className="flex flex-col gap-3"
        >
          <Input type="search" aria-label="Search for" placeholder="Address, name, postcode or word" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full" autoFocus />
          <div role="group" aria-label="What to search" className="flex flex-wrap items-center gap-1.5">
            {offered.map((t) => <Chip key={t.id} active={types.includes(t.id)} onClick={() => toggleType(t.id)}>{t.label}</Chip>)}
            <TextButton onClick={() => setTypes(types.length ? [] : ALL_SEARCH_TYPES)}>{types.length ? 'None' : 'All'}</TextButton>
          </div>
          <More name="search" label="Date and status" values={[dateFrom, dateTo, statusFilter]}>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput label="From" type="date" value={dateFrom} onChange={setDateFrom} />
              <TextInput label="To" type="date" value={dateTo} onChange={setDateTo} />
              <TextInput label="Status or stage" placeholder="Offered" value={statusFilter} onChange={setStatusFilter} />
            </div>
          </More>
        </form>

        <div className="border-t border-line pt-3">
          <div className="mb-2 flex items-center justify-between text-xs text-muted">
            <span>
              {loading
                ? 'Searching…'
                : `${results.length}${results.length === 150 ? '+' : ''} ${results.length === 1 ? 'result' : 'results'}`}
            </span>
            {session.status !== 'ready' && <span>Only deals saved in this browser are searched.</span>}
          </div>
          {!types.length ? (
            <p className="py-4 text-center text-sm text-muted">Choose at least one thing to search.</p>
          ) : !loading && !results.length ? (
            <p className="py-4 text-center text-sm text-muted">Nothing matches.</p>
          ) : (
            <div className="max-h-80 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {results.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelect(r, { query, types, dateFrom, dateTo, statusFilter })}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-paper"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag>{r.type}</Tag>
                      <span className="truncate text-sm font-medium text-ink">{r.title}</span>
                    </div>
                    {r.sub && <div className="mt-0.5 truncate text-xs text-muted">{r.sub}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {r.status && <Tag tone="accent">{r.status}</Tag>}
                    {r.date && <span className="text-xs tabular-nums text-muted">{r.date}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
