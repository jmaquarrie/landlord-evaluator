// The calendar as a timeline by the hour, for a week or one day (F-422). Things without a time of
// their own, such as tasks, sit in a row along the top.
import { useEffect, useRef, useState } from 'react';
import { OwnerMark } from './RecordOwner.jsx';
import { cx } from '../../components/ui.jsx';
import { calendarDay, calendarTime, dayTimeline } from '../../lib/calendar.js';

const HOUR = 48; // pixels
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const names = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;

/** Each kind of entry has one colour: on its filter button, in the month and in the hours (F-559). */
export const KINDS = {
  Tasks: { chip: 'purple', dot: 'bg-indigo-500', box: 'border-indigo-200 bg-indigo-50' },
  Viewings: { chip: 'brand', dot: 'bg-brand', box: 'border-brand/30 bg-brand-soft' },
  Synced: { chip: 'info', dot: 'bg-sky-500', box: 'border-sky-200 bg-sky-50' },
  Manual: { chip: 'success', dot: 'bg-emerald-500', box: 'border-emerald-200 bg-emerald-50' },
};

/** One look for an entry in every view. */
export const entryStyle = (v) => cx('rounded-md border text-left text-xs transition',
  v.status === 'cancelled' ? 'border-line bg-paper text-muted line-through'
    : cx((KINDS[v.category] || KINDS.Manual).box, 'text-ink hover:border-brand', v.status === 'completed' && 'opacity-60'));

function Now() {
  const [minute, setMinute] = useState(() => { const [h, m] = calendarTime(Date.now()).split(':').map(Number); return h * 60 + m; });
  useEffect(() => {
    const t = setInterval(() => { const [h, m] = calendarTime(Date.now()).split(':').map(Number); setMinute(h * 60 + m); }, 60000);
    return () => clearInterval(t);
  }, []);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-rose-500" style={{ top: (minute / 60) * HOUR }} />;
}

/** @param {{ days: string[], rows: object[], onOpen: (entry: object) => void, onAdd: (iso: string, time: string) => void, onDay?: (iso: string) => void }} props */
export default function CalendarDays({ days, rows, onOpen, onAdd, onDay }) {
  const box = useRef(null);
  const today = calendarDay(Date.now());
  const plan = days.map((iso) => ({ iso, ...dayTimeline(rows, iso) }));
  const first = Math.min(8 * 60, ...plan.flatMap((d) => d.timed.map((t) => t.from)));
  // Start at the working day, or earlier when something is on before it.
  useEffect(() => { if (box.current) box.current.scrollTop = Math.max(0, (first / 60) * HOUR - 8); }, [days[0], days.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const columns = { gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div ref={box} className="max-h-[70dvh] overflow-auto" tabIndex={0} aria-label={days.length > 1 ? 'Week by the hour' : 'Day by the hour'} role="region">
      <div className={cx(days.length > 1 && 'min-w-[44rem] sm:min-w-0')}>
        <div className="sticky top-0 z-20 border-b border-line bg-surface">
          <div className="grid" style={columns}>
            <span />
            {days.map((iso) => (
              <button key={iso} type="button" disabled={!onDay} onClick={() => onDay?.(iso)} aria-current={iso === today ? 'date' : undefined}
                aria-label={new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                className="flex items-center justify-center gap-1.5 border-l border-line py-2 text-xs font-medium text-muted enabled:hover:text-brand">
                {names.format(new Date(`${iso}T12:00:00Z`))}
                <span className={cx('inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 tabular-nums', iso === today ? 'bg-solid font-semibold text-white' : 'text-ink')}>{Number(iso.slice(8))}</span>
              </button>
            ))}
          </div>
          {plan.some((d) => d.allDay.length) && (
            <div className="grid border-t border-line" style={columns}>
              <span className="px-1 py-1.5 text-right text-2xs leading-tight text-muted">All day</span>
              {plan.map((d) => (
                <div key={d.iso} className="max-h-24 min-w-0 space-y-1 overflow-y-auto border-l border-line p-1">
                  {d.allDay.map((v) => (
                    <button key={v.id} type="button" title={v.title} onClick={() => onOpen(v)} className={cx('flex w-full items-center gap-1 px-1.5 py-0.5', entryStyle(v))}><span className="min-w-0 truncate">{v.title}</span><OwnerMark id={v.owner_user_id} /></button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="relative grid" style={{ ...columns, height: 24 * HOUR }}>
          <div className="relative">
            {HOURS.slice(1).map((h) => <span key={h} className="absolute right-1.5 -translate-y-1/2 text-2xs tabular-nums text-muted" style={{ top: h * HOUR }}>{hourLabel(h)}</span>)}
          </div>
          {plan.map((d) => (
            <div key={d.iso} className={cx('relative border-l border-line', d.iso === today && 'bg-brand-soft/20')}>
              {HOURS.map((h) => (
                <button key={h} type="button" tabIndex={-1} aria-label={`New event at ${hourLabel(h)}`} onClick={() => onAdd(d.iso, hourLabel(h))}
                  className="absolute inset-x-0 border-b border-line/70 hover:bg-paper" style={{ top: h * HOUR, height: HOUR }} />
              ))}
              {d.iso === today && <Now />}
              {d.timed.map((t) => {
                const v = t.entry;
                const label = `${calendarTime(v.scheduled_for)}${v.end_at ? ` to ${calendarTime(v.end_at)}` : ''}`;
                return (
                  <button key={v.id} type="button" title={`${label}, ${v.title}`} onClick={() => onOpen(v)}
                    className={cx('absolute overflow-hidden px-1.5 py-0.5 leading-tight', entryStyle(v))}
                    style={{ top: (t.from / 60) * HOUR + 1, height: ((t.to - t.from) / 60) * HOUR - 2, left: `calc(${(t.lane / t.lanes) * 100}% + 2px)`, width: `calc(${100 / t.lanes}% - 4px)` }}>
                    <span className="flex items-center gap-1 font-semibold"><span className="min-w-0 truncate">{v.title}</span><OwnerMark id={v.owner_user_id} /></span>
                    {t.to - t.from >= 45 && <span className="block truncate tabular-nums text-muted">{label}</span>}
                    {t.to - t.from >= 75 && v.address && <span className="block truncate text-muted">{v.address}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
