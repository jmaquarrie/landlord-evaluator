import { csvCell } from '../../lib/csv.js';
import { formatUkTime } from '../../lib/ukDate.js';
// System-wide Activity History (#/history).
// Shows every recorded action and AI call across NectarOS as scannable 1-liners,
// filterable by category, AI usage, status, date range, and search query, with
// expandable verbose descriptions, field diffs, AI token/cost stats, and record links.
import { useEffect, useMemo, useRef, useState } from 'react';
import { todayIso } from '../format.js';
import { Button, Card, Caret, Notice, Stat, Tag, cx, Heading, DataTable, TextButton, FigureRow } from '../../components/ui.jsx';
import { hashQuery, navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Table, PageHeader, RequireServer, SkeletonList } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import { useSession } from '../session.jsx';

const CATEGORY_META = {
  ai: { short: 'AI', label: 'AI', cls: 'bg-violet-50 text-violet-700 border-violet-200/80' },
  records: { short: 'Records', label: 'Records & CRM', cls: 'bg-slate-100 text-slate-700 border-slate-200/80' },
  comms: { short: 'Comms', label: 'Calls & Email', cls: 'bg-sky-50 text-sky-700 border-sky-200/80' },
  automation: { short: 'Auto', label: 'Recipes & Approvals', cls: 'bg-amber-50 text-amber-800 border-amber-200/80' },
  finance: { short: 'Finance', label: 'Finance & Books', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  analytics: { short: 'Reports', label: 'Reports & Dashboards', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200/80' },
  system: { short: 'System', label: 'Settings & Auth', cls: 'bg-stone-100 text-stone-700 border-stone-200/80' },
};

const AI_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'ai_only', label: 'AI used' },
  { value: 'ai_calls', label: 'AI calls' },
  { value: 'non_ai', label: 'Manual' },
];

const DAYS_OPTIONS = [
  { value: '', label: 'All time' },
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString('en-GB');
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function dayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
}

function dayHeading(key) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const yesterdayDate = new Date(Date.now() - 86400 * 1000);
  const yesterday = yesterdayDate.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  if (key === today) return 'Today';
  if (key === yesterday) return 'Yesterday';
  const parsed = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return key;
  return parsed.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  });
}

function exportHistoryCsv(items) {
  const headers = [
    'Timestamp',
    'Category',
    'Action',
    'Uses AI',
    'Actor',
    'Status',
    'Summary',
    'Model',
    'Tokens',
    'Cost GBP',
    'Description',
  ];
  const rows = [
    headers,
    ...items.map((item) => [
      item.at,
      item.categoryLabel || item.category,
      item.action,
      item.usesAi ? 'Yes' : 'No',
      item.actor,
      item.ok ? 'OK' : 'Failed',
      item.summary,
      item.ai?.model || '',
      item.ai?.totalTokens ?? '',
      item.ai?.costGbp != null ? item.ai.costGbp.toFixed(4) : '',
      item.verbose?.description || '',
    ]),
  ];
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nectaros-history-${todayIso()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function HistoryPage() {
  const session = useSession();
  return (
    <RequireServer title="History">
      {session.isAdmin && hashQuery().approvals === '1' ? <ApprovalHistory /> : <HistoryView />}
    </RequireServer>
  );
}

function HistoryView() {
  const session = useSession();
  const contactId = hashQuery().contact || ''; // from Show more on a contact's page (F-403)
  const contact = useLoad(() => (contactId ? api.get(`/api/contacts/${encodeURIComponent(contactId)}`) : Promise.resolve(null)), `history-contact:${contactId}`);
  const [category, setCategory] = useState('all');
  const [ai, setAi] = useState('all');
  const [status, setStatus] = useState('all');
  const [days, setDays] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');

  const [items, setItems] = useState([]);
  const [stats, setStats] = useState({ matched: 0, aiCount: 0, aiCallCount: 0, aiTokens: 0, aiCostGbp: 0, errorCount: 0, byCategory: {} });
  const [categories, setCategories] = useState(() => Object.entries(CATEGORY_META).map(([id, m]) => ({ id, label: m.label })));
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const seqRef = useRef(0);

  // Debounce search input so typing feels responsive without hammering the API.
  useEffect(() => {
    const t = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchHistory = async ({ append = false, cursor = null } = {}) => {
    if (!session.isOwner) return;
    const seq = ++seqRef.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const params = {
        limit: 100,
        category,
        ai,
        status,
        ...(days ? { days } : {}),
        ...(query ? { q: query } : {}),
        ...(contactId ? { contact: contactId } : {}),
        ...(append && cursor ? { before: cursor } : {}),
      };
      const res = await api.get('/api/history', params);
      if (seq !== seqRef.current) return;
      const incoming = res.items || [];
      if (append) {
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
        });
      } else {
        setItems(incoming);
        setExpandedIds(new Set());
      }
      setHasMore(Boolean(res.hasMore));
      setNextBefore(res.nextBefore || null);
      if (res.stats) setStats(res.stats);
      if (Array.isArray(res.categories) && res.categories.length) setCategories(res.categories);
    } catch (e) {
      if (seq === seqRef.current) setError(e);
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    fetchHistory({ append: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.isOwner, category, ai, status, days, query, contactId]);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const item of items) {
      const dk = dayKey(item.at);
      if (!map.has(dk)) map.set(dk, []);
      map.get(dk).push(item);
    }
    return [...map.entries()];
  }, [items]);

  const hasActiveFilters = category !== 'all' || ai !== 'all' || status !== 'all' || Boolean(days) || Boolean(query) || Boolean(contactId);
  const allExpanded = items.length > 0 && items.every((i) => expandedIds.has(i.id));

  const toggleRow = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allExpanded) setExpandedIds(new Set());
    else setExpandedIds(new Set(items.map((i) => i.id)));
  };

  const resetFilters = () => {
    setCategory('all');
    setAi('all');
    setStatus('all');
    setDays('');
    setSearchInput('');
    setQuery('');
    if (contactId) navigate('/history');
  };

  if (!session.isOwner) {
    return (
      <div className="space-y-3">
        <PageHeader title="History" />
        <Notice tone="info">The system-wide History log is only available to account owners.</Notice>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="History"
        refresh={{ busy: loading, onClick: () => fetchHistory({ append: false }) }}
        menu={[
          session.isAdmin && { label: 'Approval history', href: '#/history?approvals=1' },
          { label: allExpanded ? 'Close all' : 'Open all', disabled: !items.length, onClick: toggleExpandAll },
          { label: 'Export CSV', disabled: !items.length, onClick: () => exportHistoryCsv(items) },
        ]}
      />

      <ListFrame>
        <ListBar
          filters={[
            { key: 'category', label: 'Type', value: category, off: 'all', options: [{ value: 'all', label: 'All types' }, ...categories.map((c) => ({ value: c.id, label: c.label }))], onChange: setCategory },
            { key: 'ai', label: 'Done by', value: ai, off: 'all', options: AI_OPTIONS, onChange: setAi },
            { key: 'days', label: 'When', value: days, off: '', options: DAYS_OPTIONS, onChange: setDays },
            { key: 'status', label: 'Result', value: status, off: 'all', options: [{ value: 'all', label: 'Any result' }, { value: 'failed', label: 'Errors only' }], onChange: setStatus },
          ]}
          search={{ label: 'Search history', placeholder: 'Search history', value: searchInput, onChange: setSearchInput }}
          onClear={hasActiveFilters ? resetFilters : undefined}
          facts={`${stats.matched.toLocaleString('en-GB')} events`}
        />

        <div className="border-b border-line px-3 py-2 sm:px-5">
          <FigureRow label="History in figures">
            <Stat label="Events" value={stats.matched.toLocaleString('en-GB')} hint={`${items.length.toLocaleString('en-GB')} shown`} />
            <Stat label="AI actions" value={(stats.aiCount || 0).toLocaleString('en-GB')} hint={`${(stats.aiCallCount || 0).toLocaleString('en-GB')} model calls`} />
            <Stat label="AI tokens" value={formatTokens(stats.aiTokens)} hint={`£${(stats.aiCostGbp || 0).toFixed(2)} estimated`} />
            <Stat label="Failures" value={(stats.errorCount || 0).toLocaleString('en-GB')} tone={stats.errorCount > 0 ? 'danger' : 'neutral'} />
          </FigureRow>
        </div>

        {contactId && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/40 px-3 py-2 text-sm sm:px-5">
            <span className="text-muted">Contact</span>
            <a href={`#/contact/${encodeURIComponent(contactId)}`} className="font-medium text-ink hover:underline">{contact.data?.name || contact.data?.company || 'This contact'}</a>
            <TextButton onClick={() => navigate('/history')}>Show everything</TextButton>
          </div>
        )}

        {error && (
          <div className="border-b border-line px-3 py-2 sm:px-5">
            <ErrorNotice error={error} onRetry={() => fetchHistory({ append: false })} />
          </div>
        )}

        {loading && !items.length ? (
          <SkeletonList rows={6} className="border-0 shadow-none" />
        ) : items.length === 0 ? (
          <div className="px-3 py-10 text-center sm:px-5">
            <p className="font-display text-sm font-semibold text-ink">No matching history events</p>
            <p className="mt-1 text-xs text-muted">
              {hasActiveFilters
                ? 'Try widening the date range or clearing your filters.'
                : 'Actions, automations, and AI activity will appear here as you use NectarOS.'}
            </p>
            {hasActiveFilters && (
              <div className="mt-3">
                <Button onClick={resetFilters}>Reset filters</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="border-b border-line">
            {grouped.map(([dk, rows]) => (
              <section key={dk}>
                <div className="flex items-center justify-between border-b border-line bg-paper/40 px-3 py-1.5 sm:px-5">
                  <Heading as="h2" size="label">
                    {dayHeading(dk)}
                  </Heading>
                  <span className="text-xs tabular-nums text-muted">
                    {rows.length} {rows.length === 1 ? 'event' : 'events'}
                  </span>
                </div>
                <div className="divide-y divide-line">
                  {rows.map((item) => {
                    const isOpen = expandedIds.has(item.id);
                    const meta = CATEGORY_META[item.category] || CATEGORY_META.records;
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleRow(item.id)}
                          className={cx(
                            'flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-paper/60 sm:px-5',
                            isOpen && 'bg-paper/40',
                          )}
                        >
                          <Caret open={isOpen} />
                          <span
                            className="w-11 shrink-0 font-mono text-2xs tabular-nums text-muted"
                            title={formatUkTime(item.at)}
                          >
                            {formatTime(item.at)}
                          </span>
                        <span className={cx('hidden shrink-0 rounded-md border px-1.5 py-0.5 text-2xs font-semibold sm:inline-flex', meta.cls)}>
                          {meta.short}
                        </span>
                        {item.usesAi && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-2xs font-semibold text-violet-700">
                            <span aria-hidden="true">✦</span> AI
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                          {item.summary}
                        </span>
                        {!item.ok && (
                          <Tag tone="danger" className="shrink-0">Failed</Tag>
                        )}
                        {item.ai?.model && (
                          <span className="hidden max-w-[140px] truncate rounded-md bg-paper px-1.5 py-0.5 font-mono text-2xs text-muted md:inline">
                            {item.ai.model}
                          </span>
                        )}
                        <span className="hidden max-w-[130px] shrink-0 truncate text-right text-xs text-muted sm:inline">
                          {item.actor}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="space-y-3 border-t border-line bg-paper/40 px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="max-w-3xl text-sm leading-relaxed text-ink">
                              {item.verbose?.description || item.summary}
                            </p>
                            {item.recordHref && (
                              <a
                                href={item.recordHref}
                                className="shrink-0 rounded-lg border border-brand/30 bg-surface px-2.5 py-1 text-xs hover:bg-brand-soft text-ink underline decoration-edge underline-offset-2"
                              >
                                Open record
                              </a>
                            )}
                          </div>

                          {item.ai && (
                            <div className="grid grid-cols-2 gap-2 rounded-lg border border-violet-200/70 bg-violet-50/40 p-2.5 sm:grid-cols-4 lg:grid-cols-7">
                              <div>
                                <div className="text-xs font-medium text-muted">Job</div>
                                <div className="truncate font-medium text-ink">{item.ai.jobLabel}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Model</div>
                                <div className="truncate font-mono text-ink">{item.ai.model || '—'}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Provider</div>
                                <div className="truncate text-ink">{item.ai.provider || '—'}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Prompt</div>
                                <div className="tabular-nums text-ink">{item.ai.promptTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Completion</div>
                                <div className="tabular-nums text-ink">{item.ai.completionTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Total tokens</div>
                                <div className="font-semibold tabular-nums text-ink">{item.ai.totalTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-muted">Cost (£)</div>
                                <div className="font-semibold tabular-nums text-ink">£{item.ai.costGbp.toFixed(4)}</div>
                              </div>
                            </div>
                          )}

                          {item.verbose?.changes?.length > 0 && (
                            <div className="panel-inset overflow-x-auto">
                              <DataTable>
                                <thead>
                                  <tr>
                                    <th>Field</th>
                                    <th>Before</th>
                                    <th>After</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {item.verbose.changes.map((c) => (
                                    <tr key={c.field}>
                                      <td className="whitespace-nowrap font-mono text-2xs font-medium text-ink">{c.field}</td>
                                      <td className="max-w-[260px] break-words bg-rose-50/40 text-rose-800">{c.before}</td>
                                      <td className="max-w-[260px] break-words bg-emerald-50/40 text-emerald-800">{c.after}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </DataTable>
                            </div>
                          )}

                          {item.verbose?.metadata?.length > 0 && (
                            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 panel-inset px-3 py-2 sm:grid-cols-3 lg:grid-cols-4">
                              {item.verbose.metadata.map((m) => (
                                <div key={m.label} className="min-w-0">
                                  <dt className="text-xs font-medium text-muted">{m.label}</dt>
                                  <dd className="truncate font-medium text-ink" title={String(m.value)}>{String(m.value)}</dd>
                                </div>
                              ))}
                            </dl>
                          )}

                          {item.verbose?.payload && (
                            <details className="panel-inset">
                              <summary className="px-3 py-1.5 text-2xs">
                                Show raw details (JSON)
                              </summary>
                              <pre tabIndex={0} className="max-h-72 overflow-auto border-t border-line p-3 font-mono text-2xs leading-relaxed text-ink">
                                {JSON.stringify(item.verbose.payload, null, 2)}
                              </pre>
                            </details>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {hasMore && (
            <div className="flex justify-center py-4">
              <Button
                variant="secondary"
                disabled={loadingMore}
                onClick={() => fetchHistory({ append: true, cursor: nextBefore })}
              >
                {loadingMore ? 'Loading older events…' : 'Load older history'}
              </Button>
            </div>
          )}
        </div>
      )}
      </ListFrame>
    </>
  );
}

const KIND_LABEL = { email: 'Email', message: 'Message', ledger: 'Books', freeagent: 'FreeAgent', task: 'Task', payment: 'Payment', other: 'Other' };
const whenIso = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function ApprovalHistory() {
  const session=useSession();
  const history = useLoad(() => api.get('/api/approvals', { limit: 50 }), 'assistant-approval-history');
  if (!session.isAdmin) return null;
  return <>
    <PageHeader title="Approval history" />
    <Button href="#/history">All history</Button>
    <ErrorNotice error={history.error} onRetry={history.reload}/>
      <Card title="Recent decisions" subtitle="Recent approved, rejected and expired proposals" padded={false}>
        <Table rows={history.data || []} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">Nothing yet.</p>}
          columns={[
            { key: 'title', label: 'What', render: (a) => <div><div className="font-medium">{a.title}</div><div className="text-xs text-muted">{KIND_LABEL[a.kind] || a.kind} · from {a.requested_by} · run by {a.executor}</div></div> },
            { key: 'created_at', label: 'Asked', render: (a) => whenIso(a.created_at) },
            { key: 'status', label: 'Status', render: (a) => <Tag tone={{ pending: 'warning', approved: 'accent', done: 'success', rejected: 'neutral', failed: 'danger', expired: 'neutral', withdrawn: 'neutral' }[a.status]}>{a.status}</Tag> },
            { key: 'decided_by', label: 'Decided', render: (a) => (a.decided_by ? `${a.decided_by}, ${whenIso(a.decided_at)}` : '—') },
          ]} />
      </Card>
  </>;
}
