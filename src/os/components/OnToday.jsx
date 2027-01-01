// Puts "Show on Today" on a report: a link at the right of the report's own top bar, there while
// you point at the report, tap it on a touch screen or tab to it (F-397, F-414, F-526).
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Button, CardCorner, CardLink, TextButton, cx } from '../../components/ui.jsx';
import { ErrorNotice } from '../components.jsx';
import { reportCard } from '../../lib/todayCards.js';
import { useTodayCards } from '../useTodayCards.js';
import ReportEdit from './ReportEdit.jsx';
import { gridStyle, reportSize } from '../../lib/reportWidths.js';
import ResizeCorner from './ResizeCorner.jsx';

const TodayReport = lazy(() => import('./TodayReport.jsx'));

/** The small box of controls on a card's top edge. For Today's figures, which have no top bar. It can't be pressed until it shows. */
export function EdgeControls({ className, children }) {
  return (
    <div className={cx('absolute bottom-full right-3 z-20 flex items-center gap-1 p-1 transition no-print focus-within:pointer-events-auto focus-within:opacity-100',
      'pointer-events-none opacity-0 [@media(hover:hover)]:hover:opacity-100 [@media(hover:hover)]:group-hover/card:pointer-events-auto [@media(hover:hover)]:group-hover/card:opacity-100', className)}>
      {children}
    </div>
  );
}

/** True once the box is tapped with a finger, until something else is. */
export function useTapped(box) {
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    const tap = (e) => { if (e.pointerType !== 'mouse') setTapped(Boolean(box.current?.contains(e.target))); };
    document.addEventListener('pointerup', tap);
    return () => document.removeEventListener('pointerup', tap);
  }, [box]);
  return tapped;
}

/** The same as a button, for a report's figures: they have no top bar, so it goes left of the page's Actions. */
export function useShowOnToday(id) {
  const cards = useTodayCards();
  const on = cards.reports.includes(id);
  return { label: on ? 'Remove from Today' : 'Show on Today', onClick: () => (on ? cards.dropReport(id) : cards.addReport(id)), error: cards.error };
}
export function ShowOnToday({ id }) {
  const { label, onClick, error } = useShowOnToday(id);
  return <><Button onClick={onClick}>{label}</Button>{error && <ErrorNotice error={error} />}</>;
}

/** `onWide` saves the grid size selected at the corner. `editable` adds the pencil (F-455). Once the report has filters of its own it is drawn with those, not the page's. */
export default function OnToday({ id, title, className, editable, wide = false, size, onWide, children }) {
  const cards = useTodayCards();
  const box = useRef(null);
  const tapped = useTapped(box);
  const on = cards.reports.includes(id);
  // Custom dashboards already provide their own editor with the dashboard date range.
  const definition = id.startsWith('custom:') ? null : reportCard(id);
  const link = (
    <TextButton onClick={() => (on ? cards.dropReport(id) : cards.addReport(id))}
      className={cx('whitespace-nowrap px-1.5 py-1 transition no-print focus-visible:pointer-events-auto focus-visible:opacity-100',
        tapped ? 'opacity-100 pointer-events-auto' : 'pointer-events-none opacity-0 [@media(hover:hover)]:group-hover/card:pointer-events-auto [@media(hover:hover)]:group-hover/card:opacity-100')}>
      {on ? 'Remove from Today' : 'Show on Today'}
    </TextButton>
  );
  return (
    <div ref={box} style={size && gridStyle(size)} className={cx('group/card relative min-w-0', size ? 'report-slot' : wide && 'xl:col-span-2', className)}>
      <div className={size ? 'report-content' : 'contents'}>
      <CardLink.Provider value={link}>
        <CardCorner.Provider value={definition ? <ReportEdit id={id} title={title || definition.title} /> : null}>
          {definition && (editable || id.includes('/')) && cards.filters[id] ? <Suspense fallback={children}><TodayReport card={definition} /></Suspense> : children}
        </CardCorner.Provider>
      </CardLink.Provider>
      </div>
      {onWide && <ResizeCorner box={box} title={title || definition?.title || 'Report'} size={size || reportSize(null, wide)} onWide={onWide} />}
      <ErrorNotice error={cards.error} />
    </div>
  );
}
