// The one bar over Email, Calls and WhatsApp: what to show, a quick filter, the menus that suit that page, then search.
import { Chip, Input, Picker, Segmented, TextButton, cx } from '../../components/ui.jsx';
import { CommsNewMenu } from './CommsActions.jsx';

/** "Later (3)", or just "Later" when there are none. */
export const withCount = (label, n) => (n > 0 ? `${label} (${n})` : label);

/**
 * @param {object} props
 * @param {string} props.name  the page, for screen readers
 * @param {{ value, options: {value,label}[], onChange }} props.show
 * @param {{ label, active, count?, onClick }[]} [props.chips]
 * @param {{ label, value, options: {value,label}[], onChange, title? }[]} [props.menus]
 * @param {{ label, value, onChange }} props.search
 * @param {() => void} [props.onClear]  takes off the search and every filter
 * @param {boolean} [props.hideOnPhone]  something is open, which fills a phone
 * @param {React.ReactNode} [props.above]  messages over the bar
 * @param {React.ReactNode} [props.children]  more ways to search, after the search box
 */
export default function InboxBar({ name, show, chips = [], menus = [], search, onClear, hideOnPhone, above, children }) {
  return (
    <div role="search" aria-label={name} className={cx('list-top sticky top-[51px] z-20 border-b border-line bg-surface px-3 py-2 sm:px-5 lg:top-12', hideOnPhone && 'hidden lg:block')}>
      {above}
      <div className="flex flex-col gap-1.5 lg:flex-row lg:flex-wrap lg:items-center lg:gap-2">
        <div className="no-scrollbar flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto lg:w-auto lg:overflow-visible">
          <Segmented label={`${name} to show`} value={show.value} onChange={show.onChange} options={show.options} />
          {chips.map((c) => <Chip key={c.label} active={c.active} count={c.count || undefined} onClick={c.onClick}>{c.label}</Chip>)}
        </div>
        {/* One line on a phone (F-445). */}
        {menus.length > 0 && <div className="no-scrollbar flex w-full min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto sm:contents">
          {menus.map((m) => (
            <Picker key={m.label} aria-label={m.label} title={m.title} value={m.value} onChange={(e) => m.onChange(e.target.value)}
              className="min-w-[116px] shrink-0 sm:min-w-0 sm:max-w-[220px] sm:flex-none">
              {m.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Picker>
          ))}
        </div>}
        <div className="relative flex w-full min-w-0 flex-nowrap items-center gap-1.5 lg:min-w-[260px] lg:flex-1">
          <Input type="search" aria-label={search.label} placeholder={search.label} value={search.value} onChange={(e) => search.onChange(e.target.value)}
            className="min-w-0 flex-1" />
          {children}
          {onClear && <TextButton tone="muted" onClick={onClear} className="shrink-0 px-1">Clear</TextButton>}
          <CommsNewMenu />
        </div>
      </div>
    </div>
  );
}

/** The quiet line over a list that says how many are in it. */
export function InboxCount({ n, one, many = `${one}s` }) {
  return <div className="flex min-h-[40px] items-center border-b border-line px-3 py-1.5 text-xs text-muted sm:px-4">{n} {n === 1 ? one : many}</div>;
}
