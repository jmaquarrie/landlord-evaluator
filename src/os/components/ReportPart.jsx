// The cards inside a longer Finance report. Each has its own "Show on Today", and Today then shows that
// card alone (F-605). A card's id is the report's, a slash and its own, such as finance:pnl/people.
import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { Card, CornerBar } from '../../components/ui.jsx';
import { isBarePart, reportCard } from '../../lib/todayCards.js';
import OnToday from './OnToday.jsx';

const Whole = createContext(null); // the id of the report being shown in full
const Only = createContext(null); // on Today: the one card to show

/** A report in full, on its own page. */
export const WholeReport = ({ id, children }) => <Whole.Provider value={id}>{children}</Whole.Provider>;

/** One card of a report, on Today. If its owner or dates leave it with nothing, it says so and can still be taken off. */
export function OnePart({ id, children }) {
  return (
    <Only.Provider value={id.slice(id.indexOf('/') + 1)}>
      <div className="peer empty:hidden [&>*]:h-full">{children}</div>
      <Card title={reportCard(id).title} className="hidden peer-empty:block"><p className="text-sm text-muted">Nothing to show for the owner and dates picked.</p></Card>
    </Only.Provider>
  );
}

export const useOnlyPart = () => useContext(Only);

/** The end of the row of filters over a Finance report. A report's own choices, such as monthly or quarterly, go there. */
export const FilterSlot = createContext(null);

/** A report made of parts: its `menu` (a ReportMenu), its own `filters`, then its cards. On Today only the card shows. */
export function ReportFrame({ menu, filters, children }) {
  const slot = useContext(FilterSlot);
  if (useContext(Only)) return children;
  return <CornerBar bar={slot ? null : filters}>{menu}{slot && filters && createPortal(filters, slot)}{children}</CornerBar>;
}

/** What belongs to the report as a whole, such as a note or a layout around its cards, so Today leaves it out. */
export function PartLayout({ className, children }) {
  return useContext(Only) ? children : <div className={className}>{children}</div>;
}
export const WholeOnly = ({ children }) => (useContext(Only) ? null : children);

export default function ReportPart({ id, children }) {
  const only = useContext(Only);
  const whole = useContext(Whole);
  if (only) return only === id ? children : null;
  if (!whole) return children;
  const full = `${whole}/${id}`;
  if (isBarePart(full)) return children; // figures have no top bar: their Show on Today is beside Actions (ReportMenu)
  return <OnToday id={full}>{children}</OnToday>;
}
