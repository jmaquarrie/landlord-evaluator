// HubSpot-style per-record action history and errors/blocked log for recipes and one-shots.
import { activityType } from '../../../../src/lib/activityTypes.js';
import { isRetrying, londonTime, stepWords } from '../../../../src/lib/runWords.js';
import { plainName } from '../../../../src/lib/recipeDetails.js';
import { getRecipe } from './engine.js';

const BLOCKED_AUDIT_RE = /(blocked|dnc|do_not_call|limit\.|kill_switch|denied|reject|guard)/i;
const ERROR_AUDIT_RE = /(error|fail|cancel|expire)/i;

const AUDIT_LABELS = {
  'trigger.event': 'Started by itself',
  'recipe.enrolled': 'Started for several records',
  'limit.blocked': 'Held back by a safety rule or limit',
  'contact.do_not_call': 'Nobody was called: this person is marked “do not call”',
  'run.cancelled_dnc': 'Stopped: this person is marked “do not call”',
  'approval.approved': 'You said yes',
  'approval.rejected': 'You said no',
  'approval.requested': 'Asked you',
  'notify.sent': 'Sent you an alert',
  'call.callback_placed': 'Called back',
  'call.one_shot_placed': 'Made the call',
  'ai.stage_review': 'AI spotted something to check',
};

function labelForAudit(type, detail) {
  if (AUDIT_LABELS[type]) {
    const extra = detail?.reason || detail?.message || detail?.error || detail?.rule || '';
    return extra ? `${AUDIT_LABELS[type]}: ${String(extra).slice(0, 180)}` : AUDIT_LABELS[type];
  }
  const base = String(type || 'event').replace(/[._]/g, ' ');
  const pretty = base.charAt(0).toUpperCase() + base.slice(1);
  const extra = detail?.reason || detail?.message || detail?.error || detail?.summary || '';
  return extra ? `${pretty}: ${String(extra).slice(0, 180)}` : pretty;
}

// Your own answers, and what the step or the run itself already shows. A step that worked on a second try is no longer a problem.
const NOT_A_PROBLEM = new Set(['approval.rejected', 'run.cancelled', 'run.expired', 'step.failed', 'step.retry_scheduled', 'step.retried']);

function classifyAudit(ev) {
  const type = String(ev?.type || '');
  if (NOT_A_PROBLEM.has(type)) return { status: 'info', severity: null, blocked: false, errored: false };
  const d = ev?.detail && typeof ev.detail === 'object' ? ev.detail : {};
  const blocked = Boolean(d.blocked === true || d.reason === 'blocked' || BLOCKED_AUDIT_RE.test(type));
  const errored = Boolean(d.error || ERROR_AUDIT_RE.test(type));
  if (blocked) return { status: 'blocked', severity: 'blocked', blocked: true, errored: false };
  if (errored) return { status: 'failed', severity: 'error', blocked: false, errored: true };
  return { status: 'info', severity: null, blocked: false, errored: false };
}

export function resolveRecordLabel(run) {
  const type = activityType(run.record_type || run.inputs?.recordType) || run.record_type || '';
  const ctx = run.context && typeof run.context === 'object' ? run.context : {};
  const inputs = run.inputs && typeof run.inputs === 'object' ? run.inputs : {};
  const rec = (type && ctx[type]) || ctx.record || null;
  if (rec && typeof rec === 'object') {
    if (rec.name) return String(rec.name);
    if (rec.title) return String(rec.title);
    if (rec.address) return String(rec.address);
    if (rec.data?.address) return String(rec.data.address);
    if (Array.isArray(rec.tenants) && rec.tenants.length) return rec.tenants.join(', ');
    if (rec.rule_key) return String(rec.rule_key).replaceAll('_', ' ');
  }
  if (inputs.title) return String(inputs.title);
  if (type === 'property' && run.property_name) return String(run.property_name);
  if (run.property_name && !run.record_id) return String(run.property_name);
  // Nothing attached: the first person or place named in the answers, such as the contractor it went to.
  return String(Object.values(inputs).find((v) => v && typeof v === 'object' && typeof v.name === 'string' && v.name)?.name || run.property_name || '');
}

function recordKeyFor(run) {
  const type = activityType(run.record_type || run.inputs?.recordType) || run.record_type || (run.property_id ? 'property' : '');
  const id = run.record_id || run.inputs?.recordId || run.property_id || null;
  if (type && id) return { key: `${type}:${id}`, type, id };
  if (id) return { key: `record:${id}`, type: type || 'record', id };
  return { key: `run:${run.id}`, type: '', id: null };
}

function timeMs(val) {
  const t = val ? new Date(val).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
}

/**
 * Returns record-by-record execution history and a dedicated errors/blocked feed
 * for a single recipe or one-shot.
 */
export async function getRecipeHistory(db, recipeId, {
  includeDryRun = false,
  recordType = null,
  recordId = null,
  q = '',
  limit = 100,
  countsOnly = false,
} = {}) {
  const recipe = await getRecipe(db, recipeId);
  if (countsOnly) {
    const dryClause = includeDryRun ? '' : 'AND NOT r.dry_run';
    const [runAgg, stepAgg, auditAgg] = await Promise.all([
      db.query(
        `SELECT COUNT(*) FILTER (WHERE r.parent_run_id IS NULL)::int AS runs,
                COUNT(*) FILTER (WHERE r.parent_run_id IS NULL AND r.status IN ('cancelled', 'expired'))::int AS warnings,
                COUNT(DISTINCT COALESCE(r.record_type || ':' || r.record_id, r.property_id, r.id))::int AS records
         FROM recipe_runs r WHERE r.recipe_id = $1 ${dryClause}`,
        [recipe.id],
      ).then((res) => res.rows[0] || { runs: 0, warnings: 0, records: 0 }),
      db.query(
        `SELECT COUNT(*)::int AS actions,
                COUNT(*) FILTER (WHERE s.status = 'failed' OR (s.status = 'pending' AND s.error IS NOT NULL AND s.defer_reason IS NULL))::int AS failed
         FROM recipe_step_runs s
         JOIN recipe_runs r ON r.id = s.run_id
         WHERE r.recipe_id = $1 ${dryClause}`,
        [recipe.id],
      ).then((res) => res.rows[0] || { actions: 0, failed: 0 }),
      db.query(
        `SELECT a.type, a.detail FROM (
           SELECT ev.id, ev.type, ev.detail
           FROM recipe_audit_events ev
           JOIN recipe_runs r ON r.id = ev.run_id
           WHERE r.recipe_id = $1 ${dryClause}
           UNION
           SELECT ev.id, ev.type, ev.detail
           FROM recipe_audit_events ev
           WHERE ev.detail->>'recipeId' = $1
         ) a`,
        [recipe.id],
      ).then((res) => res.rows),
    ]);
    let blocked = 0;
    let auditFailed = 0;
    for (const ev of auditAgg) {
      const cls = classifyAudit(ev);
      if (cls.blocked) blocked += 1;
      else if (cls.errored) auditFailed += 1;
    }
    const failed = stepAgg.failed + auditFailed;
    return {
      recipe: { id: recipe.id, name: recipe.name, is_one_shot: Boolean(recipe.is_one_shot) },
      counts: {
        records: runAgg.records,
        runs: runAgg.runs,
        actions: stepAgg.actions + auditAgg.length,
        failed,
        blocked,
        totalErrors: failed + blocked + runAgg.warnings,
      },
    };
  }
  const stepsById = new Map((recipe.steps || []).map((s) => [s.id, s]));
  const cap = Math.min(300, Math.max(1, Number(limit) || 100));

  const params = [recipe.id];
  const where = ['r.recipe_id = $1'];
  if (!includeDryRun) where.push('NOT r.dry_run');
  if (recordType) {
    params.push(recordType);
    where.push(`(r.record_type = $${params.length} OR r.inputs->>'recordType' = $${params.length})`);
  }
  if (recordId) {
    params.push(recordId);
    where.push(`(r.record_id = $${params.length} OR r.inputs->>'recordId' = $${params.length})`);
  }

  const { rows: runs } = await db.query(
    `SELECT r.*, p.name AS property_name
     FROM recipe_runs r
     LEFT JOIN properties p ON p.id = r.property_id
     WHERE ${where.join(' AND ')}
     ORDER BY r.started_at DESC
     LIMIT ${cap}`,
    params,
  );

  const runIds = runs.map((r) => r.id);
  const runById = new Map(runs.map((r) => [r.id, r]));

  const [stepRuns, auditEvents] = await Promise.all([
    runIds.length
      ? db.query(
        'SELECT * FROM recipe_step_runs WHERE run_id = ANY($1) ORDER BY COALESCE(started_at, created_at) DESC',
        [runIds],
      ).then((res) => res.rows)
      : Promise.resolve([]),
    runIds.length
      ? db.query(
        `SELECT * FROM (
           SELECT * FROM recipe_audit_events WHERE run_id = ANY($1)
           UNION
           SELECT * FROM recipe_audit_events WHERE detail->>'recipeId' = $2
         ) ev
         ORDER BY ev.at DESC
         LIMIT 500`,
        [runIds, recipe.id],
      ).then((res) => res.rows)
      : db.query(
        `SELECT * FROM recipe_audit_events
         WHERE detail->>'recipeId' = $1
         ORDER BY at DESC
         LIMIT 500`,
        [recipe.id],
      ).then((res) => res.rows),
  ]);

  const groups = new Map();
  const errors = [];
  const failedStepRunIds = new Set();

  const ensureGroup = (run) => {
    const rk = recordKeyFor(run);
    let g = groups.get(rk.key);
    if (!g) {
      g = {
        key: rk.key,
        record_type: rk.type,
        record_id: rk.id,
        record_label: resolveRecordLabel(run) || `Run on ${londonTime(run.started_at)}`,
        run_count: 0,
        action_count: 0,
        error_count: 0,
        blocked_count: 0,
        latest_at: run.updated_at || run.started_at,
        latest_status: run.status,
        runs: [],
        timeline: [],
      };
      groups.set(rk.key, g);
    }
    return g;
  };

  for (const run of runs) {
    const g = ensureGroup(run);
    g.run_count += 1;
    g.runs.push({
      id: run.id,
      status: run.status,
      dry_run: Boolean(run.dry_run),
      started_at: run.started_at,
      finished_at: run.finished_at,
      created_by: run.created_by,
    });
    const runAt = run.updated_at || run.started_at;
    if (timeMs(runAt) > timeMs(g.latest_at)) {
      g.latest_at = runAt;
      g.latest_status = run.status;
    }
    // Add run lifecycle start entry to timeline for visibility.
    g.timeline.push({
      id: `run-start:${run.id}`,
      kind: 'run',
      status: run.status,
      summary: `${run.dry_run ? 'Test' : 'Run'} started${run.created_by ? ` by ${run.created_by.replaceAll('-', ' ')}` : ''}`,
      at: run.started_at,
      run_id: run.id,
      dry_run: Boolean(run.dry_run),
    });
  }

  for (const sr of stepRuns) {
    const run = runById.get(sr.run_id);
    if (!run) continue;
    const g = ensureGroup(run);
    const step = stepsById.get(sr.step_id) || {};
    const stepName = plainName(step.id ? step : { id: sr.step_id }, [...stepsById.values()]);
    const stepType = step.type || '';
    const at = sr.finished_at || sr.started_at || sr.created_at;
    const summary = stepWords(sr, { recipe: { steps: [...stepsById.values()] }, run });

    g.action_count += 1;
    if (timeMs(at) > timeMs(g.latest_at)) g.latest_at = at;
    // A step that waits, for the call hours or your answer, keeps the reason here too. That is not a problem.
    const wrong = sr.status === 'failed' || isRetrying(sr);
    if (wrong) {
      g.error_count += 1;
      failedStepRunIds.add(sr.id);
      errors.push({
        id: `step:${sr.id}`,
        kind: 'step_failed',
        severity: 'error',
        at,
        run_id: run.id,
        step_run_id: sr.id,
        step_id: sr.step_id,
        step_name: stepName,
        step_type: stepType,
        record_type: g.record_type,
        record_id: g.record_id,
        record_label: g.record_label,
        actor: run.created_by || 'engine',
        message: sr.error || summary,
        detail: sr.output || sr.resolved_config || null,
        dry_run: Boolean(run.dry_run),
        can_retry: sr.status === 'failed' && !run.dry_run && !['cancelled', 'expired'].includes(run.status),
      });
    }

    g.timeline.push({
      id: `step:${sr.id}`,
      kind: 'step',
      status: sr.status,
      step_id: sr.step_id,
      step_name: stepName,
      step_type: stepType,
      summary,
      error: sr.error || null,
      attempt: sr.attempt || 1,
      at,
      finished_at: sr.finished_at,
      run_id: run.id,
      step_run_id: sr.id,
      dry_run: Boolean(run.dry_run),
      output: sr.output || null,
    });
  }

  for (const ev of auditEvents) {
    const run = ev.run_id ? runById.get(ev.run_id) : null;
    if (ev.run_id && !run && !includeDryRun) continue;
    const cls = classifyAudit(ev);
    const detail = ev.detail && typeof ev.detail === 'object' ? ev.detail : {};
    const detailType = detail.recordType ? (activityType(detail.recordType) || detail.recordType) : '';
    // Recipe-level lifecycle events (created/updated) have no run or record; keep blocked/error ones visible.
    if (!run && !detail.recordId && !cls.blocked && !cls.errored) continue;
    const summary = labelForAudit(ev.type, detail);
    const groupTarget = run
      ? ensureGroup(run)
      : (() => {
        const key = detailType && detail.recordId
          ? `${detailType}:${detail.recordId}`
          : 'recipe:global';
        if (!groups.has(key)) {
          groups.set(key, {
            key,
            record_type: detailType,
            record_id: detail.recordId || null,
            record_label: detail.recordId || 'The recipe itself',
            run_count: 0,
            action_count: 0,
            error_count: 0,
            blocked_count: 0,
            latest_at: ev.at,
            latest_status: cls.status,
            runs: [],
            timeline: [],
          });
        }
        return groups.get(key);
      })();

    groupTarget.action_count += 1;
    if (cls.blocked) groupTarget.blocked_count += 1;
    if (cls.errored) groupTarget.error_count += 1;
    if (timeMs(ev.at) > timeMs(groupTarget.latest_at)) groupTarget.latest_at = ev.at;

    groupTarget.timeline.push({
      id: `audit:${ev.id}`,
      kind: 'audit',
      event_type: ev.type,
      actor: ev.actor,
      status: cls.status,
      blocked: cls.blocked,
      summary,
      detail,
      at: ev.at,
      run_id: ev.run_id || null,
      step_run_id: ev.step_run_id || null,
      dry_run: Boolean(run?.dry_run),
    });

    if (cls.blocked || cls.errored) {
      // Skip duplicate audit error if the exact step_run failure is already listed.
      if (ev.step_run_id && failedStepRunIds.has(ev.step_run_id) && !cls.blocked) continue;
      errors.push({
        id: `audit:${ev.id}`,
        kind: cls.blocked ? 'blocked' : 'audit_error',
        severity: cls.blocked ? 'blocked' : 'error',
        at: ev.at,
        run_id: ev.run_id || null,
        step_run_id: ev.step_run_id || null,
        step_id: null,
        step_name: ev.type,
        step_type: '',
        record_type: groupTarget.record_type,
        record_id: groupTarget.record_id,
        record_label: groupTarget.record_label,
        actor: ev.actor,
        message: summary,
        detail,
        dry_run: Boolean(run?.dry_run),
        can_retry: false,
      });
    }
  }

  // Include failed/cancelled/expired runs that don't already have a failed step recorded.
  for (const run of runs) {
    if (!['failed', 'cancelled', 'expired'].includes(run.status)) continue;
    const hasStepErr = stepRuns.some((s) => s.run_id === run.id && (s.status === 'failed' || isRetrying(s)));
    if (run.status === 'failed' && hasStepErr) continue;
    const g = ensureGroup(run);
    errors.push({
      id: `run:${run.id}`,
      kind: run.status === 'failed' ? 'run_failed' : run.status === 'cancelled' ? 'run_cancelled' : 'run_expired',
      severity: run.status === 'failed' ? 'error' : 'warning',
      at: run.finished_at || run.updated_at || run.started_at,
      run_id: run.id,
      step_run_id: null,
      step_id: run.current_step_id || null,
      step_name: null,
      step_type: '',
      record_type: g.record_type,
      record_id: g.record_id,
      record_label: g.record_label,
      actor: run.created_by || 'engine',
      message: run.status === 'cancelled'
        ? 'It was stopped before the end.'
        : run.status === 'expired'
          ? 'It waited as long as it was allowed to, so it stopped.'
          : 'It stopped because something went wrong.',
      detail: null,
      dry_run: Boolean(run.dry_run),
      can_retry: false,
    });
  }

  const needle = String(q || '').trim().toLowerCase();
  const matchText = (parts) => !needle || parts.some((p) => String(p || '').toLowerCase().includes(needle));

  const records = [...groups.values()]
    .map((g) => ({
      ...g,
      timeline: g.timeline.sort((a, b) => timeMs(b.at) - timeMs(a.at)),
      runs: g.runs.sort((a, b) => timeMs(b.started_at) - timeMs(a.started_at)),
    }))
    .filter((g) => matchText([
      g.record_label,
      g.record_type,
      g.record_id,
      ...g.timeline.map((t) => `${t.step_name || ''} ${t.summary || ''} ${t.error || ''} ${t.event_type || ''}`),
    ]))
    .sort((a, b) => timeMs(b.latest_at) - timeMs(a.latest_at));

  const filteredErrors = errors
    .filter((e) => matchText([e.record_label, e.record_type, e.step_name, e.message, e.actor]))
    .sort((a, b) => timeMs(b.at) - timeMs(a.at));

  const totalActions = records.reduce((sum, g) => sum + g.action_count, 0);
  const blockedCount = filteredErrors.filter((e) => e.severity === 'blocked').length;
  const failedCount = filteredErrors.filter((e) => e.severity === 'error').length;

  return {
    recipe: { id: recipe.id, name: recipe.name, is_one_shot: Boolean(recipe.is_one_shot) },
    counts: {
      records: records.length,
      runs: runs.length,
      actions: totalActions,
      failed: failedCount,
      blocked: blockedCount,
      totalErrors: filteredErrors.length,
    },
    records,
    errors: filteredErrors,
  };
}
