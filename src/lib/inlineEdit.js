// Pure helpers for inline table editing and side-panel record stepping.

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalise an edited value for API patching.
 * Treats blank text/email/tel/date/select as null (or '' when emptyAsString is true).
 * Throws a user-facing Error if a non-empty date is not YYYY-MM-DD.
 */
export function normalizeInlineValue(value, type = 'text', { emptyAsString = false } = {}) {
  const empty = emptyAsString ? '' : null;
  if (value === null || value === undefined) return empty;
  if (type === 'select') {
    const s = String(value);
    return s === '' ? empty : s;
  }
  const s = String(value).trim();
  if (!s) return empty;
  if (type === 'date' && !ISO_DATE_RE.test(s)) {
    throw new Error('Use YYYY-MM-DD');
  }
  return s;
}

/** True when draft differs from current after normalisation (null/undefined/'' match). */
export function isInlineDirty(currentValue, draftValue, type = 'text') {
  const a = normalizeInlineValue(currentValue, type);
  const b = normalizeInlineValue(draftValue, type);
  return a !== b;
}

/** Builds `{ [field]: normalized }` if changed, or `null` if unchanged. */
export function buildInlinePatch(field, currentValue, draftValue, type = 'text', opts = {}) {
  const next = normalizeInlineValue(draftValue, type, opts);
  const cur = normalizeInlineValue(currentValue, type, opts);
  if (next === cur) return null;
  return { [field]: next };
}

/** Returns the adjacent id (`delta` = -1 or +1) in `ids`, or `null` if out of bounds. */
export function stepRecordId(ids, currentId, delta = 1) {
  if (!Array.isArray(ids) || !ids.length || !currentId) return null;
  const idx = ids.indexOf(currentId);
  if (idx === -1) return null;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= ids.length) return null;
  return ids[nextIdx];
}
