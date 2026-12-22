import { Picker } from '../../components/ui.jsx';
import { useState } from 'react';
import { financePeriods } from '../../lib/financePeriods.js';
import { todayIso } from '../format.js';

export function useFinancePeriod() {
  const today = todayIso();
  const groups = financePeriods(today);
  const [key, setKey] = useState(()=>sessionStorage.getItem('nectar:financePeriod') || groups.years[1].key);
  const period = Object.values(groups).flat().find(p=>p.key===key) || groups.years[1];
  const picker = <Picker aria-label="Accounting period" value={period.key} onChange={e=>{
        setKey(e.target.value);
        sessionStorage.setItem('nectar:financePeriod',e.target.value);
      }}
      className="max-w-full">
    {Object.entries(groups).map(([kind,list])=><optgroup key={kind} label={{years:'Tax years',quarters:'Tax quarters',months:'Months'}[kind]}>
      {list.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}
    </optgroup>)}
  </Picker>;
  return {period,picker};
}
