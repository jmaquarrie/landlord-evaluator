// Suggests whether a cost is capital (improves the property: base cost for capital gains, not an
// expense) or revenue (repairs and running costs: deducted from rental profit). Only a suggestion:
// HMRC's line is "improvement vs repair" and initial works on a property that could not be let
// when bought are usually capital. Rules are in Settings › Finance (setting `capital_revenue`).

const has = (text, words) => {
  const t = String(text || '').toLowerCase();
  return (words || []).find((w) => t.includes(String(w).toLowerCase())) || null;
};

/**
 * @param {{category?: string, description?: string, amount?: number, projectBeforeLet?: boolean}} line
 * @returns {{value: 'capital'|'revenue'|null, reason: string, sure: boolean}}
 */
export function suggestCapitalRevenue(line, cfg = {}) {
  if (Number(line.amount) > 0) return { value: 'revenue', reason: 'Money in', sure: true };
  if ((cfg.capitalCategories || []).includes(line.category)) return { value: 'capital', reason: `${line.category} is a buying cost`, sure: true };
  if ((cfg.revenueCategories || []).includes(line.category)) return { value: 'revenue', reason: `${line.category} is a running cost`, sure: true };
  const cap = has(line.description, cfg.capitalWords);
  if (cap) return { value: 'capital', reason: `"${cap}" sounds like an improvement`, sure: false };
  if (line.projectBeforeLet && cfg.projectBeforeLetIsCapital) return { value: 'capital', reason: 'Works on a project before the first let', sure: false };
  const rev = has(line.description, cfg.revenueWords);
  if (rev) return { value: 'revenue', reason: `"${rev}" sounds like a repair or running cost`, sure: false };
  return { value: null, reason: 'Not sure: check the invoice', sure: false };
}
