import { audit } from './audit.js';

// Feedback numbers are local to an installation. Only the originating workspace opts in.
export async function recordReleases(db, entries) {
  for (const pr of entries.filter((r) => r.feedback?.length).reverse()) {
    await db.transaction(async (tx) => {
      const claimed = await tx.query('INSERT INTO feedback_releases(pr) VALUES($1) ON CONFLICT DO NOTHING RETURNING pr', [pr.number]);
      if (!claimed.rows.length) return;
      const rows = await tx.query(
        `UPDATE feedback SET status='uat',updated_at=now()
    WHERE number=ANY($1::integer[]) AND created_at<=$2 AND status='open' AND uat_result IS NULL RETURNING id`,
        [pr.feedback, pr.mergedAt],
      );
      for (const row of rows.rows)
        await audit(tx, {
          actor: 'GitHub',
          action: 'update',
          recordType: 'feedback',
          recordId: row.id,
          after: { status: 'uat', pr: pr.number },
        });
    });
  }
}
