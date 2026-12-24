import { Picker } from '../../components/ui.jsx';
import { useState } from 'react';
import { financePeriods, periodOfKind } from '../../lib/financePeriods.js';
import { todayIso } from '../format.js';

const KINDS = {years:'Year',quarters:'Quarter',months:'Month'};

/** The dates a finance page is about: first the length (year, quarter or month), then which one (F-498). */
export function useFinancePeriod() {
  const today = todayIso();
  const groups = financePeriods(today);
  const [key, setKey] = useState(()=>sessionStorage.getItem('nectar:financePeriod') || groups.years[1].key);
  const period = Object.values(groups).flat().find(p=>p.key===key) || groups.years[1];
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
  return {period,picker};
}
