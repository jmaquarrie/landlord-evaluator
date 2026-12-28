// Remembers the ordered list of record IDs a user opened from so RecordPage can step Previous / Next.

const keyFor = (type) => `nectaros:seq:${type}`;

export function rememberSequence(type, ids) {
  if (!type || !Array.isArray(ids)) return;
  const clean = ids.filter(Boolean).map(String);
  if (!clean.length) return;
  try {
    sessionStorage.setItem(keyFor(type), JSON.stringify(clean.slice(0, 500)));
  } catch { /* Private browsing may restrict sessionStorage. */ }
}

export function sequenceNeighbors(type, currentId) {
  if (!type || !currentId) return { prevId: null, nextId: null, index: -1, total: 0 };
  try {
    const raw = JSON.parse(sessionStorage.getItem(keyFor(type)) || '[]');
    if (!Array.isArray(raw) || !raw.length) return { prevId: null, nextId: null, index: -1, total: 0 };
    const id = String(currentId);
    const index = raw.indexOf(id);
    if (index === -1) return { prevId: null, nextId: null, index: -1, total: raw.length };
    return {
      prevId: index > 0 ? raw[index - 1] : null,
      nextId: index < raw.length - 1 ? raw[index + 1] : null,
      index,
      total: raw.length,
    };
  } catch {
    return { prevId: null, nextId: null, index: -1, total: 0 };
  }
}
