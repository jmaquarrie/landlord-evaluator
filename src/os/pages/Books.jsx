import { netSeries } from '../../lib/reportFilters.js';
import { useReportFilter } from '../components/ReportEdit.jsx';
// The books, from FreeAgent. FreeAgent is the source of truth for money (DECISIONS #61): nothing
// here is typed in. Each fetch mirrors FreeAgent's bank lines and their explanations (category,
// property) and these screens read them back. Used by Finance and Dashboards.
// Server: /api/reports/books, /api/reports/bank-lines, /api/freeagent/* (server/src/domain/books.js).
import { useCallback, useEffect, useState } from 'react';
import { Bar, ComposedChart, Line, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Tag, cx, Stat, IconButton, Info, Picker, RefreshButton } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { EntityChip, ErrorNotice, Loading, Table, TableHeader } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { BankLineModal, CategoryCell, DateRange } from '../components/BankLine.jsx';
import { hashQuery, navigate } from '../../router.js';
import { dayMonth, todayIso } from '../format.js';
import { BookLines } from '../components/Behind.jsx';
import { CHART } from '../../lib/chartColours.js';

export const INCOME = CHART.in; // green: money in
export const COSTS = CHART.out; // burnt orange: money out (validated pair, see docs/ui/STYLE-GUIDE.md)
const AXIS = { fontSize: 12, fill: CHART.axis };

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

/** One line: when FreeAgent was read, who isn't in it, the period (`children`), sync and settings. Wraps on a phone. */
export function SyncBar({ books, onSynced, children }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const connected = books?.connected || [];
  const notConnected = (books?.notConnected || []).filter((id) => session.entityById[id]);
  const missing = notConnected.map((id) => session.entityById[id]?.name).join(', ');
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
      <div className="panel-inset flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-xs">
        <span className="flex min-w-0 max-w-full items-center gap-2">
          <span className={cx('h-2 w-2 shrink-0 rounded-full', connected.length ? 'bg-brand' : 'bg-muted/40')} aria-hidden="true" />
          <span className="truncate text-muted">
            {connected.length
              ? `FreeAgent · Updated ${when(last)}`
              : 'FreeAgent · Not connected'}
          </span>
          {!connected.length && notConnected.length > 0 && (
            <Info>Figures come from posted statements and rent ledger entries until FreeAgent is connected.</Info>
          )}
        </span>
        {connected.length > 0 && notConnected.length > 0 && (
          <span className="flex min-w-0 flex-1 basis-40 items-center gap-1 text-muted">
            <span className="truncate" title={missing}>Not in FreeAgent yet: {missing}</span>
            <Info>Their figures come from posted agent statements and rent ledger entries until connected.</Info>
          </span>
        )}
        <span className="no-scrollbar ml-auto flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto">
          {children}
          {session.isAdmin && (
            <IconButton boxed icon="settings" href="#/settings/freeagent" label={connected.length ? 'FreeAgent settings' : 'Connect FreeAgent'} />
          )}
          {connected.length > 0 && session.isOwner && (
            <RefreshButton busy={busy} onClick={fetchNow} />
          )}
        </span>
      </div>
      <ErrorNotice error={error} />
      {note && <Notice tone="success">{note}</Notice>}
      {connected.filter((c) => c.books_note).map((c) => <Notice key={`note-${c.entity_id}`} tone="warning">{c.company_name || 'FreeAgent'}: {c.books_note}{c.last_sync_at && `. Last refreshed on ${new Date(c.last_sync_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Sync again to check it.`}</Notice>)}
      {errors.map((c) => <Notice key={c.entity_id} tone="danger">{c.company_name || 'FreeAgent'}: {c.last_error}</Notice>)}
    </div>
  );
}

/** Hook: books for one tax year and the selected entity. */
export function useBooks(filter, year) {
  const key = JSON.stringify([filter,year]);
  return useLoad(() => api.get('/api/reports/books', { ...filter, ...(typeof year === "object" ? {from:year.from,to:year.to} : {tax_year:year}) }), `books-${key}`);
}

/** Opens the bank lines behind a figure in the books `b`. Returns [open(side, { month, title, … }), the window]. */
export function useBehindBooks(b, filter) {
  const [pick, setPick] = useState(null);
  const close = useCallback(() => setPick(null), []);
  const show = (side, { month, title, ...rest } = {}) => {
    const last = month && new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const from = month && `${month}-01` > b.from ? `${month}-01` : b.from;
    setPick({ side, from, to: last && last < b.to ? last : b.to, title: title || new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), ...rest });
  };
  return [show, pick && <BookLines key={JSON.stringify(pick)} pick={pick} filter={filter} onClose={close} />];
}

export function MonthsChart({ months, height, onPick }) {
  const { netAxis } = useReportFilter('finance:months');
  if (!months.some((m) => m.income || m.costs)) return <p className="text-sm text-muted">Nothing in the books for these dates yet.</p>;
  const data = months.map((m) => ({ ...m, label: mon(m.month) }));
  const bar = (side) => ({ radius: [4, 4, 0, 0], isAnimationActive: false, ...(onPick && { cursor: 'pointer', onClick: (d) => onPick(side, { month: d.month || d.payload?.month }) }) });
  return (
    <div style={height ? { height } : undefined} className={height ? undefined : 'h-48 sm:h-[260px]'} role="img" aria-label="Money in and out by month">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={netSeries(data, 'income', 'costs', netAxis)} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis dataKey="label" tick={AXIS} axisLine={{ stroke: CHART.grid }} tickLine={false} />
          <YAxis tickFormatter={(v) => gbp(v)} tick={AXIS} axisLine={false} tickLine={false} width={72} />
          <Tooltip content={<ChartTooltip formatter={(v, n) => [gbp2(v), n]} />} cursor={{ fill: CHART.hover }} />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />
          <Bar dataKey="income" name="Money in" fill={INCOME} {...bar('income')} />
          <Bar dataKey="costs" name="Costs" fill={COSTS} {...bar('costs')} />
          {netAxis && <YAxis yAxisId="net" orientation="right" tickFormatter={gbp} tick={AXIS} width={66} />}
              {netAxis === 'bar' && <Bar yAxisId="net" dataKey="netAxis" name="Net" fill={CHART.ink} isAnimationActive={false} />}
              {netAxis && netAxis !== 'bar' && <Line yAxisId="net" dataKey="netAxis" name={netAxis === 'cumulative' ? 'Cumulative net' : 'Net'} stroke={CHART.ink} strokeWidth={2} isAnimationActive={false} />}
            </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PropertyTable({ rows, onPick }) {
  const figure = (r, side) => (onPick && r[side] ? <button type="button" data-reads="" className="hover:underline" onClick={() => onPick(side, { title: r.name, property_id: r.property_id ?? null })}>{gbp2(r[side])}</button> : gbp2(r[side]));
  return (
    <Table rows={rows} rowKey={(r) => r.property_id || 'none'}
      empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing in the books for these dates yet.</p>}
      columns={[
        { key: 'name', label: 'Property', render: (r) => (r.property_id ? <a className="font-medium hover:underline" href={`#/property/${r.property_id}`}>{r.name}</a> : <span className="text-muted">{r.name}</span>) },
        { key: 'income', label: 'Money in', align: 'right', render: (r) => figure(r, 'income') },
        { key: 'costs', label: 'Costs', align: 'right', render: (r) => figure(r, 'costs') },
        { key: 'net', label: 'Profit', align: 'right', render: (r) => <span className={r.net < 0 ? 'text-rose-700' : 'font-semibold'}>{gbp2(r.net)}</span> },
        { key: 'capital', label: 'Capital spend', align: 'right', render: (r) => (r.capital ? gbp2(r.capital) : '—') },
      ]} />
  );
}

export function CategoryList({ rows, limit = 8, onPick }) {
  const costs = rows.filter((c) => c.amount < 0).slice(0, limit);
  const max = Math.max(1, ...costs.map((c) => -c.amount));
  if (!costs.length) return <p className="text-sm text-muted">No costs for these dates.</p>;
  return (
    <ul className="space-y-1">
      {costs.map((c) => (
        <li key={c.category}>
          <button type="button" data-reads=""
            onClick={() => onPick('costs', { title: c.category, category: c.category })}
            className="block w-full rounded-lg text-left px-2 py-1.5 transition hover:bg-paper"
            title={`View ${c.category} costs`}
          >
            <div data-line="" className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium text-ink">{c.category}</span>
              <span className="shrink-0 tabular-nums">{gbp2(-c.amount)}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-paper">
              <div className="h-1.5 rounded-full" style={{ width: `${(-c.amount / max) * 100}%`, background: COSTS }} />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Same look as Stat on every page. */
export function KpiTile(props) {
  return <Stat {...props} />;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const datesIn = (query) => ({ from: DAY.test(query.from || '') ? query.from : '', to: DAY.test(query.to || '') ? query.to : '' });

/** Finance > Transactions: every bank line FreeAgent has. An owner can change how each is explained; it is saved in FreeAgent. */
export function Transactions({ picker, filter, period, review }) {
  const initialQuery = hashQuery();
  const session = useSession();
  // Dates typed here, or a month picked on the Overview chart, win over the page's own period (F-388).
  const [dates, setDates] = useState(() => datesIn(initialQuery));
  const from = dates.from || (dates.to && dates.to < period.from ? undefined : period.from);
  const to = dates.to || (dates.from && dates.from > period.to ? undefined : period.to);
  const [open, setOpen] = useState(null);
  const [problem, setProblem] = useState(null);
  const chart = useLoad(() => (session.isOwner ? api.get('/api/freeagent/categories') : []), `fa-cats-${session.isOwner}`);
  const categoriesOf = (id) => chart.data?.find((e) => e.id === id)?.categories;
  const [status, setStatus] = useState(review || initialQuery.review ? 'unexplained' : '');
  const [dir, setDir] = useState(() => (initialQuery.dir === 'out' || initialQuery.dir === 'in' ? initialQuery.dir : ''));
  const [category, setCategory] = useState(() => initialQuery.category || '');
  const [q, setQ] = useState(() => initialQuery.q || '');
  const [term, setTerm] = useState(() => (initialQuery.q || '').trim());
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const sync = () => {
      const next = hashQuery();
      setStatus(next.review ? 'unexplained' : '');
      setDir(next.dir === 'out' || next.dir === 'in' ? next.dir : '');
      setCategory(next.category || '');
      setDates(datesIn(next));
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const allDates=status==='unexplained' && !dates.from && !dates.to;
  const key = JSON.stringify([filter,from,to,status,term,allDates]);
  const lines = useLoad(() => api.get('/api/reports/bank-lines', { ...filter, from:allDates?undefined:from, to:allDates?undefined:to, status: status || undefined, q: term || undefined, limit: 5000 }), `bank-${key}`);
  const books = useBooks(filter, period);
  const rawRows = lines.data || [];
  const rows = rawRows.filter((r) => {
    if (dir === 'out' && !(Number(r.amount) < 0)) return false;
    if (dir === 'in' && !(Number(r.amount) > 0)) return false;
    if (category && String(r.category || '').toLowerCase() !== category.toLowerCase()) return false;
    return true;
  });
  const inSum = rows.filter((r) => r.amount > 0).reduce((t, r) => t + Number(r.amount), 0);
  const outSum = rows.filter((r) => r.amount < 0).reduce((t, r) => t - Number(r.amount), 0);
  const recategorised = (line, result, error) => {
    setProblem(error || (result?.warning ? { message: result.warning } : null));
    lines.reload();
    books.reload();
  };
  const dateLabel = dates.from && dates.to
    ? `${dayMonth(dates.from)} to ${dayMonth(dates.to)}`
    : dates.from
      ? `From ${dayMonth(dates.from)}`
      : dates.to
        ? `Up to ${dayMonth(dates.to)}`
        : '';
  return (
    <div className="space-y-3 sm:space-y-4">
      {books.data ? <SyncBar books={books.data} onSynced={() => { books.reload(); lines.reload(); chart.reload(); }}>{allDates ? 'All dates · outstanding items' : picker}</SyncBar> : picker}
      <div className="flex flex-wrap gap-2">
        {['All','Money in','Money out','Needs review'].map((label,i)=><Button key={label} variant={(i===3?status==='unexplained':!status && dir===['','in','out'][i])?'primary':'secondary'}
          onClick={()=>{setStatus(i===3?'unexplained':''); setDir(['','in','out',''][i]);setCategory('');if(i===3){setDates({from:'',to:''});setQ('');}}}>
          {label}{i===3 && books.data ? ' · '+books.data.unexplained.count : ''}</Button>)}
      </div>
      <ListFrame className="!mx-0 overflow-hidden rounded-xl border border-line">
        <ListBar first={false}
          filters={[
            { key: 'dir', label: 'Flow', value: dir, onChange: setDir, options: [{ value: '', label: 'All flows' }, { value: 'out', label: 'Costs (out)' }, { value: 'in', label: 'Income (in)' }] },
            { key: 'status', label: 'Status', value: status, onChange: setStatus, options: [{ value: '', label: 'All lines' }, { value: 'explained', label: 'Explained' }, { value: 'unexplained', label: 'To explain in FreeAgent' }] },
          ]}
          chips={[
            category && {
              key: 'category',
              label: 'Category',
              value: category,
              onRemove: () => {
                setCategory('');
                if (window.location.hash.includes('?')) navigate('/finance/transactions');
              },
            },
            dateLabel && {
              key: 'dates',
              label: 'Dates',
              value: dateLabel,
              onRemove: () => setDates({ from: '', to: '' }),
            },
          ]}
          filterExtra={
            <div>
              <span className="mb-1 block text-xs font-medium text-muted">Date range</span>
              <DateRange from={dates.from} to={dates.to} onChange={setDates} />
            </div>
          }
          search={{ label: 'Search transactions', placeholder: 'Search description or category', value: q, onChange: setQ }}
          onClear={() => { setQ(''); setDir(''); setStatus(''); setCategory(''); setDates({ from: '', to: '' }); if (window.location.hash.includes('?')) navigate('/finance/transactions'); }}
          facts={`${rows.length} lines`}
        />
        <div className="px-3 empty:hidden sm:px-5"><ErrorNotice error={problem || lines.error} onRetry={problem ? undefined : lines.reload} /></div>
        {lines.loading && !lines.data ? <div className="p-3 sm:p-5"><Loading /></div> : (
          <ListTable additional={[
              {key:'account_name',label:'Bank account',render:t=>t.account_name||'—'},
              {key:'unexplained_amount',label:'Unexplained amount',render:t=>gbp2(t.unexplained_amount),value:t=>Number(t.unexplained_amount)||0,format:'money'},
              {key:'subdomain',label:'FreeAgent account',render:t=>t.subdomain||'—'},
              {key:'id',label:'Transaction ID',render:t=>t.id},
              {key:'external_url',label:'FreeAgent reference',render:t=>t.external_url||'—'}
            ]} name="transactions"  label="Transactions" rows={rows} onRowClick={session.isOwner ? (t) => setOpen(t.id) : undefined}
            phone={(t) => ({ title: t.description || '—', sub: [dayMonth(t.dated_on), t.account_name].filter(Boolean).join(' · '), right: `${t.amount > 0 ? '+' : ''}${gbp2(t.amount)}` })}
            empty={<p className="p-6 text-center text-sm text-muted">{books.data?.connected?.length ? 'No bank lines in FreeAgent for this period and filter.' : <>Connect FreeAgent in <a className="underline" href="#/settings/freeagent">Settings › Finance and FreeAgent</a>, then press Refresh.</>}</p>}
            columns={[
              { key: 'dated_on', label: 'Date', render: (t) => <span className="whitespace-nowrap">{dayMonth(t.dated_on)}</span> },
              { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'Description', render: (t) => <div className="min-w-[180px]"><div>{t.description || '—'}</div><div className="text-xs text-muted">{t.account_name}</div>
                {t.previous_category&&<div className="text-xs text-muted">Recent matching payments used {t.previous_category}</div>}
                {t.rule_result&&<div className="text-xs">{Number(t.unexplained_amount)?'Check recurring rule in FreeAgent':t.rule_result==='explained'?'Explained by your recurring rule':'Reviewed in FreeAgent'}</div>}
              </div> },
              { key:'property_name', label:'Property', render:t=>t.property_name || '—' },
              { key: 'category', label: 'Category', render: (t) => <CategoryCell line={t} categories={categoriesOf(t.entity_id)} onSaved={recategorised} onOpen={(l) => setOpen(l.id)} /> },
              { key: 'entity', label: 'Entity', render: (t) => <EntityChip id={t.entity_id} /> },
              { key: 'status', label: 'In FreeAgent', render: (t) => (Number(t.unexplained_amount) ? (
                session.isOwner ? <Button onClick={e=>{e.stopPropagation();setOpen(t.id);}}>Explain {gbp2(Math.abs(t.unexplained_amount))}</Button> : <a href={t.subdomain ? `https://${t.subdomain}.freeagent.com/bank_accounts` : 'https://login.freeagent.com'} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Tag tone="warning">To explain ↗</Tag></a>
              ) : t.unexplained_amount==null ? <Tag>Unknown</Tag> : <Tag tone="success">Explained</Tag>) },
              { key: 'amount', label: 'Amount', align: 'right', format: 'money', total: 'sum', value: (t) => Number(t.amount) || 0, render: (t) => <span className={cx('tabular-nums', t.amount > 0 ? 'text-emerald-700' : 'text-ink')}>{t.amount > 0 && '+'}{gbp2(t.amount)}</span> },
            ]} />
        )}
        <div className="flex flex-wrap justify-between gap-2 border-t border-line px-3 py-2 text-xs text-muted sm:px-5">
          <span>{rows.length} lines · in {gbp2(inSum)} · out {gbp2(outSum)}</span>
          <span>{session.isOwner ? 'Changes made here are saved in FreeAgent' : 'From FreeAgent'}</span>
        </div>
      </ListFrame>
      {open && <BankLineModal id={open} onClose={() => setOpen(null)} onSaved={() => { lines.reload(); books.reload(); }} />}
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
      <TableHeader title={`Properties: ${name}`} info={`Which FreeAgent ${kind} is which property, so costs land on the right one.`}
        actions={suggested.length > 0 && <Button disabled={busy} onClick={async () => { for (const p of suggested) await link(p.id, p.suggestion.url); }}>Use {suggested.length} suggestion{suggested.length === 1 ? '' : 's'}</Button>} />
      <ErrorNotice error={error} />
      <Table rows={properties} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No properties in this entity.</p>}
        columns={[
          { key: 'name', label: 'In NectarOS' },
          { key: 'fa', label: 'In FreeAgent', render: (p) => (
            <Picker aria-label={`FreeAgent ${kind} for ${p.name}`} className="w-full max-w-[320px]" disabled={busy}
              value={p.freeagent_ref || ''} onChange={(e) => link(p.id, e.target.value)}>
              <option value="">Not linked</option>
              {targets.map((t) => <option key={t.url} value={t.url}>{t.name}</option>)}
            </Picker>
          ) },
          { key: 'hint', label: '', render: (p) => (p.freeagent_ref ? <Tag tone="success">Linked</Tag> : p.suggestion ? <span className="text-xs text-muted">Suggest {p.suggestion.name}</span> : null) },
        ]} />
      {!targets.length && <p className="px-3 sm:px-4 pb-5 text-sm text-muted">No {kind}s found in this FreeAgent account. In FreeAgent, add one per property (Projects for a company), then explain each line to it.</p>}
    </Card>
  );
}
