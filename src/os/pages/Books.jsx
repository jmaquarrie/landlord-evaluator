// The books, from FreeAgent. FreeAgent is the source of truth for money (DECISIONS #61): nothing
// here is typed in. Each fetch mirrors FreeAgent's bank lines and their explanations (category,
// property) and these screens read them back. Used by Finance and Dashboards.
// Server: /api/reports/books, /api/reports/bank-lines, /api/freeagent/* (server/src/domain/books.js).
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Select, Tag, cx, Stat } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityChip, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import { hashQuery } from '../../router.js';
import { dayMonth, todayIso } from '../format.js';

export const INCOME = '#0B7A5E'; // teal: money in
export const COSTS = '#C2410C'; // burnt orange: money out (validated pair, see docs/ui/README.md)
const AXIS = { fontSize: 12, fill: '#5B6660' };

export const gbp = (n, dp = 0) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`);
const gbp2 = (n) => gbp(n, 2);
const when = (ts) => (ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
const mon = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

/** UK tax years, newest first, for a picker. */
export function taxYears(n = 4) {
  const t = todayIso();
  const y = Number(t.slice(0, 4)) - (t.slice(5) >= '04-06' ? 0 : 1);
  return Array.from({ length: n }, (_, i) => ({ value: String(y - i), label: `${y - i}/${String(y - i + 1).slice(2)}` }));
}

function CogIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

/** Condensed 1-line FreeAgent sync bar: updated date/time, sync button, settings cog. */
export function SyncBar({ books, onSynced }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const connected = books?.connected || [];
  const notConnected = (books?.notConnected || []).filter((id) => session.entityById[id]);
  const fetchNow = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await api.post('/api/freeagent/sync-all', {});
      const ok = r.filter((x) => x.ok);
      const failed = r.filter((x) => !x.ok);
      const lines = ok.reduce((t, x) => t + (x.fetched || 0), 0);
      setNote(`${lines} bank line${lines === 1 ? '' : 's'} read from FreeAgent${failed.length ? `; ${failed.length} account${failed.length === 1 ? '' : 's'} failed: ${failed.map((f) => f.error).join('; ')}` : ''}.`);
      onSynced?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const last = connected.map((c) => c.last_sync_at).filter(Boolean).sort()[0];
  const errors = connected.filter((c) => c.last_error);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-white px-3 py-1.5 text-xs">
        <span className="flex min-w-0 items-center gap-2 truncate">
          <span className={cx('h-2 w-2 shrink-0 rounded-full', connected.length ? 'bg-teal' : 'bg-muted/40')} aria-hidden="true" />
          <span className="truncate text-muted">
            {connected.length
              ? `FreeAgent · Updated ${when(last)}`
              : 'FreeAgent · Not connected'}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {connected.length > 0 && session.isOwner && (
            <Button size="sm" variant="primary" disabled={busy} onClick={fetchNow}>
              {busy ? 'Syncing…' : 'Sync'}
            </Button>
          )}
          {session.isOwner && (
            <a
              href="#/settings/freeagent"
              aria-label={connected.length ? 'FreeAgent settings' : 'Connect FreeAgent'}
              title={connected.length ? 'FreeAgent settings' : 'Connect FreeAgent'}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-white text-muted transition hover:border-teal/40 hover:bg-paper hover:text-ink"
            >
              <CogIcon />
            </a>
          )}
        </span>
      </div>
      <ErrorNotice error={error} />
      {note && <Notice tone="success">{note}</Notice>}
      {errors.map((c) => <Notice key={c.entity_id} tone="danger">{c.company_name || 'FreeAgent'}: {c.last_error}</Notice>)}
      {connected.length > 0 && notConnected.length > 0 && (
        <Notice>Not in FreeAgent yet: {notConnected.map((id) => session.entityById[id]?.name).join(', ')}. Their figures come from posted agent statements until connected.</Notice>
      )}
    </div>
  );
}

/** Hook: books for one tax year and the selected entity. */
export function useBooks(filter, year) {
  const key = `${JSON.stringify(filter)}-${year}`;
  return useLoad(() => api.get('/api/reports/books', { ...filter, tax_year: year }), `books-${key}`);
}

export function MonthsChart({ months, height }) {
  const data = months.map((m) => ({ ...m, label: mon(m.month) }));
  return (
    <div style={height ? { height } : undefined} className={height ? undefined : 'h-48 sm:h-[260px]'} role="img" aria-label="Money in and out by month">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#E7E5DD" vertical={false} />
          <XAxis dataKey="label" tick={AXIS} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
          <YAxis tickFormatter={(v) => gbp(v)} tick={AXIS} axisLine={false} tickLine={false} width={72} />
          <Tooltip formatter={(v, n) => [gbp2(v), n]} cursor={{ fill: '#F3F2EC' }} contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }} />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: '#0F1A16' }} />
          <Bar dataKey="income" name="Money in" fill={INCOME} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="costs" name="Costs" fill={COSTS} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PropertyTable({ rows }) {
  return (
    <Table rows={rows} rowKey={(r) => r.property_id || 'none'}
      empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing in the books for this year yet.</p>}
      columns={[
        { key: 'name', label: 'Property', render: (r) => (r.property_id ? <a className="font-medium hover:underline" href={`#/property/${r.property_id}`}>{r.name}</a> : <span className="text-muted">{r.name}</span>) },
        { key: 'income', label: 'Money in', align: 'right', render: (r) => gbp2(r.income) },
        { key: 'costs', label: 'Costs', align: 'right', render: (r) => gbp2(r.costs) },
        { key: 'net', label: 'Profit', align: 'right', render: (r) => <span className={r.net < 0 ? 'text-rose-700' : 'font-semibold'}>{gbp2(r.net)}</span> },
        { key: 'capital', label: 'Capital spend', align: 'right', render: (r) => (r.capital ? gbp2(r.capital) : '—') },
      ]} />
  );
}

export function CategoryList({ rows, limit = 8 }) {
  const costs = rows.filter((c) => c.amount < 0).slice(0, limit);
  const max = Math.max(1, ...costs.map((c) => -c.amount));
  if (!costs.length) return <p className="text-sm text-muted">No costs this year.</p>;
  return (
    <ul className="space-y-1">
      {costs.map((c) => (
        <li key={c.category}>
          <a
            href={`#/finance/transactions?dir=out&category=${encodeURIComponent(c.category)}`}
            className="block rounded-lg px-2 py-1.5 transition hover:bg-paper"
            title={`View ${c.category} costs`}
          >
            <div className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium text-ink">{c.category}</span>
              <span className="shrink-0 tabular-nums">{gbp2(-c.amount)}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-paper">
              <div className="h-1.5 rounded-full" style={{ width: `${(-c.amount / max) * 100}%`, background: COSTS }} />
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Finance > Overview */
export function BooksOverview({ filter }) {
  const [year, setYear] = useState(taxYears()[0].value);
  const books = useBooks(filter, year);
  const loans = useLoad(() => api.get('/api/loans', filter), `loans-${JSON.stringify(filter)}`);
  if (books.loading) return <Loading />;
  if (books.error) return <ErrorNotice error={books.error} onRetry={books.reload} />;
  const b = books.data;
  const debt = (loans.data || []).reduce((t, l) => t + (Number(l.balance) || 0), 0);
  const cash = b.bank.reduce((t, a) => t + (a.current_balance || 0), 0);
  return (
    <div className="space-y-3 sm:space-y-4">
      <SyncBar books={b} onSynced={books.reload} />
      <div className="flex justify-end"><Select value={year} onChange={setYear} options={taxYears()} aria-label="Tax year" /></div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <KpiTile label={`Money in ${b.label}`} value={gbp(b.totals.income)} />
        <a href="#/finance/transactions?dir=out" className="block rounded-xl transition hover:ring-1 hover:ring-teal/40">
          <KpiTile label="Costs" value={gbp(b.totals.costs)} />
        </a>
        <KpiTile label="Profit" value={gbp(b.totals.net)} tone={b.totals.net < 0 ? 'danger' : 'neutral'} hint="Before tax, revenue only" />
        <KpiTile label="Cash in bank" value={b.bank.length ? gbp(cash) : '—'} hint={debt ? `Borrowing ${gbp(debt)}` : `${b.bank.length} account${b.bank.length === 1 ? '' : 's'}`} />
      </div>
      {b.unexplained.count > 0 && (
        <Notice tone="warning">{b.unexplained.count} bank line{b.unexplained.count === 1 ? '' : 's'} ({gbp2(b.unexplained.total)}) not yet explained in FreeAgent, so not in these figures. Explain them in FreeAgent, then Fetch now.</Notice>
      )}
      <Card title="Money in and out by month" subtitle={`${b.label} tax year`}>
        <MonthsChart months={b.months} />
      </Card>
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Card padded={false} className="lg:col-span-2">
          <TableHeader title="Profit by property" subtitle="Link FreeAgent properties in Settings › FreeAgent" />
          <PropertyTable rows={b.properties} />
        </Card>
        <Card title="Biggest costs" subtitle="By FreeAgent category"><CategoryList rows={b.categories} /></Card>
      </div>
    </div>
  );
}

/** Same look as Stat on every page. */
export function KpiTile(props) {
  return <Stat {...props} />;
}

/** Finance > Transactions: every bank line FreeAgent has, with its category. Read-only. */
export function Transactions({ filter }) {
  const initialQuery = hashQuery();
  const [year, setYear] = useState(taxYears()[0].value);
  const [status, setStatus] = useState('');
  const [dir, setDir] = useState(() => (initialQuery.dir === 'out' || initialQuery.dir === 'in' ? initialQuery.dir : ''));
  const [category, setCategory] = useState(() => initialQuery.category || '');
  const [q, setQ] = useState(() => initialQuery.q || '');
  const [term, setTerm] = useState(() => (initialQuery.q || '').trim());
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const sync = () => {
      const next = hashQuery();
      setDir(next.dir === 'out' || next.dir === 'in' ? next.dir : '');
      setCategory(next.category || '');
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const from = `${year}-04-06`;
  const to = `${Number(year) + 1}-04-05`;
  const key = `${JSON.stringify(filter)}-${year}-${status}-${term}`;
  const lines = useLoad(() => api.get('/api/reports/bank-lines', { ...filter, from, to, status: status || undefined, q: term || undefined, limit: 5000 }), `bank-${key}`);
  const books = useBooks(filter, year);
  const rawRows = lines.data || [];
  const rows = rawRows.filter((r) => {
    if (dir === 'out' && !(Number(r.amount) < 0)) return false;
    if (dir === 'in' && !(Number(r.amount) > 0)) return false;
    if (category && String(r.category || '').toLowerCase() !== category.toLowerCase()) return false;
    return true;
  });
  const inSum = rows.filter((r) => r.amount > 0).reduce((t, r) => t + Number(r.amount), 0);
  const outSum = rows.filter((r) => r.amount < 0).reduce((t, r) => t - Number(r.amount), 0);
  return (
    <div className="space-y-4">
      {books.data && <SyncBar books={books.data} onSynced={() => { books.reload(); lines.reload(); }} />}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search description or category" aria-label="Search transactions"
            className="h-9 min-w-0 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-teal focus:outline-none sm:min-w-[220px] sm:flex-1" />
          <Select value={dir} onChange={setDir} aria-label="Direction" options={[{ value: '', label: 'All flows' }, { value: 'out', label: 'Costs (out)' }, { value: 'in', label: 'Income (in)' }]} />
          <Select value={status} onChange={setStatus} aria-label="Status" options={[{ value: '', label: 'All lines' }, { value: 'explained', label: 'Explained' }, { value: 'unexplained', label: 'To explain in FreeAgent' }]} />
          <Select value={year} onChange={setYear} aria-label="Tax year" options={taxYears()} />
        </div>
        {(dir || category) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/50 px-4 py-2 text-xs">
            <span className="font-medium text-muted">Filtered:</span>
            {dir && <Tag tone="accent">{dir === 'out' ? 'Costs only' : 'Income only'}</Tag>}
            {category && <Tag tone="accent">Category: {category}</Tag>}
            <Button size="sm" variant="ghost" onClick={() => { setDir(''); setCategory(''); }}>Clear</Button>
          </div>
        )}
        <ErrorNotice error={lines.error} onRetry={lines.reload} />
        {lines.loading ? <Loading /> : (
          <Table rows={rows}
            empty={<p className="p-6 text-center text-sm text-muted">{books.data?.connected?.length ? 'No bank lines in FreeAgent for this year and filter.' : 'Connect FreeAgent in Settings › FreeAgent, then Fetch now.'}</p>}
            columns={[
              { key: 'dated_on', label: 'Date', render: (t) => <span className="whitespace-nowrap">{dayMonth(t.dated_on)}</span> },
              { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'Description', render: (t) => <div className="min-w-[180px]"><div>{t.description || '—'}</div><div className="text-xs text-muted">{t.account_name}</div></div> },
              { key: 'category', label: 'Category', render: (t) => t.category || <span className="text-muted">—</span> },
              { key: 'entity', label: 'Entity', render: (t) => <EntityChip id={t.entity_id} /> },
              { key: 'status', label: 'In FreeAgent', render: (t) => (Number(t.unexplained_amount) ? (
                <a href={t.subdomain ? `https://${t.subdomain}.freeagent.com/bank_accounts` : 'https://login.freeagent.com'} target="_blank" rel="noreferrer"><Tag tone="warning">To explain ↗</Tag></a>
              ) : <Tag tone="success">Explained</Tag>) },
              { key: 'amount', label: 'Amount', align: 'right', render: (t) => <span className={cx('tabular-nums', t.amount < 0 ? 'text-ink' : 'text-teal')}>{gbp2(t.amount)}</span> },
            ]} />
        )}
        <div className="flex flex-wrap justify-between gap-2 border-t border-line px-4 py-3 text-xs text-muted">
          <span>{rows.length} lines · in {gbp2(inSum)} · out {gbp2(outSum)}</span>
          <span>Change a line in FreeAgent; it updates here on the next fetch</span>
        </div>
      </Card>
    </div>
  );
}

/** Settings > FreeAgent: which FreeAgent property (landlord) or project (company) is which property here. */
export function PropertyLinks({ entityId, name }) {
  const data = useLoad(() => api.get(`/api/freeagent/${entityId}/targets`), `fa-targets-${entityId}`);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (data.loading) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { targets, properties } = data.data;
  const link = async (propertyId, ref) => {
    setBusy(true);
    setError(null);
    try { await api.put(`/api/freeagent/properties/${propertyId}`, { freeagent_ref: ref || null }); data.reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const suggested = properties.filter((p) => p.suggestion);
  const kind = targets[0]?.kind === 'property' ? 'property' : 'project';
  return (
    <Card padded={false}>
      <TableHeader title={`Properties: ${name}`} subtitle={`Which FreeAgent ${kind} is which property, so costs land on the right one`}
        actions={suggested.length > 0 && <Button size="sm" disabled={busy} onClick={async () => { for (const p of suggested) await link(p.id, p.suggestion.url); }}>Use {suggested.length} suggestion{suggested.length === 1 ? '' : 's'}</Button>} />
      <ErrorNotice error={error} />
      <Table rows={properties} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No properties in this entity.</p>}
        columns={[
          { key: 'name', label: 'In NectarOS' },
          { key: 'fa', label: 'In FreeAgent', render: (p) => (
            <select aria-label={`FreeAgent ${kind} for ${p.name}`} className="h-8 w-full max-w-[320px] rounded-md border border-line bg-white px-2 text-sm" disabled={busy}
              value={p.freeagent_ref || ''} onChange={(e) => link(p.id, e.target.value)}>
              <option value="">Not linked</option>
              {targets.map((t) => <option key={t.url} value={t.url}>{t.name}</option>)}
            </select>
          ) },
          { key: 'hint', label: '', render: (p) => (p.freeagent_ref ? <Tag tone="success">Linked</Tag> : p.suggestion ? <span className="text-xs text-muted">Suggest {p.suggestion.name}</span> : null) },
        ]} />
      {!targets.length && <p className="px-3 sm:px-4 pb-5 text-sm text-muted">No {kind}s found in this FreeAgent account. In FreeAgent, add one per property (Projects for a company), then explain each line to it.</p>}
    </Card>
  );
}
