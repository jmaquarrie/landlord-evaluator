/**
 * Returns a safe http(s) URL string for external <a href>, or null if invalid or unsafe.
 * When allowBareHost is true, bare domains like "example.co.uk" are prefixed with "https://".
 */
export function safeUrl(value, { allowBareHost = false } = {}) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  const candidate = allowBareHost && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !trimmed.startsWith('//')
    ? `https://${trimmed}`
    : trimmed;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}
