// Ledger and forecast calculations round at their existing boundaries.
// Invoice line/tax rounding has separate accounting rules.
export const round2 = (n) => Math.round(n * 100) / 100;

/** Unrounded monthly repayment. The rate is a monthly fraction, term in months. */
export function repayment(principal, monthlyRate, months) {
  if (monthlyRate === 0) return principal / months;
  return principal * monthlyRate / (1 - (1 + monthlyRate) ** -months);
}
