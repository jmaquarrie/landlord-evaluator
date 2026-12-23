/**
 * Let or empty on a day, from the tenancies recorded (F-382).
 * @returns {{ current: object|null, next: object|null, emptySince: string|null }}
 */
export function tenancyState(tenancies, today) {
  const current = tenancies.find((t) => t.status === 'current' && (!t.start_on || t.start_on <= today) && (!t.ended_on || t.ended_on > today)) || null;
  const next = tenancies.filter((t) => t !== current && t.status !== 'ended' && t.start_on > today).sort((a, b) => a.start_on.localeCompare(b.start_on))[0] || null;
  const last = tenancies.map((t) => t.ended_on).filter((d) => d && d <= today).sort().at(-1) || null;
  return { current, next, emptySince: current ? null : last };
}
