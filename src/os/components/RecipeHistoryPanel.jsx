// What a recipe or one-shot has done, person by person, and what went wrong.
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Chip,
  EmptyState,
  Glyph,
  Heading,
  Input,
  Notice,
  Select,
  Tag,
  TextButton,
  Toggle,
  cx, RefreshButton } from '../../components/ui.jsx';
import { explainProblem, londonTime, runState, stepState } from '../../lib/runWords.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const ERROR_FILTER_OPTIONS = [
  { key: 'all', label: 'All' },
  { key: 'error', label: 'Went wrong' },
  { key: 'blocked', label: 'Held back by a rule' },
  { key: 'warning', label: 'Stopped early' },
];

function recordHref(type, id) {
  if (!type || !id) return null;
  const routes = {
    contact: `#/contact/${id}`,
    company: `#/company/${id}`,
    deal: `#/deal/${id}`,
    property: `#/property/${id}`,
    project: `#/project/${id}`,
    task: `#/tasks/${id}`,
    viewing: `#/viewings/${id}`,
    call: `#/calls/${id}`,
    email: `#/email/${id}`,
  };
  return routes[type] || null;
}

/** Blocked by a safety rule has no status of its own on a run or a step. */
const stateOf = (item) => (item.status === 'blocked' ? { label: 'Held back', tone: 'danger' } : item.kind === 'step' ? stepState(item) : runState(item.status));

function TimelineEntry({ item, onOpenRun }) {
  const isErr = item.status === 'failed' || item.status === 'blocked';
  const state = item.kind === 'audit' && !isErr ? null : stateOf(item);
  const raw = item.output || (item.detail && Object.keys(item.detail).length > 0 ? item.detail : null);
  return (
    <li className={cx('space-y-1 border-l-2 pl-3 py-1.5', isErr ? 'border-rose-400' : item.status === 'succeeded' ? 'border-emerald-400' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-ink">{item.kind === 'step' ? item.step_name : item.summary}</span>
          {state && <Tag tone={state.tone}>{state.label}</Tag>}
          {item.dry_run && <Tag tone="warning">Test</Tag>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-2xs tabular-nums text-muted">{londonTime(item.at)}</span>
          {item.kind === 'run' && <TextButton onClick={() => onOpenRun(item.run_id)}>Open</TextButton>}
        </div>
      </div>
      {item.kind === 'step' && <p className="text-xs leading-relaxed text-ink/85">{isErr ? explainProblem(item.error).what : item.summary}</p>}
      {raw && (
        <details className="text-2xs text-muted">
          <summary className="cursor-pointer select-none hover:text-ink">Technical details</summary>
          <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-paper p-2 text-2xs text-ink">
            {JSON.stringify({ step: item.step_type, event: item.event_type, by: item.actor, ...raw }, null, 2)}
          </pre>
        </details>
      )}
    </li>
  );
}

export default function RecipeHistoryPanel({
  recipeId,
  mode = 'history',
  onOpenRun,
  onCountsChange = null,
}) {
  const [includeDryRun, setIncludeDryRun] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [recordType, setRecordType] = useState('');
  const [errorFilter, setErrorFilter] = useState('all');
  const [expanded, setExpanded] = useState({});
  const [retryingId, setRetryingId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionMsg, setActionMsg] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useLoad(
    () => (recipeId
      ? api.get(`/api/recipes/${encodeURIComponent(recipeId)}/history`, {
        include_dry_run: includeDryRun ? 'true' : 'false',
        ...(recordType ? { record_type: recordType } : {}),
        ...(debouncedSearch ? { q: debouncedSearch } : {}),
        limit: 150,
      })
      : Promise.resolve(null)),
    `recipe-history:${recipeId}:${includeDryRun}:${recordType}:${debouncedSearch}`,
  );

  const data = load.data;
  const counts = data?.counts || { records: 0, runs: 0, actions: 0, failed: 0, blocked: 0, totalErrors: 0 };
  const records = data?.records || [];
  const allErrors = data?.errors || [];

  useEffect(() => {
    if (data?.counts && onCountsChange) {
      onCountsChange(data.counts);
    }
  }, [data?.counts, onCountsChange]);

  // Auto-expand when there is only one record (for example, a one-shot).
  const autoExpandSingle = records.length === 1;

  const availableRecordTypes = useMemo(() => {
    const types = new Set();
    for (const r of records) if (r.record_type) types.add(r.record_type);
    return [...types].sort();
  }, [records]);

  const filteredErrors = useMemo(() => {
    if (errorFilter === 'all') return allErrors;
    return allErrors.filter((e) => e.severity === errorFilter);
  }, [allErrors, errorFilter]);

  const toggleRecord = (key) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? autoExpandSingle) }));
  };

  const retryFailedStep = async (item) => {
    if (!item.run_id || !item.step_run_id) return;
    setRetryingId(item.step_run_id);
    setActionError(null);
    setActionMsg('');
    try {
      await api.post(`/api/runs/${encodeURIComponent(item.run_id)}/retry-step`, { stepRunId: item.step_run_id });
      setActionMsg(`Trying “${item.step_name || 'the step'}” again.`);
      await load.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setRetryingId(null);
    }
  };

  if (!recipeId) {
    return (
      <div className="panel p-4">
        <EmptyState
          title="Nothing yet"
          body="Save the recipe and run it. Everything it does then shows here."
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact metrics & toolbar */}
      <div className="panel space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-ink">
            {counts.runs ? `Run ${counts.runs === 1 ? 'once' : `${counts.runs} times`}` : 'Not run yet'}
            {counts.failed + counts.blocked > 0 ? ` · ${counts.failed + counts.blocked} problem${counts.failed + counts.blocked === 1 ? '' : 's'}` : ''}
          </span>
          <RefreshButton busy={load.loading} onClick={load.reload} />
        </div>

        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar">
          <Input
            size="sm"
            aria-label="Search history"
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-[180px] flex-1"
          />
          {availableRecordTypes.length > 1 && (
            <div className="w-40 shrink-0">
              <Select
                aria-label="Filter by record type"
                value={recordType}
                onChange={setRecordType}
                options={[
                  { value: '', label: 'All record types' },
                  ...availableRecordTypes.map((t) => ({ value: t, label: t.replace(/^./, (c) => c.toUpperCase()) })),
                ]}
              />
            </div>
          )}
          <div className="shrink-0">
            <Toggle label="Show tests too" checked={includeDryRun} onChange={setIncludeDryRun} />
          </div>
        </div>
      </div>

      <ErrorNotice error={load.error} onRetry={load.reload} />
      <ErrorNotice error={actionError} />
      {actionMsg && <Notice>{actionMsg}</Notice>}

      {load.loading && !data ? (
        <Loading />
      ) : mode === 'errors' ? (
        <div className="space-y-3">
          {allErrors.length > 0 && <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
            {ERROR_FILTER_OPTIONS.map((opt) => {
              const count = opt.key === 'all'
                ? allErrors.length
                : allErrors.filter((e) => e.severity === opt.key).length;
              return (
                <Chip
                  key={opt.key}
                  active={errorFilter === opt.key}
                  onClick={() => setErrorFilter(opt.key)}
                >
                  {opt.label} ({count})
                </Chip>
              );
            })}
          </div>}

          {filteredErrors.length === 0 ? (
            <div className="panel p-4">
              <EmptyState
                title="No problems"
                body="Everything it did went as planned."
              />
            </div>
          ) : (
            <div className="space-y-2">
              {filteredErrors.map((item) => {
                const href = recordHref(item.record_type, item.record_id);
                const label = item.severity === 'blocked' ? 'Held back' : item.kind === 'run_cancelled' ? 'Stopped' : item.kind === 'run_expired' ? 'Ran out of time' : 'Went wrong';
                const problem = item.step_run_id && item.severity !== 'warning' ? explainProblem(item.message) : { what: item.message };
                return (
                  <div key={item.id} className="panel space-y-2 p-3 sm:p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag tone={item.severity === 'warning' ? 'warning' : 'danger'}>{label}</Tag>
                          {item.dry_run && <Tag tone="warning">Test</Tag>}
                          {href ? (
                            <a href={href} className="text-sm font-semibold text-ink hover:text-brand">{item.record_label}</a>
                          ) : (
                            <span className="text-sm font-semibold text-ink">{item.record_label}</span>
                          )}
                          {item.step_name && (
                            <span className="text-xs text-muted">· {item.step_name}</span>
                          )}
                        </div>
                        <p className="text-sm leading-relaxed text-ink">{problem.what} {problem.fix && <span className="text-muted">{problem.fix}</span>}</p>
                        {problem.link && <TextButton href={problem.link.href}>{problem.link.label}</TextButton>}
                        <div className="text-2xs tabular-nums text-muted">
                          {londonTime(item.at)}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1.5 overflow-x-auto no-scrollbar">
                        {item.run_id && (
                          <Button size="sm" onClick={() => onOpenRun(item.run_id)}>See the run</Button>
                        )}
                        {item.can_retry && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={retryingId === item.step_run_id}
                            onClick={() => retryFailedStep(item)}
                          >
                            {retryingId === item.step_run_id ? 'Trying…' : 'Try again'}
                          </Button>
                        )}
                      </div>
                    </div>
                    {(problem.more || (item.detail && Object.keys(item.detail).length > 0)) && (
                      <details className="text-2xs text-muted">
                        <summary className="cursor-pointer select-none hover:text-ink">Technical details</summary>
                        <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-paper p-2 text-2xs text-ink">
                          {JSON.stringify({ message: item.message, by: item.actor, ...item.detail }, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : records.length === 0 ? (
        <div className="panel p-4">
          <EmptyState
            title="Nothing yet"
            body={includeDryRun ? 'Run or test the recipe and what it does shows here.' : 'Run the recipe and what it does shows here. Turn on Show tests too to see its tests.'}
          />
        </div>
      ) : (
        <div className="space-y-2.5">
          {records.map((rec) => {
            const isOpen = expanded[rec.key] ?? autoExpandSingle;
            const href = recordHref(rec.record_type, rec.record_id);
            return (
              <div key={rec.key} className="panel overflow-hidden">
                <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {href ? (
                        <a href={href} className="text-sm font-semibold text-ink hover:text-brand">{rec.record_label}</a>
                      ) : (
                        <Heading as="h3" size="section">{rec.record_label}</Heading>
                      )}
                      <Tag tone={runState(rec.latest_status).tone}>{runState(rec.latest_status).label}</Tag>
                      {rec.error_count + rec.blocked_count > 0 && rec.latest_status !== 'failed' && (
                        <Tag tone="danger">{rec.error_count + rec.blocked_count} problem{rec.error_count + rec.blocked_count === 1 ? '' : 's'}</Tag>
                      )}
                    </div>
                    <div className="text-2xs tabular-nums text-muted">
                      {rec.run_count > 1 ? `Run ${rec.run_count} times · ` : ''}Last did something {londonTime(rec.latest_at)}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1.5 overflow-x-auto no-scrollbar">
                    {rec.runs[0]?.id && (
                      <Button size="sm" onClick={() => onOpenRun(rec.runs[0].id)}>See the run</Button>
                    )}
                    <Button size="sm" onClick={() => toggleRecord(rec.key)}>
                      <Glyph name={isOpen ? 'up' : 'down'} className="!h-3.5 !w-3.5" />
                      {isOpen ? 'Hide steps' : 'Show steps'}
                    </Button>
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-line bg-paper/30 px-3 py-3 sm:px-4">
                    <ul className="space-y-2">
                      {rec.timeline.map((item) => (
                        <TimelineEntry key={item.id} item={item} onOpenRun={onOpenRun} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
