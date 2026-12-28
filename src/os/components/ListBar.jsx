// The one toolbar over every list: which view, View settings, Sort and Filter on the left, Search on the right.
// What is set shows as a small label you can take off, so you always know why a list is short.
import { useId, useState } from 'react';
import { CONTROL, Glyph, IconButton, Input, Select, TextButton, cx } from '../../components/ui.jsx';
import { ActionsMenu } from '../components.jsx';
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
 * @param {{ key, label, value, off?, options, onChange }[]} [props.filters]  a filter is set when its value isn't `off` ('')
 * @param {{ value, onChange, label }} [props.search]
 * @param {() => void} [props.onClear]  takes off the search and every filter
 */
export default function ListBar({ view, settings, sort, filters = [], search, onClear, facts, first = true, children }) {
  const [finding, setFinding] = useState(false);
  const id = useId();
  const shown = filters.filter(Boolean);
  const set = shown.filter((f) => f.value !== (f.off ?? ''));
  const sorted = sort?.options.find((o) => o.value === sort.value);
  const choices = (settings || []).filter(Boolean);
  const showSearch = finding || Boolean(search?.value);
  const box = (extra) => search && <Input type="search" aria-label={search.label} placeholder={search.placeholder || search.label} value={search.value} onChange={(e) => search.onChange(e.target.value)} {...extra} />;
  return (
    <div className={cx('no-print border-b border-line', first && 'list-top')}>
      <div className="flex items-center gap-2 px-3 py-1.5 sm:px-5">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {view && <ActionsMenu label={view.title || 'View'} items={view.items} trigger={({ open, toggle }) => (
            <Trigger data-view-name={view.label} icon={view.icon || 'list'} aria-expanded={open} aria-label={`${view.title || 'View'}: ${view.label}`} onClick={toggle}>{view.label}<Glyph name="down" className="text-muted" /></Trigger>
          )} />}
          {choices.length > 0 && <ActionsMenu label="View settings" items={choices} trigger={({ open, toggle }) => (
            <Trigger icon="settings" aria-expanded={open} aria-label="View settings" onClick={toggle}><span className="max-sm:hidden">View settings</span></Trigger>
          )} />}
          {(view || choices.length > 0) && (sort || shown.length > 0) && <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-line" />}
          {sort && <ActionsMenu label={sort.label || 'Sort'} items={[
            ...sort.options.map((o) => ({ label: o.label, icon: 'sort', selected: o.value === sort.value, onClick: () => sort.onChange(o.value) })),
            ...(sort.onDir ? ['divider', { label: 'Lowest or A first', icon: 'up', selected: sort.dir !== 'desc', onClick: () => sort.onDir('asc') }, { label: 'Highest or Z first', icon: 'down', selected: sort.dir === 'desc', onClick: () => sort.onDir('desc') }] : []),
          ]} trigger={({ open, toggle }) => (
            <Trigger icon="sort" aria-expanded={open} aria-label={`${sort.label || 'Sort'}: ${sorted?.label || 'none'}`} onClick={toggle}><span className="max-sm:hidden">Sorted by</span> {sorted?.label || 'nothing'}</Trigger>
          )} />}
          {set.map((f) => (
            <span key={f.key} className={cx(CONTROL, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-paper pl-2.5')}>
              <span className="text-muted">{f.label}</span>
              <span className="max-w-[160px] truncate font-medium text-ink">{f.options.find((o) => o.value === f.value)?.label || f.value}</span>
              <IconButton icon="close" label={`Take off the ${f.label.toLowerCase()} filter`} onClick={() => f.onChange(f.off ?? '')} />
            </span>
          ))}
          {shown.length > 0 && <ObjectActions label="Filter" trigger={({ open, toggle }) => <Trigger dashed icon="filter" aria-expanded={open} onClick={toggle}>Filter</Trigger>}>
            <div className="space-y-2.5 p-1.5">
              {shown.map((f) => <Select key={f.key} label={f.label} value={f.value} options={f.options} onChange={f.onChange} />)}
            </div>
          </ObjectActions>}
          {onClear && (set.length > 0 || search?.value) && <TextButton tone="muted" onClick={onClear} className="shrink-0 px-1">Clear</TextButton>}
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

