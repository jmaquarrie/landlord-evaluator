// The one toolbar over every list: View and Filter on the left, Search on the right. View holds the layout, saved views,
// sorting, grouping, columns and saving what you see as a view.
// What is set shows as a small label you can take off, so you always know why a list is short.
import { useId, useState } from 'react';
import { CONTROL, Glyph, IconButton, Input, Select, TextButton, cx } from '../../components/ui.jsx';
import { UNARY_OPERATORS, describeRule } from '../../lib/filterEngine.js';
import { MenuItems } from '../components.jsx';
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
 * @param {object[]} [props.settings]  more choices for the View menu, such as Edit columns
 * @param {{ value, options: {value,label}[], onChange, dir?: 'asc'|'desc', onDir?, label? }} [props.sort]
 * @param {{ value, options: {value,label}[], onChange, label? }} [props.groupBy]
 * @param {() => void} [props.onSave]  keeps what is showing as a view of your own
 * @param {(() => void) | false} [props.onDelete]  deletes the saved view that is showing
 * @param {{ key, label, value, off?, options, onChange }[]} [props.filters]  a filter is set when its value isn't `off` ('')
 * @param {{ key, label, value, onRemove }[]} [props.chips]  extra active filter pills shown beside the filter menu
 * @param {React.ReactNode} [props.filterExtra]  extra controls shown inside the Filter popover (e.g. a date range)
 * @param {{ fields: object[], value: { logic, rules }, onChange: Function }} [props.ruleFilter]
 * @param {{ value, onChange, label }} [props.search]
 * @param {() => void} [props.onClear]  takes off the search and every filter
 */
export default function ListBar({ view, settings, sort, groupBy, onSave, onDelete, filters = [], chips = [], filterExtra, ruleFilter, search, onClear, facts, first = true, children }) {
  const [finding, setFinding] = useState(false);
  const id = useId();
  const shown = filters.filter(Boolean);
  const activeChips = chips.filter(Boolean);
  const set = shown.filter((f) => f.value !== (f.off ?? ''));
  const rawRules = Array.isArray(ruleFilter?.value?.rules) ? ruleFilter.value.rules : [];
  const activeRules = rawRules
    .map((rule, idx) => ({ rule, idx }))
    .filter(({ rule }) => rule?.field && rule?.op && (UNARY_OPERATORS.has(rule.op) || (rule.value !== '' && rule.value != null)));
  // Pages pass false for what a view doesn't have.
  const sorted = sort && sort.options.find((o) => o.value === sort.value);
  const grouped = groupBy && groupBy.options.find((o) => o.value === groupBy.value);
  const choices = [...(settings || []), ...(onSave ? ['divider', { label: 'Save this view', icon: 'star', onClick: onSave }] : []), onDelete && { label: 'Delete this view', danger: true, onClick: onDelete }].filter(Boolean);
  const hasView = Boolean(view || sort || groupBy || choices.length);
  const title = view?.title || 'View';
  // Only what you changed from how the list starts, so the button stays short.
  const changed = [sorted && sort.value !== sort.options[0].value && sorted.label, groupBy?.value && `by ${(grouped?.label || groupBy.value).toLowerCase()}`].filter(Boolean).join(', ');
  const showSearch = finding || Boolean(search?.value);
  const showFilterPopover = shown.length > 0 || Boolean(ruleFilter?.fields?.length) || Boolean(filterExtra);
  const hasActiveFilter = set.length > 0 || activeRules.length > 0 || activeChips.length > 0 || Boolean(search?.value);
  const clearAll = () => {
    if (ruleFilter) ruleFilter.onChange({ logic: 'and', rules: [] });
    onClear?.();
  };
  const box = (extra) => search && <Input type="search" aria-label={search.label} placeholder={search.placeholder || search.label} value={search.value} onChange={(e) => search.onChange(e.target.value)} {...extra} />;
  return (
    <div className={cx('no-print border-b border-line', first && 'list-top')}>
      <div className={cx('flex min-h-[44px] items-center gap-2 px-3 py-2 sm:px-5', children && 'flex-wrap sm:flex-nowrap')}>
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {hasView && <ObjectActions label={title} trigger={({ open, toggle }) => (
            <Trigger data-view-name={view?.label} icon={view?.icon || 'settings'} aria-expanded={open} aria-label={view ? `${title}: ${view.label}` : title} onClick={toggle}>
              {view?.label || 'View'}{changed && <span className="font-normal text-muted">{changed}</span>}<Glyph name="down" className="text-muted" />
            </Trigger>
          )}>
            {view && <MenuItems items={view.items} />}
            {(sort || groupBy) && <div className={cx('space-y-2 px-2 py-2', view && 'border-t border-line')}>
              {sort && <Select label={sort.label || 'Sort'} value={sort.value} options={sort.options} onChange={sort.onChange} />}
              {sort?.onDir && <Select label="Order" value={sort.dir === 'desc' ? 'desc' : 'asc'} options={[{ value: 'asc', label: 'Lowest or A first' }, { value: 'desc', label: 'Highest or Z first' }]} onChange={sort.onDir} />}
              {groupBy && <Select label={groupBy.label || 'Group by'} value={groupBy.value} options={groupBy.options} onChange={groupBy.onChange} />}
            </div>}
            {choices.length > 0 && <>{(view || sort || groupBy) && <hr className="border-line" />}<MenuItems items={choices} /></>}
          </ObjectActions>}
          {set.map((f) => (
            <span key={f.key} className={cx(CONTROL, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-paper pl-2.5 leading-none')}>
              <span className="text-muted">{f.label}</span>
              <span className="max-w-[160px] truncate font-medium text-ink">{f.options.find((o) => o.value === f.value)?.label || f.value}</span>
              <IconButton icon="close" label={`Take off the ${f.label.toLowerCase()} filter`} onClick={() => f.onChange(f.off ?? '')} />
            </span>
          ))}
          {activeChips.map((c) => (
            <span key={c.key} className={cx(CONTROL, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-paper pl-2.5 leading-none')}>
              <span className="text-muted">{c.label}</span>
              <span className="max-w-[160px] truncate font-medium text-ink">{c.value}</span>
              <IconButton icon="close" label={`Take off the ${c.label.toLowerCase()} filter`} onClick={c.onRemove} />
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
          {showFilterPopover && <ObjectActions keepOpen wide={Boolean(ruleFilter?.fields?.length)} label="Filter" trigger={({ open, toggle }) => <Trigger dashed icon="filter" aria-expanded={open} onClick={toggle}>Filter</Trigger>}>
            <div className="space-y-2.5 p-2">
              {shown.map((f) => <Select key={f.key} label={f.label} value={f.value} options={f.options} onChange={f.onChange} />)}
              {filterExtra}
              {ruleFilter?.fields?.length > 0 && <FilterBuilder bordered={shown.length > 0 || Boolean(filterExtra)} fields={ruleFilter.fields} value={ruleFilter.value} onChange={ruleFilter.onChange} />}
              {onClear && hasActiveFilter && (
                <div className="border-t border-line pt-2">
                  <TextButton tone="muted" data-close-menu="true" onClick={clearAll}>Clear all filters</TextButton>
                </div>
              )}
            </div>
          </ObjectActions>}
          {onClear && hasActiveFilter && <TextButton tone="muted" onClick={clearAll} className="shrink-0 px-1">Clear</TextButton>}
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

