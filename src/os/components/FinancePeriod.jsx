import { Button, Modal, Picker, Select } from '../../components/ui.jsx';
import { useState } from 'react';
import { DEFAULT_DATES, defaultPeriod, financePeriods, periodOfKind } from '../../lib/financePeriods.js';
import { todayIso } from '../format.js';
import { useSession } from '../session.jsx';
import { ErrorNotice } from '../components.jsx';

const KINDS = {years:'Year',quarters:'Quarter',months:'Month'};

/** The dates a finance page is about: first the length (year, quarter or month), then which one (F-498). */
export function useFinancePeriod() {
  const today = todayIso();
  const groups = financePeriods(today);
  const saved = defaultPeriod(useSession().preferences?.reportDates, today);
  const [key, setKey] = useState(()=>sessionStorage.getItem('nectar:financePeriod'));
  const period = Object.values(groups).flat().find(p=>p.key===key) || saved || groups.years[1];
  const kind = Object.keys(groups).find(k=>groups[k].includes(period));
  const choose = next=>{
    setKey(next);
    sessionStorage.setItem('nectar:financePeriod',next);
  };
  const picker = <span className="inline-flex max-w-full items-center gap-1.5">
    <Picker aria-label="Period" value={kind} onChange={e=>choose(periodOfKind(groups,e.target.value,period,today).key)}>
      {Object.entries(KINDS).map(([k,label])=><option key={k} value={k}>{label}</option>)}
    </Picker>
    <Picker aria-label={KINDS[kind]} value={period.key} onChange={e=>choose(e.target.value)} className="min-w-0">
      {groups[kind].map(p=><option key={p.key} value={p.key}>{p.label}</option>)}
    </Picker>
  </span>;
  return {period,picker,useDefault:()=>{sessionStorage.removeItem('nectar:financePeriod');setKey(null);}};
}

/** Which dates every report opens with, saved to your account (F-553). `onSaved` lets the page go to them. */
export function DefaultDates({ onSaved, className }) {
  const session = useSession();
  const [error, setError] = useState(null);
  const save = async value => {
    setError(null);
    try {
      await session.updatePreferences({ reportDates: value || null });
      sessionStorage.removeItem('nectar:financePeriod');
      onSaved?.(value);
    } catch (e) { setError(e); }
  };
  return <div className={className}>
    <Select label="Default dates for all reports" info="Finance pages and dashboards open with these dates. You can still pick others while you look. Quarters and years follow the UK tax year."
      value={session.preferences?.reportDates || ''} onChange={save}
      options={[{ value: '', label: 'Not set' }, ...DEFAULT_DATES]}/>
    <ErrorNotice error={error}/>
  </div>;
}

export function DefaultDatesModal({ onClose, onSaved }) {
  return <Modal open title="Default dates" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
    <DefaultDates onSaved={onSaved}/>
  </Modal>;
}
