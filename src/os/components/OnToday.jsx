// Puts "Show on Today" on a report: it appears when you point at the report, or tap it on a touch screen (F-397, F-414).
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { CardCorner, Toggle, cx } from '../../components/ui.jsx';
import { ErrorNotice } from '../components.jsx';
import { REPORTS } from '../../lib/todayCards.js';
import { useTodayCards } from '../useTodayCards.js';
import ReportEdit from './ReportEdit.jsx';

const TodayReport = lazy(() => import('./TodayReport.jsx'));

/** The small box of controls on a card's top edge. Clear of the card's own buttons. It can't be pressed until it shows. */
export function EdgeControls({ shown, className, children }) {
  return (
    <div className={cx('panel-pop absolute -top-6 right-3 z-20 flex items-center gap-1 px-2 py-0.5 transition no-print focus-within:pointer-events-auto focus-within:opacity-100',
      shown ? 'opacity-100' : 'pointer-events-none opacity-0 [@media(hover:hover)]:hover:opacity-100 [@media(hover:hover)]:group-hover/card:pointer-events-auto [@media(hover:hover)]:group-hover/card:opacity-100', className)}>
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

/** `editable` adds the pencil (F-455). Once the report has filters of its own it is drawn with those, not the page's. */
export default function OnToday({ id, className, editable, children }) {
  const cards = useTodayCards();
  const box = useRef(null);
  const tapped = useTapped(box);
  const on = cards.reports.includes(id);
  return (
    <div ref={box} className={cx('group/card relative min-w-0 [&>section]:h-full', className)}>
      {editable ? (
        <CardCorner.Provider value={<ReportEdit id={id} title={REPORTS[id].title} />}>
          {cards.filters[id] ? <Suspense fallback={children}><TodayReport card={{ id, ...REPORTS[id] }} /></Suspense> : children}
        </CardCorner.Provider>
      ) : children}
      <EdgeControls shown={tapped}><Toggle label="Show on Today" checked={on} onChange={() => (on ? cards.dropReport(id) : cards.addReport(id))} /></EdgeControls>
      <ErrorNotice error={cards.error} />
    </div>
  );
}
