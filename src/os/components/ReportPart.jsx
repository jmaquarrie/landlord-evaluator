// The cards inside a longer Finance report. Each has its own "Show on Today", and Today then shows that
// card alone (F-605). A card's id is the report's, a slash and its own, such as finance:pnl/people.
import { createContext, useContext } from 'react';
import { Card, CornerBar, CornerControls } from '../../components/ui.jsx';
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

/** `CornerBar` for a report made of parts. On Today there is no top row: the card has its own. */
export function ReportFrame({ children, ...bar }) {
  return useContext(Only) ? children : <CornerBar {...bar}>{children}</CornerBar>;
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
  return (
    <OnToday id={full}>
      {/* Figures have no top bar of their own, so the link sits just above them. */}
      {isBarePart(full) && <div className="absolute -top-5 right-1 z-10 empty:hidden"><CornerControls /></div>}
      {children}
    </OnToday>
  );
}
