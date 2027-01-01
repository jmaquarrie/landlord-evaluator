import { round2 } from './payments.js';
import { addMonthsYm } from '../ukDate.js';

// GBP. Reconstruct previous month ends only within the synced range.
export function balances(cash, movements, month, since) {
  if (cash == null || !since) return [];
  const changes = new Map(movements.map((m) => [m.month, Number(m.amount)]));
  const history = [];
  for (let i = 0; i < 6; i++) {
    const key = addMonthsYm(month, -i);
    if (key < since.slice(0, 7)) break;
    history.unshift({ month: key, actual: round2(cash) });
    cash -= changes.get(key) || 0;
  }
  return history;
}

export function outlook(entities, history, scenario) {
  if (!entities?.length || entities.some((e) => !e.cashKnown)) return null;
  const sum = (f) => round2(entities.reduce((a, e) => a + f(e), 0));
  const cash = sum((e) => e.startCash);
  const reserve = sum((e) => e.reserveTarget);
  const future = entities[0].base.rows.map(({ month }, i) => ({
    month: month.slice(0, 7),
    forecast: sum((e) => e[scenario ? 'stressed' : 'base'].rows[i].cash),
  }));
  const rows = history.map((r) => ({ ...r }));
  if (rows.length) rows[rows.length - 1].forecast = cash;
  else rows.push({ month: 'Now', actual: cash, forecast: cash });
  return {
    cash,
    reserve,
    rows: [...rows, ...future],
    low: Math.min(cash, ...future.map((r) => r.forecast)),
    shortfall: future.find((r) => r.forecast < reserve),
  };
}

// Holdbacks are additional GBP amounts entered for this scenario only.
export function investmentRoom(entities, tax, other) {
  if (!entities?.length || entities.some((e) => e.availableToday == null || e.cashMissing?.length)) return null;
  if ([tax, other].some((v) => v === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) return null;
  return round2(entities.reduce((a, e) => a + e.availableToday, 0) - Number(tax) - Number(other));
}
