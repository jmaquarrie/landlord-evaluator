// Puts "Show on Today" on a report: it appears when you point at the report, or always on a touch screen (F-397).
import { Toggle, cx } from '../../components/ui.jsx';
import { ErrorNotice } from '../components.jsx';
import { useTodayCards } from '../useTodayCards.js';

/** The small box of controls on a card's top edge. Clear of the card's own buttons. */
export function EdgeControls({ onHeader, className, children }) {
  return (
    <div className={cx('panel-pop absolute -top-6 right-3 z-20 flex items-center gap-1 px-2 py-0.5 opacity-0 transition no-print hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
      onHeader ? 'group-has-[header:hover]/card:opacity-100' : 'group-hover/card:opacity-100', className)}>
      {children}
    </div>
  );
}

export default function OnToday({ id, className, children }) {
  const cards = useTodayCards();
  const on = cards.reports.includes(id);
  return (
    <div className={cx('group/card relative min-w-0 [&>section]:h-full', className)}>
      {children}
      <EdgeControls><Toggle label="Show on Today" checked={on} onChange={() => (on ? cards.dropReport(id) : cards.addReport(id))} /></EdgeControls>
      <ErrorNotice error={cards.error} />
    </div>
  );
}
