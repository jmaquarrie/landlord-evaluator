// What each return measure means, in one place, so Portfolio, Deals and Finance can't disagree.
// Money is a year's, before tax unless the caller took tax off. A rate is a fraction: 0.07 is 7%.
// Every one gives null when it has no meaning, never Infinity.
const over = (a, b) => (Number.isFinite(a) && b > 0 ? a / b : null);

/** What a home earns before borrowing: (rent − running costs) ÷ value. */
export const netYield = ({ rent, costs, value }) => over(rent - costs, value);
/** What your own cash earns: cash after the mortgage ÷ your cash still in. null once all of it is back out. */
export const cashOnCash = ({ cash, cashIn }) => over(cash, cashIn);
/** What the money tied up now earns: income after interest ÷ (value − debt). */
export const returnOnEquity = ({ income, equity }) => over(income, equity);
/** Income and growth together ÷ equity. Growth is an assumption, so always show the two apart as well. */
export const totalReturn = ({ income, growth, equity }) => over(income + growth, equity);

/** Net present value: dated cash flows [{ t: years from now, amount }] at the return you need. */
export const npv = (flows, rate) => flows.reduce((sum, f) => sum + f.amount / (1 + rate) ** f.t, 0);

/** The words and colour for a yearly return against the one you need. All in percent. */
export function verdict(returnPercent, { requiredReturnPercent = 7, strongAbovePercent = 3 } = {}) {
  if (!Number.isFinite(returnPercent)) return { key: 'unknown', label: 'Not known yet', tone: 'neutral' };
  if (returnPercent < 0) return { key: 'losing', label: 'Losing money', tone: 'danger' };
  if (returnPercent >= requiredReturnPercent + strongAbovePercent) return { key: 'strong', label: 'Strong', tone: 'success' };
  if (returnPercent >= requiredReturnPercent) return { key: 'on-track', label: 'On track', tone: 'success' };
  if (returnPercent >= requiredReturnPercent - strongAbovePercent) return { key: 'below', label: 'Below par', tone: 'warning' };
  return { key: 'weak', label: 'Well below par', tone: 'danger' };
}
