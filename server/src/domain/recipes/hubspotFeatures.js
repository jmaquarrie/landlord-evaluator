// HubSpot-style workflow parity features:
// - Goals & automatic unenrolment on goal met
// - Suppression lists (reusing data_rules smart lists)
// - Re-enrolment caps & cooldown periods
// - Outbound signed HTTPS webhooks (SSRF-guarded)
// - Version history, structured diff & rollback
// - Per-step performance metrics & drop-off bottlenecks
// - Folders, bulk move, manual un-enrol & transfer between recipes
import { createHmac } from 'node:crypto';
import { activityType } from '../../../../src/lib/activityTypes.js';
import { evaluateEnrolment } from '../../../../src/lib/recipeEnrolment.js';
import { diffRecipeSnapshots } from '../../../../src/lib/workflowHelpers.js';
import { badRequest, notFound } from '../errors.js';
import { website } from '../researchRules.js';
import { loadDealStages } from '../settings.js';
import { writeRecipeAudit } from './safety.js';

const FINISHED = ['completed', 'failed', 'cancelled', 'expired'];

/** Check whether a record matches any configured suppression list (data_rules kind='list'). */
export async function isRecordSuppressed(db, recipe, recordType, recordId) {
  const ids = Array.isArray(recipe?.limits?.suppressionListIds)
    ? recipe.limits.suppressionListIds.filter((x) => typeof x === 'string' && x)
    : [];
  if (!ids.length || !recordType || !recordId) return false;
  const type = activityType(recordType) || recordType;
  const { rows: rules } = await db.query(
    `SELECT id, name, spec, record_type FROM data_rules WHERE id = ANY($1) AND kind = 'list'`,
    [ids],
  );
  if (!rules.length) return false;
  const { rows: members } = await db.query(
    `SELECT rule_id FROM data_list_members WHERE rule_id = ANY($1) AND record_type = $2 AND record_id = $3 LIMIT 1`,
    [ids, type, String(recordId)],
  ).catch(() => ({ rows: [] }));
  if (members.length) return true;
  // Also evaluate live conditions if members haven't been refreshed yet.
  const matchedRules = rules.filter((r) => !r.record_type || activityType(r.record_type) === type);
  if (!matchedRules.length) return false;
  const { getRecord, resource } = await import('../records.js');
  const pluralMap = { contact: 'contacts', company: 'companies', deal: 'deals', property: 'properties', project: 'projects', task: 'tasks', tenancy: 'tenancies', viewing: 'viewings', compliance: 'compliance' };
  const path = pluralMap[type];
  if (!path) return false;
  const record = await getRecord(db, resource(path).table ? path : path, recordId).catch(() => null);
  if (!record) return false;
  const stages = await loadDealStages(db).catch(() => null);
  return matchedRules.some((r) => {
    const spec = r.spec || {};
    if (!Array.isArray(spec.conditions) || !spec.conditions.length) return false;
    return evaluateEnrolment({
      match: spec.match || 'all',
      conditions: spec.conditions,
      exclusions: spec.exclusions || [],
    }, { record, stages }).matched;
  });
}

/** Check re-enrolment maxEnrolments cap and cooldownDays for a record on a recipe. */
export async function checkEnrolmentCap(db, recipe, recordType, recordId, now = new Date()) {
  const enr = recipe?.trigger?.enrolment || {};
  const max = Number(enr.maxEnrolments || 0);
  const cooldownDays = Number(enr.cooldownDays || 0);
  if ((!max || max <= 0) && (!cooldownDays || cooldownDays <= 0)) return { allowed: true };
  if (!recordType || !recordId) return { allowed: true };
  const type = activityType(recordType) || recordType;
  const { rows } = await db.query(
    `SELECT count(*)::int AS total, max(started_at) AS last_started
       FROM recipe_runs
      WHERE recipe_id = $1 AND record_type = $2 AND record_id = $3 AND NOT dry_run`,
    [recipe.id, type, String(recordId)],
  );
  const total = rows[0]?.total || 0;
  const lastStarted = rows[0]?.last_started ? new Date(rows[0].last_started).getTime() : 0;
  if (max > 0 && total >= max) {
    return { allowed: false, reason: `Reached max enrolment limit (${max}).` };
  }
  if (cooldownDays > 0 && lastStarted > 0) {
    const cutoff = now.getTime() - cooldownDays * 86400000;
    if (lastStarted > cutoff) {
      return { allowed: false, reason: `In re-enrolment cooldown (${cooldownDays} days).` };
    }
  }
  return { allowed: true };
}

/** Evaluate a recipe's goal against a record and return true when the goal is met. */
export async function isGoalMet(db, recipe, record, before = null) {
  const goal = recipe?.trigger?.goal;
  if (!goal?.enabled || !Array.isArray(goal.conditions) || !goal.conditions.length || !record) return false;
  const stages = await loadDealStages(db).catch(() => null);
  return evaluateEnrolment({
    match: goal.match || 'all',
    conditions: goal.conditions,
    exclusions: goal.exclusions || [],
  }, { record, before, stages }).matched;
}

/** Cancel an active run when its goal is met and record goal_met_at + audit log. */
export async function markRunGoalMet(db, run, { actor = 'engine', now = new Date() } = {}) {
  const ts = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const { rows } = await db.query(
    `UPDATE recipe_runs
        SET status = 'cancelled',
            goal_met_at = COALESCE(goal_met_at, $2),
            finished_at = COALESCE(finished_at, $2),
            context = jsonb_set(COALESCE(context, '{}'::jsonb), '{cancelReason}', '"Goal met — unenrolled"'::jsonb, true),
            updated_at = $2
      WHERE id = $1 AND NOT (status = ANY($3))
      RETURNING *`,
    [run.id, ts, FINISHED],
  );
  if (!rows.length) return null;
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', error = 'Goal met — unenrolled', updated_at = $2
      WHERE run_id = $1 AND status IN ('pending', 'waiting')`,
    [run.id, ts],
  );
  await writeRecipeAudit(db, {
    runId: run.id,
    actor,
    type: 'recipe.goal_met',
    detail: { recipeId: run.recipe_id, recordType: run.record_type, recordId: run.record_id },
  });
  return rows[0];
}

/** Cancel active runs across recipes whose goal is now satisfied by a changed record. */
export async function checkActiveGoalsForRecord(db, recordType, recordId, record, { before = null, now = new Date() } = {}) {
  if (!recordType || !recordId || !record) return 0;
  const type = activityType(recordType) || recordType;
  const { rows } = await db.query(
    `SELECT rr.*, r.trigger
       FROM recipe_runs rr
       JOIN recipes r ON r.id = rr.recipe_id
      WHERE rr.record_type = $1 AND rr.record_id = $2
        AND NOT rr.dry_run AND NOT (rr.status = ANY($3))
        AND r.trigger->'goal'->>'enabled' = 'true'`,
    [type, String(recordId), FINISHED],
  );
  let met = 0;
  for (const row of rows) {
    const ok = await isGoalMet(db, { trigger: row.trigger }, record, before);
    if (ok) {
      const done = await markRunGoalMet(db, row, { actor: 'event', now });
      if (done) met += 1;
    }
  }
  return met;
}

/** Send an outbound HTTPS webhook with SSRF protection and optional HMAC-SHA256 signing. */
export async function sendWebhookStep({ run, cfg, fetchImpl = fetch, env = process.env }) {
  const rawUrl = String(cfg.url || '').trim();
  const parsed = website(rawUrl);
  if (!parsed) {
    throw Object.assign(badRequest('Webhook URL must be a public https:// address without private IPs or localhost.'), { noRetry: true });
  }
  const method = ['POST', 'PUT', 'PATCH'].includes(String(cfg.method || 'POST').toUpperCase())
    ? String(cfg.method || 'POST').toUpperCase()
    : 'POST';
  const payload = cfg.body && typeof cfg.body === 'object'
    ? cfg.body
    : {
        recipeId: run.recipe_id,
        runId: run.id,
        recordType: run.record_type,
        recordId: run.record_id,
        inputs: run.inputs || {},
        ...(typeof cfg.body === 'string' && cfg.body.trim() ? { data: cfg.body.trim() } : {}),
      };
  const bodyStr = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'NectarOS-Workflows/1.0' };
  const secretKey = String(cfg.secretEnv || '').trim();
  const secret = (secretKey && /^[A-Z0-9_]+$/.test(secretKey) ? env?.[secretKey] : null) || env?.RECIPE_WEBHOOK_SECRET || '';
  if (secret) {
    headers['X-NectarOS-Signature'] = `sha256=${createHmac('sha256', secret).update(bodyStr).digest('hex')}`;
  }
  if (run.dry_run) {
    return { sent: true, simulated: true, dryRun: true, method, url: parsed.href, status: 200, signed: Boolean(secret) };
  }
  const res = await fetchImpl(parsed.href, {
    method,
    headers,
    body: bodyStr,
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text().catch(() => '');
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 1000); }
  if (!res.ok) {
    throw badRequest(`Webhook returned HTTP ${res.status}.`);
  }
  return { sent: true, method, url: parsed.href, status: res.status, signed: Boolean(secret), body };
}

/** List saved version snapshots for a recipe (newest first). */
export async function listRecipeVersions(db, recipeId) {
  const { rows } = await db.query(
    `SELECT version, created_at, snapshot->>'name' AS name,
            jsonb_array_length(COALESCE(snapshot->'steps', '[]'::jsonb))::int AS step_count,
            COALESCE((snapshot->>'enabled')::boolean, true) AS enabled
       FROM recipe_versions
      WHERE recipe_id = $1
      ORDER BY version DESC`,
    [recipeId],
  );
  return rows;
}

/** Compute structured diff between two saved versions of a recipe. */
export async function diffRecipeVersions(db, recipeId, fromVersion, toVersion) {
  const { rows } = await db.query(
    `SELECT version, snapshot FROM recipe_versions WHERE recipe_id = $1 AND version = ANY($2::int[])`,
    [recipeId, [Number(fromVersion), Number(toVersion)]],
  );
  const fromRow = rows.find((r) => r.version === Number(fromVersion));
  const toRow = rows.find((r) => r.version === Number(toVersion));
  if (!fromRow || !toRow) throw notFound('One or both recipe versions were not found.');
  return {
    from: fromRow.version,
    to: toRow.version,
    ...diffRecipeSnapshots(fromRow.snapshot, toRow.snapshot),
  };
}

/** Restore an older recipe version as a brand-new incremented version. */
export async function restoreRecipeVersion(db, recipeId, version, { updateRecipeFn, actor = 'owner' }) {
  const { rows } = await db.query(
    `SELECT snapshot FROM recipe_versions WHERE recipe_id = $1 AND version = $2`,
    [recipeId, Number(version)],
  );
  if (!rows.length) throw notFound(`Version ${version} not found.`);
  const snap = rows[0].snapshot || {};
  return updateRecipeFn(db, recipeId, {
    name: snap.name,
    description: snap.description || '',
    enabled: snap.enabled !== false,
    folder: snap.folder || null,
    trigger: snap.trigger || { kind: 'manual' },
    inputs: snap.inputs || [],
    limits: snap.limits || {},
    steps: snap.steps || [],
    tags: Array.isArray(snap.tags) ? snap.tags : [],
  }, { actor });
}

/** Performance metrics & per-step bottleneck breakdown for a recipe. */
export async function getRecipeMetrics(db, recipeId) {
  const [runsRes, stepsRes] = await Promise.all([
    db.query(
      `SELECT
         count(*)::int AS total,
         count(*) FILTER (WHERE status = 'completed')::int AS completed,
         count(*) FILTER (WHERE status = 'failed')::int AS failed,
         count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
         count(*) FILTER (WHERE status = 'expired')::int AS expired,
         count(*) FILTER (WHERE NOT (status = ANY($2)))::int AS active,
         count(*) FILTER (WHERE goal_met_at IS NOT NULL)::int AS goal_met,
         avg(EXTRACT(EPOCH FROM (finished_at - started_at))) FILTER (WHERE finished_at IS NOT NULL AND started_at IS NOT NULL) AS avg_seconds
       FROM recipe_runs
       WHERE recipe_id = $1 AND NOT dry_run`,
      [recipeId, FINISHED],
    ),
    db.query(
      `SELECT
         sr.step_id,
         count(*)::int AS reached,
         count(*) FILTER (WHERE sr.status = 'succeeded')::int AS succeeded,
         count(*) FILTER (WHERE sr.status IN ('pending', 'waiting', 'queued', 'running'))::int AS active,
         count(*) FILTER (WHERE sr.status = 'failed')::int AS failed,
         count(*) FILTER (WHERE sr.status IN ('skipped', 'cancelled', 'expired'))::int AS dropped,
         avg(EXTRACT(EPOCH FROM (sr.finished_at - sr.started_at))) FILTER (WHERE sr.finished_at IS NOT NULL AND sr.started_at IS NOT NULL) AS avg_seconds
       FROM recipe_step_runs sr
       JOIN recipe_runs rr ON rr.id = sr.run_id
       WHERE rr.recipe_id = $1 AND NOT rr.dry_run
       GROUP BY sr.step_id`,
      [recipeId],
    ),
  ]);
  const r = runsRes.rows[0] || {};
  const total = r.total || 0;
  const goalMet = r.goal_met || 0;
  const steps = {};
  for (const s of stepsRes.rows) {
    const reached = s.reached || 0;
    steps[s.step_id] = {
      reached,
      succeeded: s.succeeded || 0,
      active: s.active || 0,
      failed: s.failed || 0,
      dropped: s.dropped || 0,
      avgSeconds: s.avg_seconds != null ? Math.round(Number(s.avg_seconds)) : null,
      dropOffPct: reached > 0 ? Math.round(((s.failed + s.dropped) / reached) * 100) : 0,
    };
  }
  return {
    total,
    active: r.active || 0,
    completed: r.completed || 0,
    failed: r.failed || 0,
    cancelled: r.cancelled || 0,
    expired: r.expired || 0,
    goalMet,
    goalRatePct: total > 0 ? Math.round((goalMet / total) * 100) : 0,
    completionRatePct: total > 0 ? Math.round(((r.completed || 0) / total) * 100) : 0,
    avgSeconds: r.avg_seconds != null ? Math.round(Number(r.avg_seconds)) : null,
    steps,
  };
}

/** Move multiple recipes into a folder (or clear folder with null/empty). */
export async function bulkMoveRecipes(db, recipeIds, folder, { actor = 'owner' } = {}) {
  const ids = [...new Set((Array.isArray(recipeIds) ? recipeIds : []).filter((id) => typeof id === 'string' && id))];
  if (!ids.length) throw badRequest('Choose at least one recipe.');
  const cleanFolder = String(folder || '').trim().slice(0, 80) || null;
  const { rows } = await db.query(
    `UPDATE recipes SET folder = $2, updated_at = now() WHERE id = ANY($1) RETURNING id, folder`,
    [ids, cleanFolder],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.moved',
    detail: { recipeIds: rows.map((r) => r.id), folder: cleanFolder },
  });
  return { moved: rows.length, folder: cleanFolder, ids: rows.map((r) => r.id) };
}

/** Manually un-enrol (cancel) one active run on a recipe by runId or recordType/recordId. */
export async function unenrolFromRecipe(db, recipeId, { runId = null, recordType = null, recordId = null } = {}, { actor = 'owner', now = new Date() } = {}) {
  const ts = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  let rows;
  if (runId) {
    rows = (await db.query(
      `UPDATE recipe_runs SET status = 'cancelled', finished_at = COALESCE(finished_at, $3),
              context = jsonb_set(COALESCE(context, '{}'::jsonb), '{cancelReason}', '"Manually unenrolled"'::jsonb, true),
              updated_at = $3
        WHERE id = $1 AND recipe_id = $2 AND NOT (status = ANY($4)) RETURNING *`,
      [runId, recipeId, ts, FINISHED],
    )).rows;
  } else if (recordType && recordId) {
    rows = (await db.query(
      `UPDATE recipe_runs SET status = 'cancelled', finished_at = COALESCE(finished_at, $4),
              context = jsonb_set(COALESCE(context, '{}'::jsonb), '{cancelReason}', '"Manually unenrolled"'::jsonb, true),
              updated_at = $4
        WHERE recipe_id = $1 AND record_type = $2 AND record_id = $3 AND NOT (status = ANY($5)) RETURNING *`,
      [recipeId, activityType(recordType) || recordType, String(recordId), ts, FINISHED],
    )).rows;
  } else {
    throw badRequest('Provide runId or recordType and recordId to unenrol.');
  }
  if (!rows.length) return { unenrolled: 0, runIds: [] };
  const cancelledIds = rows.map((r) => r.id);
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', error = 'Manually unenrolled', updated_at = $2
      WHERE run_id = ANY($1) AND status IN ('pending', 'waiting')`,
    [cancelledIds, ts],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.unenrolled',
    detail: { recipeId, runIds: cancelledIds },
  });
  return { unenrolled: rows.length, runIds: cancelledIds };
}

/** Cancel active runs on source recipe and enrol those records into target recipe. */
export async function transferRunsToRecipe(db, sourceRecipeId, { targetRecipeId, runIds = null } = {}, { enrolRecordsFn, actor = 'owner', now = new Date() }) {
  if (!targetRecipeId) throw badRequest('Choose a target recipe.');
  if (targetRecipeId === sourceRecipeId) throw badRequest('Choose a different target recipe.');
  const { rows: active } = await db.query(
    `SELECT * FROM recipe_runs
      WHERE recipe_id = $1 AND NOT dry_run AND NOT (status = ANY($2))
        AND ($3::text[] IS NULL OR id = ANY($3::text[]))
        AND record_type IS NOT NULL AND record_id IS NOT NULL`,
    [sourceRecipeId, FINISHED, Array.isArray(runIds) && runIds.length ? runIds : null],
  );
  if (!active.length) return { transferred: 0, cancelled: 0, errors: [] };
  const ts = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const byType = new Map();
  for (const r of active) {
    if (!byType.has(r.record_type)) byType.set(r.record_type, []);
    byType.get(r.record_type).push(r.record_id);
  }
  await db.query(
    `UPDATE recipe_runs SET status = 'cancelled', finished_at = $2,
            context = jsonb_set(COALESCE(context, '{}'::jsonb), '{cancelReason}', '"Transferred to another recipe"'::jsonb, true),
            updated_at = $2
      WHERE id = ANY($1)`,
    [active.map((r) => r.id), ts],
  );
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', error = 'Transferred to another recipe', updated_at = $2
      WHERE run_id = ANY($1) AND status IN ('pending', 'waiting')`,
    [active.map((r) => r.id), ts],
  );
  let transferred = 0;
  const errors = [];
  for (const [recordType, ids] of byType.entries()) {
    try {
      const res = await enrolRecordsFn(db, targetRecipeId, { recordType, recordIds: [...new Set(ids)] }, { actor, now });
      transferred += res.started || 0;
    } catch (e) {
      errors.push(`${recordType}: ${e.message}`);
    }
  }
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.transferred',
    detail: { sourceRecipeId, targetRecipeId, cancelled: active.length, transferred },
  });
  return { cancelled: active.length, transferred, errors };
}
