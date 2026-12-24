// The pencil on a report: change its date range and owner here, or open one of your own in the report builder (F-455).
import { useState } from 'react';
import { Button, IconButton, Modal, Select } from '../../components/ui.jsx';
import { financePeriods } from '../../lib/financePeriods.js';
import { MONTH_CHOICES, cleanFilter, dateChoice } from '../../lib/reportFilters.js';
import { customReportId } from '../../lib/todayCards.js';
import { todayIso } from '../format.js';
import { entityFilter, useSession } from '../session.jsx';
import { useTodayCards } from '../useTodayCards.js';

const GROUPS = { years: 'Tax years', quarters: 'Tax quarters', months: 'Months' };

/** The filters saved for a report, ready to use: { filter, period, months, entityId }. period is null for the one picked in Finance. */
export function useReportFilter(id) {
  const session = useSession();
  const own = useTodayCards().filters[id] || {};
  const entity = own.entity && session.entityById[own.entity];
  const period = own.period ? Object.values(financePeriods(todayIso())).flat().find((p) => p.key === own.period) || null : null;
  return {
    filter: entity ? { entity_id: entity.id } : entityFilter(session),
    entityId: entity?.id || session.entity?.id || null,
    period,
    months: own.months || null,
  };
}

export default function ReportEdit({ id, title }) {
  const [open, setOpen] = useState(false);
  const session = useSession();
  const { filters } = useTodayCards();
  const custom = customReportId(id);
  if (custom) return <IconButton icon="edit" label={`Edit ${title}`} href={`#/reports/${encodeURIComponent(custom)}`} />;
  const owner = session.entityById[filters[id]?.entity];
  return (
    <>
      {owner && <span className="mr-1 max-w-[9rem] truncate text-2xs text-muted">{owner.name}</span>}
      <IconButton icon="edit" label={`Edit ${title}`} onClick={() => setOpen(true)} />
      {open && <EditDialog id={id} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

function EditDialog({ id, title, onClose }) {
  const session = useSession();
  const cards = useTodayCards();
  const [draft, setDraft] = useState(cards.filters[id] || {});
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const kind = dateChoice(id);
  const groups = financePeriods(todayIso());
  const save = () => { cards.setFilter(id, cleanFilter(id, draft)); onClose(); };
  return (
    <Modal open title={`Edit ${title}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" onClick={save}>Save</Button>
    </>}>
      <div className="space-y-3">
        {(kind === 'period' || kind === 'year') && (
          <Select label={kind === 'year' ? 'Tax year' : 'Date range'} value={draft.period || ''} onChange={set('period')} options={[
            { value: '', label: kind === 'year' ? 'This tax year' : 'The one picked in Finance' },
            ...Object.entries(groups).filter(([g]) => kind === 'period' || g === 'years')
              .flatMap(([g, list]) => list.map((p) => ({ value: p.key, label: p.label, group: GROUPS[g] }))),
          ]} />
        )}
        {kind === 'months' && (
          <Select label="Date range" value={String(draft.months || 12)} onChange={set('months')}
            options={MONTH_CHOICES.map((n) => ({ value: String(n), label: `${id === 'dashboard:cashflow' ? 'Next' : 'Last'} ${n} months` }))} />
        )}
        <Select label="Owner" value={draft.entity || ''} onChange={set('entity')} options={[
          { value: '', label: 'The one picked in the menu' }, ...session.entities.map((e) => ({ value: e.id, label: e.name })),
        ]} />
        <p className="text-xs text-muted">Used for this report on Today and on dashboards.</p>
      </div>
    </Modal>
  );
}
