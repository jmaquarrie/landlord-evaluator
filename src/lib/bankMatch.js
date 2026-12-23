// Which bank payment paid an invoice (F-376). A fixed rule, never AI: money out of the same company's
// account, for the same amount to the penny, from a week before the invoice date to 90 days after.
const DAY = 86400000;
const pence = (n) => Math.round(Number(n) * 100);

export function matchPayments(payments, { amount, date, entityId }) {
  const want = pence(amount);
  const on = Date.parse(date);
  if (!want || !entityId || !Number.isFinite(on)) return [];
  const gap = (p) => (Date.parse(p.date) - on) / DAY;
  return payments.filter((p) => p.entity_id === entityId && pence(p.amount) === -want && gap(p) >= -7 && gap(p) <= 90)
    .sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)));
}
