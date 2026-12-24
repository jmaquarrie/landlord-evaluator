/** Square feet in a square metre. Floor areas are kept in m², as energy certificates give them. */
export const SQ_FT = 10.7639;

/** What the purchase price (or the asking price, before one is set) comes to per square foot. Null without a floor area. */
export function pricePerSqFt(deal) {
  const price = Number(deal.purchasePrice) || Number(deal.askingPrice) || 0;
  const area = Number(deal.floorArea) || 0;
  return price > 0 && area > 0 ? price / (area * SQ_FT) : null;
}
