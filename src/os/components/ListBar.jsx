// The one toolbar over every list: which view, View settings, Sort and Filter on the left, Search on the right.
// What is set shows as a small label you can take off, so you always know why a list is short.
import { useId, useState } from 'react';
import { CONTROL, Glyph, IconButton, Input, Select, TextButton, cx } from '../../components/ui.jsx';
import { UNARY_OPERATORS, describeRule } from '../../lib/filterEngine.js';
import { ActionsMenu } from '../components.jsx';
import FilterBuilder from './FilterBuilder.jsx';
import ObjectActions from './ObjectActions.jsx';

/** A list from edge to edge, with its toolbar. Everything of the list goes inside. */
export function ListFrame({ children, className }) {
  return <section className={cx('list-frame', className)}>{children}</section>;
}

const Trigger = ({ icon, children, dashed, ...props }) => (
  <button type="button" aria-haspopup="true" {...props} className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 font-medium text-ink transition hover:bg-paper', CONTROL, dashed ? 'border-dashed border-edge text-muted' : 'border-edge bg-surface')}>
    <Glyph name={icon} className="text-muted" />{children}
  </button>
);

/**
 * @param {object} props
 * @param {{ label: string, icon?: string, title?: string, items: object[] }} [props.view]  the views, as ActionsMenu items
 * @param {object[]} [props.settings]  what View settings holds, as ActionsMenu items
 * @param {{ value, options: {value,label}[], onChange, dir?: 'asc'|'desc', onDir?, label? }} [props.sort]
 * @param {{ value, options: {value,label}[], onChange, label? }} [props.groupBy]
 * @param {{ key, label, value, off?, options, onChange }[]} [props.filters]  a filter is set when its value isn't `off` ('')
 * @param {{ fields: object[], value: { logic, rules }, onChange: Function }} [props.ruleFilter]
 * @param {{ value, onChange, label }} [props.search]
 * @param {() => void} [props.onClear]  takes off the search and every filter
 */
export default function ListBar({ view, settings, sort, groupBy, filters = [], ruleFilter, search, onClear, facts, first = true, children }) {
  const [finding, setFinding] = useState(false);
  const id = useId();
  const shown = filters.filter(Boolean);
  const set = shown.filter((f) => f.value !== (f.off ?? ''));
  const rawRules = Array.isArray(ruleFilter?.value?.rules) ? ruleFilter.value.rules : [];
  const activeRules = rawRules
    .map((rule, idx) => ({ rule, idx }))
    .filter(({ rule }) => rule?.field && rule?.op && (UNARY_OPERATORS.has(rule.op) || (rule.value !== '' && rule.value != null)));
  // Pages pass false for what a view doesn't have.
  const sorted = sort && sort.options.find((o) => o.value === sort.value);
  const grouped = groupBy && groupBy.options.find((o) => o.value === groupBy.value);
  const choices = (settings || []).filter(Boolean);
  const showSearch = finding || Boolean(search?.value);
  const showFilterPopover = shown.length > 0 || Boolean(ruleFilter?.fields?.length);
  const hasActiveFilter = set.length > 0 || activeRules.length > 0 || Boolean(search?.value);
  const box = (extra) => search && <Input type="search" aria-label={search.label} placeholder={search.placeholder || search.label} value={search.value} onChange={(e) => search.onChange(e.target.value)} {...extra} />;
  return (
    <div className={cx('no-print border-b border-line', first && 'list-top')}>
      <div className="flex items-center gap-2 px-3 py-2 sm:px-5">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {view && <ActionsMenu label={view.title || 'View'} items={view.items} trigger={({ open, toggle }) => (
            <Trigger data-view-name={view.label} icon={view.icon || 'list'} aria-expanded={open} aria-label={`${view.title || 'View'}: ${view.label}`} onClick={toggle}>{view.label}<Glyph name="down" className="text-muted" /></Trigger>
          )} />}
          {choices.length > 0 && <ActionsMenu label="View settings" items={choices} trigger={({ open, toggle }) => (
            <Trigger icon="settings" aria-expanded={open} aria-label="View settings" onClick={toggle}><span className="max-sm:hidden">View settings</span></Trigger>
          )} />}
          {(view || choices.length > 0) && (sort || groupBy || showFilterPopover) && <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-line" />}
          {sort && <ActionsMenu label={sort.label || 'Sort'} items={[
            ...sort.options.map((o) => ({ label: o.label, icon: 'sort', selected: o.value === sort.value, onClick: () => sort.onChange(o.value) })),
            ...(sort.onDir ? ['divider', { label: 'Lowest or A first', icon: 'up', selected: sort.dir !== 'desc', onClick: () => sort.onDir('asc') }, { label: 'Highest or Z first', icon: 'down', selected: sort.dir === 'desc', onClick: () => sort.onDir('desc') }] : []),
          ]} trigger={({ open, toggle }) => (
            <Trigger icon="sort" aria-expanded={open} aria-label={`${sort.label || 'Sort'}: ${sorted?.label || 'none'}`} onClick={toggle}><span className="max-sm:hidden">Sorted by</span> {sorted?.label || 'nothing'}</Trigger>
          )} />}
          {groupBy && <ActionsMenu label={groupBy.label || 'Group by'} items={groupBy.options.map((o) => ({
            label: o.label, icon: 'folder', selected: o.value === groupBy.value, onClick: () => groupBy.onChange(o.value),
          }))} trigger={({ open, toggle }) => (
            <Trigger dashed={!groupBy.value} icon="folder" aria-expanded={open} aria-label={`${groupBy.label || 'Group by'}: ${grouped?.label || 'None'}`} onClick={toggle}>
              <span className="max-sm:hidden">{groupBy.value ? 'Grouped by' : 'Group by'}</span>{groupBy.value ? ` ${grouped?.label || groupBy.value}` : ''}
            </Trigger>
          )} />}
          {set.map((f) => (
            <span key={f.key} className={cx(CONTROL, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-paper pl-2.5 leading-none')}>
              <span className="text-muted">{f.label}</span>
              <span className="max-w-[160px] truncate font-medium text-ink">{f.options.find((o) => o.value === f.value)?.label || f.value}</span>
              <IconButton icon="close" label={`Take off the ${f.label.toLowerCase()} filter`} onClick={() => f.onChange(f.off ?? '')} />
            </span>
          ))}
          {activeRules.map(({ rule, idx }) => (
            <span key={`rule-${idx}-${rule.field}`} className={cx(CONTROL, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-paper pl-2.5 leading-none')}>
              <span className="max-w-[200px] truncate font-medium text-ink">{describeRule(rule, ruleFilter.fields)}</span>
              <IconButton icon="close" label={`Remove ${describeRule(rule, ruleFilter.fields)} filter`} onClick={() => ruleFilter.onChange({
                logic: ruleFilter.value?.logic || 'and',
                rules: rawRules.filter((_, i) => i !== idx),
              })} />
            </span>
          ))}
          {showFilterPopover && <ObjectActions label="Filter" trigger={({ open, toggle }) => <Trigger dashed icon="filter" aria-expanded={open} onClick={toggle}>Filter</Trigger>}>
            <div className="space-y-2.5 p-2">
              {shown.map((f) => <Select key={f.key} label={f.label} value={f.value} options={f.options} onChange={f.onChange} />)}
              {ruleFilter?.fields?.length > 0 && <FilterBuilder fields={ruleFilter.fields} value={ruleFilter.value} onChange={ruleFilter.onChange} />}
            </div>
          </ObjectActions>}
          {onClear && hasActiveFilter && <TextButton tone="muted" onClick={() => {
            if (ruleFilter) ruleFilter.onChange({ logic: 'and', rules: [] });
            onClear();
          }} className="shrink-0 px-1">Clear</TextButton>}
        </div>
        {facts && <span className="hidden shrink-0 text-xs tabular-nums text-muted xl:block">{facts}</span>}
        {children}
        {search && <>
          {box({ className: 'hidden w-44 shrink-0 sm:block lg:w-56' })}
          <span className="sm:hidden"><IconButton boxed icon="search" label={search.label} aria-expanded={showSearch} aria-controls={id} onClick={() => { if (showSearch) search.onChange(''); setFinding(!showSearch); }} /></span>
        </>}
      </div>
      {search && showSearch && <div id={id} className="px-3 pb-2 sm:hidden">{box({ className: 'w-full', autoFocus: finding })}</div>}
    </div>
  );
}

