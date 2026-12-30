const ordered = values => values.filter(Number.isFinite).sort((a, b) => a - b);

function middle(sorted) {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const median = values => middle(ordered(values));

/** Whole-pound rents for area comparisons and listing alerts. */
export function rentSummary(values) {
  const sorted = ordered(values);
  const value = middle(sorted);
  return {
    count: sorted.length,
    median: value === null ? null : Math.round(value),
    low: sorted[0] ?? null,
    high: sorted.at(-1) ?? null,
  };
}

export const medianRent = values => rentSummary(values).median;
