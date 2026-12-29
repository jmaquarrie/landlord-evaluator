// Shared deal candidate scoring helpers used by both Deal Inbox and Notifications.

const gbp = (n) => `£${Math.round(Number(n) || 0).toLocaleString('en-GB')}`;

/** Score a deal candidate 0–100 from its AI buyBoxScore, or from the owner's Buy Box rules. */
export function buyBoxScoreOf(item, buyBox) {
  const aiScore = item?.score ?? item?.listing?.buyBoxScore ?? item?.listing?.score;
  if (aiScore != null && aiScore !== '' && Number.isFinite(Number(aiScore))) {
    return {
      score: Math.max(0, Math.min(100, Math.round(Number(aiScore)))),
      source: 'AI',
      reason: item?.listing?.buyBoxReason || null,
    };
  }
  const l = item?.listing || {};
  const parts = [];
  let earned = 0;
  let possible = 0;
  const price = Number(l.askingPrice) || 0;
  if (price > 0 && buyBox?.maxPrice > 0) {
    possible += 45;
    if (price <= buyBox.maxPrice) {
      earned += 45;
      parts.push('Within max price');
    } else {
      const over = (price - buyBox.maxPrice) / buyBox.maxPrice;
      earned += Math.max(0, Math.round(45 * (1 - over * 2)));
      parts.push(`${gbp(price - buyBox.maxPrice)} over max price`);
    }
  }
  if (buyBox?.areas?.length && l.postcode) {
    possible += 30;
    const pc = String(l.postcode).toUpperCase().replace(/\s+/g, '');
    const match = buyBox.areas.some((a) => pc.startsWith(String(a).toUpperCase().replace(/\s+/g, '')));
    if (match) { earned += 30; parts.push('In target area'); }
    else parts.push('Outside target areas');
  }
  if (l.epc) {
    possible += 15;
    if (['A', 'B', 'C'].includes(l.epc)) { earned += 15; parts.push(`EPC ${l.epc}`); }
    else if (['D', 'E'].includes(l.epc)) { earned += 9; parts.push(`EPC ${l.epc}`); }
    else { earned += 3; parts.push(`EPC ${l.epc}`); }
  }
  if (l.beds != null) {
    possible += 10;
    earned += l.beds >= 2 ? 10 : 6;
  }
  if (possible === 0) return null;
  return {
    score: Math.max(0, Math.min(100, Math.round((earned / possible) * 100))),
    source: 'Buy box',
    reason: parts.join(' · ') || null,
  };
}

/**
 * Normalise the minimum deal score threshold for highlighting individual opportunities.
 * Returns null when turned off/blank, an integer 1–100 when valid, or undefined when invalid.
 */
export function normalizeHighlightDealScore(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'boolean') return undefined;
  const trimmed = typeof raw === 'string' ? raw.trim() : raw;
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 100) return undefined;
  return num;
}
