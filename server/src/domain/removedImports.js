// Emails, calls and events come from other systems, which would hand a removed one straight back at
// the next import. The outside id of anything removed here for good is kept so it is left out.
export async function rememberRemoved(db, kind, ref) {
  if (ref) await db.query('INSERT INTO removed_imports (kind, ref) VALUES ($1, $2) ON CONFLICT DO NOTHING', [kind, String(ref)]);
}

/** Which of these outside ids were removed here. */
export async function removedAmong(db, kind, refs) {
  const list = [...new Set(refs.filter(Boolean).map(String))];
  if (!list.length) return new Set();
  return new Set((await db.query('SELECT ref FROM removed_imports WHERE kind = $1 AND ref = ANY($2)', [kind, list])).rows.map((r) => r.ref));
}
