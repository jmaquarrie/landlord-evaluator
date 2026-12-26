// Years and quarters use UK tax dates. Months are calendar months, as in the bank chart.
export function financePeriods(today) {
  const y = Number(today.slice(0,4)) - (today.slice(5) < '04-06' ? 1 : 0);
  const date = (year,month,day) => new Date(Date.UTC(year,month,day)).toISOString().slice(0,10);
  const months = Array.from({length:60}, (_,i)=>{
    const m = Number(today.slice(5,7))-1-i;
    const year = Number(today.slice(0,4));
    const from = date(year,m,1);
    return {key:from.slice(0,7), label:new Date(from).toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}),from,to:date(year,m+1,0)};
  });
  const years = Array.from({length:6}, (_,i)=>{
    const year = y+1-i;
    return {key:String(year), label:year+'/'+String(year+1).slice(2),from:date(year,3,6),to:date(year+1,3,5)};
  });
  const quarters = years.flatMap(({key,label})=>[4,3,2,1].map(q=>({
    key:key+'Q'+q,label:label+' Q'+q,from:date(+key,q*3,6),to:date(+key,q*3+3,5)
  })));
  return {years,quarters,months};
}

/** Moving between years, quarters and months keeps the dates in view: the newest one inside them that has begun. */
export function periodOfKind(groups, kind, current, today) {
  const begun = groups[kind].filter(p=>p.from<=today);
  return begun.find(p=>p.from<=current.to && p.to>=current.from) || begun[0] || groups[kind][0];
}

/** The choices for "Default dates" (F-553). They roll on by themselves, so "This month" is always this month. */
export const DEFAULT_DATES = [
  { value: 'years:0', label: 'This tax year' },
  { value: 'years:1', label: 'Last tax year' },
  { value: 'quarters:0', label: 'This quarter' },
  { value: 'quarters:1', label: 'Last quarter' },
  { value: 'months:0', label: 'This month' },
  { value: 'months:1', label: 'Last month' },
];

/** The dates a saved default means today, or null when none is saved. */
export function defaultPeriod(choice, today) {
  if (!DEFAULT_DATES.some((d) => d.value === choice)) return null;
  const [kind, back] = choice.split(':');
  return financePeriods(today)[kind].filter((p) => p.from <= today)[Number(back)] || null;
}
