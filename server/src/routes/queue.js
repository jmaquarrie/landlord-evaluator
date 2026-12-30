// Pending action queue across scheduled emails, queued AI calls, and next steps of running recipes/one-shots (F-721).
import { audit } from '../domain/audit.js';
import { requireOwner } from '../domain/access.js';
import { accessOf, actorOf } from './records.js';

export function registerQueueRoutes(app, { db }) {
  app.get('/api/queue', async (req) => {
    requireOwner(accessOf(req));
    const items = [];

    // 1. Scheduled emails
    try {
      const { rows } = await db.query(
        `SELECT id, account_id, to_addr, subject, send_at, status, created_at
           FROM scheduled_emails
          WHERE status = 'queued'
          ORDER BY send_at ASC
          LIMIT 100`,
      );
      for (const r of rows) {
        items.push({
          id: r.id,
          kind: 'email',
          title: r.subject || '(no subject)',
          subtitle: `To ${r.to_addr}`,
          scheduledAt: r.send_at,
          status: r.status,
          href: '#/email',
          cancellable: true,
        });
      }
    } catch { /* table may not exist in minimal test DB */ }

    // 2. Queued / scheduled AI calls
    try {
      const { rows } = await db.query(
        `SELECT id, callee_name, callee_phone, status, scheduled_at, retry_count, max_retries, retry_gap_hours, created_at
           FROM call_records
          WHERE status IN ('queued', 'scheduled', 'retry_queued')
          ORDER BY COALESCE(scheduled_at, created_at) ASC
          LIMIT 100`,
      );
      for (const r of rows) {
        const retryNote = r.retry_count > 0 ? ` · retry ${r.retry_count}/${r.max_retries}` : '';
        items.push({
          id: r.id,
          kind: 'call',
          title: r.callee_name || r.callee_phone || 'AI call',
          subtitle: `${r.callee_phone || 'Phone call'}${retryNote}`,
          scheduledAt: r.scheduled_at || r.created_at,
          status: r.status,
          href: '#/calls',
          cancellable: true,
        });
      }
    } catch { /* optional */ }

    // 3. Running recipes & one-shots (next pending step)
    try {
      const { rows } = await db.query(
        `SELECT rr.id, rr.recipe_id, rr.status, rr.current_step, rr.next_run_at, rr.updated_at,
                r.name AS recipe_name, r.kind AS recipe_kind
           FROM recipe_runs rr
           LEFT JOIN recipes r ON r.id = rr.recipe_id
          WHERE rr.status IN ('running', 'waiting')
          ORDER BY COALESCE(rr.next_run_at, rr.updated_at) ASC
          LIMIT 100`,
      );
      for (const r of rows) {
        const isOneShot = r.recipe_kind === 'one_shot';
        items.push({
          id: r.id,
          kind: 'recipe',
          title: r.recipe_name || (isOneShot ? 'One-shot' : 'Recipe'),
          subtitle: r.current_step ? `Next step: ${r.current_step}` : (isOneShot ? 'One-shot in progress' : 'Recipe running'),
          scheduledAt: r.next_run_at || r.updated_at,
          status: r.status,
          href: isOneShot ? `#/recipes/one-shots` : `#/recipes/run/${r.id}`,
          cancellable: false,
        });
      }
    } catch { /* optional */ }

    items.sort((a, b) => String(a.scheduledAt || '').localeCompare(String(b.scheduledAt || '')));
    const counts = {
      email: items.filter((i) => i.kind === 'email').length,
      call: items.filter((i) => i.kind === 'call').length,
      recipe: items.filter((i) => i.kind === 'recipe').length,
    };
    return { total: items.length, counts, items };
  });

  app.delete('/api/queue/:kind/:id', async (req, reply) => {
    requireOwner(accessOf(req));
    const { kind, id } = req.params;
    const actor = actorOf(req);
    if (kind === 'email') {
      const { rowCount } = await db.query(
        `UPDATE scheduled_emails SET status = 'cancelled' WHERE id = $1 AND status = 'queued'`,
        [id],
      );
      if (!rowCount) return reply.code(404).send({ error: 'Queued email not found.' });
      await audit(db, { actor, action: 'cancel', recordType: 'scheduled_email', recordId: id });
      return { ok: true };
    }
    if (kind === 'call') {
      const { rowCount } = await db.query(
        `UPDATE call_records SET status = 'cancelled' WHERE id = $1 AND status IN ('queued', 'scheduled', 'retry_queued')`,
        [id],
      );
      if (!rowCount) return reply.code(404).send({ error: 'Queued call not found.' });
      await audit(db, { actor, action: 'cancel', recordType: 'call_record', recordId: id });
      return { ok: true };
    }
    return reply.code(400).send({ error: 'Unsupported queue item kind.' });
  });
}
