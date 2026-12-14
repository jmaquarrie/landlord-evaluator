// Project budget vs actual. Actual = money out on ledger lines tagged to the project.
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {object[]} budget  project_budget_lines
 * @param {object[]} ledger  ledger_lines with this project_id (negative = spend)
 * @param {{warnOverPercent?: number, contingencyPercent?: number}} cfg
 */
export function budgetVsActual(budget, ledger, cfg = {}) {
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
    const remaining = round2(budgetV - actual);
    const over = actual > budgetV * (1 + warn) + 0.005;
    return { ...r, budget: budgetV, actual, remaining, over, unbudgeted: budgetV === 0 && actual > 0, usedPercent: budgetV ? Math.round((actual * 100) / budgetV) : null };
  }).sort((a, b) => b.budget - a.budget || b.actual - a.actual);
  const totalBudget = round2(out.reduce((s, r) => s + r.budget, 0));
  const totalActual = round2(out.reduce((s, r) => s + r.actual, 0));
  const contingency = round2(totalBudget * (Number(cfg.contingencyPercent ?? 0) / 100));
  return {
    rows: out,
    totals: {
      budget: totalBudget,
      actual: totalActual,
      remaining: round2(totalBudget - totalActual),
      contingency,
      overBudget: totalActual > totalBudget + 0.005,
      overWithContingency: totalActual > totalBudget + contingency + 0.005,
      capital: round2(-ledger.filter((l) => l.capital_or_revenue === 'capital').reduce((s, l) => s + Number(l.amount), 0)),
    },
  };
}
