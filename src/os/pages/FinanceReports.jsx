// Finance › Reports: one page for each report, with what it covers set in the row above it.
import { useState } from 'react';
import { Picker, Tabs, cx } from '../../components/ui.jsx';
import { MONTH_CHOICES, dateChoice } from '../../lib/reportFilters.js';
import { navigate } from '../../router.js';
import { useSession } from '../session.jsx';
import { FilterSlot, WholeReport } from '../components/ReportPart.jsx';

/** `pages` name the reports and `reports` draw them. The owner and dates stay as you go from one to another. */
export default function FinanceReports({ reports, pages, active, period, picker }) {
  const session = useSession();
  const menu = session.entity?.id || '';
  const [picked, setPicked] = useState({ menu, owner: menu });
  const owner = picked.menu === menu ? picked.owner : menu; // choosing an owner in the menu wins
  const [months, setMonths] = useState(12);
  const [slot, setSlot] = useState(null);
  const Report = reports[active];
  const id = `finance:${active}`;
  const dates = dateChoice(id);
  return (
    <div data-section={active} className="space-y-3 sm:space-y-4">
      <div className="space-y-3 xl:flex xl:items-center xl:gap-4 xl:space-y-0">
        <div className="min-w-0 xl:flex-1"><Tabs label="Reports" tabs={pages} active={active} onChange={(page) => navigate(page === pages[0].id ? '/finance/reports' : `/finance/${page}`)} /></div>
        <div role="group" aria-label="Filters" className={cx('no-print flex flex-wrap items-center gap-1.5', session.entities.length < 2 && !dates && 'hidden')}>
          {session.entities.length > 1 && (
            <Picker aria-label="Owner" value={owner} onChange={(e) => setPicked({ menu, owner: e.target.value })}>
              <option value="">Every owner</option>
              {session.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Picker>
          )}
          {dates === 'period' && picker}
          {dates === 'months' && (
            <Picker aria-label="How far ahead" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {MONTH_CHOICES.map((n) => <option key={n} value={n}>Next {n} months</option>)}
            </Picker>
          )}
          <span ref={setSlot} className="flex items-center gap-1.5 empty:hidden" />
        </div>
      </div>
      <FilterSlot.Provider value={slot}>
        <WholeReport id={id}><Report key={active} filter={owner ? { entity_id: owner } : {}} period={period} months={months} /></WholeReport>
      </FilterSlot.Provider>
    </div>
  );
}
