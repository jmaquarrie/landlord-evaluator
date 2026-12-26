const dayOnly = (value) => (value ? String(value).slice(0, 10) : null);

/**
 * Let or empty on a day, from the tenancies recorded (F-382, F-540).
 * @returns {{ current: object|null, next: object|null, emptySince: string|null }}
 */
export function tenancyState(tenancies, today) {
  const list = Array.isArray(tenancies) ? tenancies : [];
  const todayDay = dayOnly(today) || '';
  const activeStatus = (t) => {
    const s = String(t.status || '').toLowerCase();
    return s === 'current' || s === 'periodic' || s === 'active' || s === '';
  };
  const current = list.find((t) => {
    if (!activeStatus(t)) return false;
    const start = dayOnly(t.start_on);
    const end = dayOnly(t.ended_on);
    return (!start || start <= todayDay) && (!end || end > todayDay);
  }) || null;
  const next = list
    .filter((t) => t !== current && String(t.status || '').toLowerCase() !== 'ended' && (dayOnly(t.start_on) || '') > todayDay)
    .sort((a, b) => dayOnly(a.start_on).localeCompare(dayOnly(b.start_on)))[0] || null;
  const last = list.map((t) => dayOnly(t.ended_on)).filter((d) => d && d <= todayDay).sort().at(-1) || null;
  return { current, next, emptySince: current ? null : last };
}
