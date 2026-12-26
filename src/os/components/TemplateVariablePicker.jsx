// Filterable template variable picker for Recipes and One-shots.
// Shows attached object properties first for one-shots, or all object properties
// filterable by object and search query (including custom properties from field_definitions).
import { useMemo, useState } from 'react';
import { Input, Select, Tag } from '../../components/ui.jsx';
import { buildTemplateVariableGroups, normalizeObjectKey } from '../../lib/recipeTags.js';

export default function TemplateVariablePicker({
  recordType = null,
  customFields = [],
  inputsList = [],
  earlierSteps = [],
  isOneShot = false,
  attachedRecord = null,
  onInsert,
  compact = false,
}) {
  const primary = normalizeObjectKey(recordType);
  const [objectFilter, setObjectFilter] = useState(() => (isOneShot && primary ? primary : primary || 'all'));
  const [query, setQuery] = useState('');
  const [customOnly, setCustomOnly] = useState(false);

  const groups = useMemo(
    () => buildTemplateVariableGroups({
      recordType,
      customFields,
      inputsList,
      earlierSteps,
      isOneShot,
      attachedRecord,
    }),
    [recordType, customFields, inputsList, earlierSteps, isOneShot, attachedRecord],
  );

  const filterOptions = useMemo(() => [
    { value: 'all', label: 'All objects' },
    ...groups.map((g) => ({ value: g.id, label: g.label })),
  ], [groups]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = objectFilter === 'all'
      ? groups.flatMap((g) => g.items)
      : (groups.find((g) => g.id === objectFilter)?.items || []);
    return list.filter((item) => {
      if (customOnly && !item.custom) return false;
      if (!q) return true;
      return item.label.toLowerCase().includes(q) || item.token.toLowerCase().includes(q);
    });
  }, [groups, objectFilter, query, customOnly]);

  const hasCustom = useMemo(() => groups.some((g) => g.items.some((i) => i.custom)), [groups]);

  return (
    <div className="rounded-lg border border-line bg-paper/50 p-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wide text-muted">
          {compact ? 'Insert variable' : 'Insert template variable (click a field first, then click a variable)'}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            aria-label="Filter variables by object"
            value={objectFilter}
            onChange={setObjectFilter}
            options={filterOptions}
            className="w-40"
          />
          <Input
            type="search"
            aria-label="Search template variables"
            placeholder="Filter…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-32"
          />
          {hasCustom && (
            <label className="flex items-center gap-1 text-2xs text-muted">
              <input type="checkbox" checked={customOnly} onChange={(e) => setCustomOnly(e.target.checked)} />
              Custom only
            </label>
          )}
        </div>
      </div>
      {visibleItems.length === 0 ? (
        <p className="text-xs text-muted">No matching variables for this filter.</p>
      ) : (
        <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
          {visibleItems.map((c) => (
            <button
              key={c.token}
              type="button"
              title={`${c.label} (${c.token})`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onInsert(c.token)}
              className="panel-inset inline-flex items-center gap-1 px-2 py-0.5 font-mono text-2xs text-brand hover:border-brand hover:bg-brand-soft/40"
            >
              <span>{c.token}</span>
              {c.custom && <Tag tone="accent">custom</Tag>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
