// Every write goes through here so the audit log is complete (people and the AI agent alike).
export async function audit(db, { actor, action, recordType, recordId, before = null, after = null }) {
  const result = await db.query(
    `INSERT INTO audit_log (actor, action, record_type, record_id, before, after)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [actor, action, recordType, String(recordId), before && JSON.stringify(before), after && JSON.stringify(after)],
  );
  return result.rows[0].id;
}
