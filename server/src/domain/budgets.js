import { round2 } from '../../../src/lib/finance/payments.js';
// Project budget vs actual. Actual = money out on ledger lines tagged to the project.

/**
 * @param {object[]} budget  project_budget_lines
 * @param {object[]} ledger  ledger_lines with this project_id (negative = spend)
 * @param {{warnOverPercent?: number, contingencyPercent?: number}} cfg
 */
export function budgetVsActual(budget, ledger, cfg = {}, { closed = false } = {}) {
  const rows = new Map();
  const row = (category) => {
    if (!rows.has(category)) rows.set(category, { category, budget: 0, actual: 0, lines: 0 });
    return rows.get(category);
  };
  for (const b of budget) row(b.category).budget += Number(b.amount);
  for (const l of ledger) {
    const r = row(l.category);
    r.actual += -Number(l.amount); // spend is negative in the ledger; refunds reduce it
    r.lines += 1;
  }
  const warn = Number(cfg.warnOverPercent ?? 0) / 100;
  const out = [...rows.values()].map((r) => {
    const budgetV = round2(r.budget);
    const actual = round2(r.actual);
    const remaining = closed ? 0 : round2(budgetV - actual);
    const over = !closed && actual > budgetV * (1 + warn) + 0.005;
    return { ...r, budget: closed ? actual : budgetV, actual, remaining, over, unbudgeted: !closed && budgetV === 0 && actual > 0, usedPercent: closed ? 100 : (budgetV ? Math.round((actual * 100) / budgetV) : null) };
  }).sort((a, b) => b.budget - a.budget || b.actual - a.actual);
  const totalActual = round2(out.reduce((s, r) => s + r.actual, 0));
  const totalBudget = closed ? totalActual : round2(out.reduce((s, r) => s + r.budget, 0));
  const contingency = closed ? 0 : round2(totalBudget * (Number(cfg.contingencyPercent ?? 0) / 100));
  return {
    closed,
    rows: out,
    totals: {
      budget: totalBudget,
      actual: totalActual,
      remaining: closed ? 0 : round2(totalBudget - totalActual),
      contingency,
      overBudget: !closed && totalActual > totalBudget + 0.005,
      overWithContingency: !closed && totalActual > totalBudget + contingency + 0.005,
      capital: round2(-ledger.filter((l) => l.capital_or_revenue === 'capital').reduce((s, l) => s + Number(l.amount), 0)),
    },
  };
}
