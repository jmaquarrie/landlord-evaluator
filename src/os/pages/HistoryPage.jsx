// System-wide Activity History (#/history).
// Shows every recorded action and AI call across NectarOS as scannable 1-liners,
// filterable by category, AI usage, status, date range, and search query, with
// expandable verbose descriptions, field diffs, AI token/cost stats, and record links.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Notice, Segmented, Select, Stat, Tag, cx, Chip, Heading, DataTable, Input, TextButton } from '../../components/ui.jsx';
import { hashQuery, navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, PageHeader, RequireServer, SkeletonList } from '../components.jsx';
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

const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s)
    ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`
    : s;
};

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

export function formatFullTime(iso) {
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(iso || '');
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
  a.download = `nectaros-history-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function HistoryPage() {
  return (
    <RequireServer title="History">
      <HistoryView />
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
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="History"
        actions={(
          <>
            <Button size="sm" onClick={() => fetchHistory({ append: false })} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
            {items.length > 0 && (
              <Button size="sm" onClick={toggleExpandAll}>
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={!items.length} onClick={() => exportHistoryCsv(items)}>
              Export CSV
            </Button>
          </>
        )}
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4">
        <Stat label="Events" value={stats.matched.toLocaleString('en-GB')} hint={`${items.length.toLocaleString('en-GB')} shown`} />
        <Stat label="AI actions" value={(stats.aiCount || 0).toLocaleString('en-GB')} hint={`${(stats.aiCallCount || 0).toLocaleString('en-GB')} model calls`} />
        <Stat label="AI tokens" value={formatTokens(stats.aiTokens)} hint={`£${(stats.aiCostGbp || 0).toFixed(2)} estimated`} />
        <Stat label="Failures" value={(stats.errorCount || 0).toLocaleString('en-GB')} tone={stats.errorCount > 0 ? 'danger' : 'neutral'} />
      </div>

      {/* Filter Bar */}
      <div className="panel space-y-2 p-2.5">
        {contactId && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Contact</span>
            <a href={`#/contact/${encodeURIComponent(contactId)}`} className="font-medium text-brand hover:underline">{contact.data?.name || contact.data?.company || 'This contact'}</a>
            <TextButton onClick={() => navigate('/history')}>Show everything</TextButton>
          </div>
        )}
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search actions, records, actors, AI models…"
            aria-label="Search history"
            className="min-w-0 w-full sm:min-w-[200px] sm:flex-1"
          />
          <div className="no-scrollbar max-w-full overflow-x-auto sm:shrink-0">
            <Segmented
              size="sm"
              label="Filter by AI usage"
              value={ai}
              onChange={setAi}
              options={AI_OPTIONS}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
          <div className="no-scrollbar flex w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0">
            <Chip active={category === 'all'}
              onClick={() => setCategory('all')}
            >
              All types
            </Chip>
            {categories.map((cat) => {
              const active = category === cat.id;
              return (
                <Chip active={active}
                  key={cat.id}
                  onClick={() => setCategory(cat.id)}
                >
                  {cat.label}
                </Chip>
              );
            })}
          </div>

          <div className="flex w-full flex-nowrap items-center gap-1.5 sm:w-auto sm:shrink-0">
            <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
              <Select
                value={days}
                onChange={setDays}
                aria-label="Date range"
                options={DAYS_OPTIONS}
              />
            </div>
            <Chip active={status === 'failed'} onClick={() => setStatus((s) => (s === 'failed' ? 'all' : 'failed'))}>Errors only</Chip>
            {hasActiveFilters && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>Reset</Button>
            )}
          </div>
        </div>
      </div>

      <ErrorNotice error={error} onRetry={() => fetchHistory({ append: false })} />

      {loading && !items.length ? (
        <Card><SkeletonList rows={6} /></Card>
      ) : items.length === 0 ? (
        <Card>
          <div className="py-8 text-center">
            <p className="font-display text-sm font-bold text-ink">No matching history events</p>
            <p className="mt-1 text-xs text-muted">
              {hasActiveFilters
                ? 'Try widening the date range or clearing your filters.'
                : 'Actions, automations, and AI activity will appear here as you use NectarOS.'}
            </p>
            {hasActiveFilters && (
              <div className="mt-3">
                <Button size="sm" onClick={resetFilters}>Reset filters</Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {grouped.map(([dk, rows]) => (
            <section key={dk} className="space-y-1">
              <div className="flex items-center justify-between px-1">
                <Heading as="h2" size="label">
                  {dayHeading(dk)}
                </Heading>
                <span className="text-2xs tabular-nums text-muted">
                  {rows.length} {rows.length === 1 ? 'event' : 'events'}
                </span>
              </div>
              <div className="panel overflow-hidden">
                {rows.map((item) => {
                  const isOpen = expandedIds.has(item.id);
                  const meta = CATEGORY_META[item.category] || CATEGORY_META.records;
                  return (
                    <div key={item.id} className="border-b border-line/70 last:border-0">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleRow(item.id)}
                        className={cx(
                          'flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-paper/60',
                          isOpen && 'bg-paper/50',
                        )}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className={cx('h-3.5 w-3.5 shrink-0 text-muted transition-transform', isOpen && 'rotate-90 text-ink')}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                        <span
                          className="w-11 shrink-0 font-mono text-2xs tabular-nums text-muted"
                          title={formatFullTime(item.at)}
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
                        <div className="space-y-3 border-t border-line/60 bg-paper/55 px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="max-w-3xl text-sm leading-relaxed text-ink">
                              {item.verbose?.description || item.summary}
                            </p>
                            {item.recordHref && (
                              <a
                                href={item.recordHref}
                                className="shrink-0 rounded-lg border border-brand/30 bg-surface px-2.5 py-1 text-xs font-medium text-brand hover:bg-brand-soft"
                              >
                                Open record
                              </a>
                            )}
                          </div>

                          {item.ai && (
                            <div className="grid grid-cols-2 gap-2 rounded-lg border border-violet-200/70 bg-violet-50/40 p-2.5 sm:grid-cols-4 lg:grid-cols-7">
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Job</div>
                                <div className="truncate font-medium text-ink">{item.ai.jobLabel}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Model</div>
                                <div className="truncate font-mono text-ink">{item.ai.model || '—'}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Provider</div>
                                <div className="truncate text-ink">{item.ai.provider || '—'}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Prompt</div>
                                <div className="tabular-nums text-ink">{item.ai.promptTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Completion</div>
                                <div className="tabular-nums text-ink">{item.ai.completionTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Total tokens</div>
                                <div className="font-semibold tabular-nums text-ink">{item.ai.totalTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-2xs font-medium uppercase tracking-wide text-muted">Cost (£)</div>
                                <div className="font-semibold tabular-nums text-ink">£{item.ai.costGbp.toFixed(4)}</div>
                              </div>
                            </div>
                          )}

                          {item.verbose?.changes?.length > 0 && (
                            <div className="panel-inset overflow-x-auto">
                              <DataTable size="sm">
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
                                  <dt className="text-2xs font-medium uppercase tracking-wide text-muted">{m.label}</dt>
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
                              <pre className="max-h-72 overflow-auto border-t border-line/60 p-3 font-mono text-2xs leading-relaxed text-ink">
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
            <div className="flex justify-center pt-1">
              <Button
                size="sm"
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
    </div>
  );
}
