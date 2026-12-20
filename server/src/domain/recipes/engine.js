import { recordDelivery, replyKind } from '../emailThreads.js';
import { sequenceProblem } from '../../../../src/lib/sequence.js';
// Recipe CRUD, durable step execution engine, scheduler tick,
// signed approval tokens, inbound event matching, forEach fan-out, and dry-run runner.

import { createHash, randomBytes } from 'node:crypto';
import { complete, createApproval, decide } from '../approvals.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { newId } from '../ids.js';
import { setting } from '../settings.js';
import { processCallEvent } from './calls.js';
import { createProviders } from './providers.js';
import {
  buildDisclosure,
  checkPostCallCommitment,
  checkSafetyGate,
  chooseAutoChannel,
  londonParts,
  resolveOwnerName,
  writeRecipeAudit,
} from './safety.js';
import {
  DEFAULT_LIMITS,
  evaluateCondition,
  getByPath,
  resolveTemplates,
  tightenLimits,
  validateRecipe,
} from './validation.js';

const RETRY_BACKOFF_MINUTES = [5, 30, 120];

class SafetyBlockError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.isSafetyBlock = true;
  }
}

function parseDurationMs(spec, defaultMs = 86400000) {
  if (typeof spec === 'number' && Number.isFinite(spec)) return Math.max(0, spec * 1000);
  const str = String(spec || '').trim();
  if (!str) return defaultMs;
  const m = str.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i);
  if (!m) return defaultMs;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[unit] || 86400000;
  return Math.round(n * mult);
}

// --- Recipe CRUD ---

export async function listRecipes(db, { enabled = null, isExample = null } = {}) {
  const where = [];
  const params = [];
  if (enabled !== null && enabled !== undefined) {
    params.push(Boolean(enabled));
    where.push(`enabled = $${params.length}`);
  }
  if (isExample !== null && isExample !== undefined) {
    params.push(Boolean(isExample));
    where.push(`is_example = $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT * FROM recipes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY is_example DESC, name ASC`,
    params,
  );
  return rows;
}

export async function getRecipe(db, idOrSlug) {
  const { rows } = await db.query(
    'SELECT * FROM recipes WHERE id = $1 OR slug = $1 LIMIT 1',
    [String(idOrSlug)],
  );
  if (!rows[0]) throw notFound(`Recipe ${idOrSlug} not found`);
  return rows[0];
}

export async function createRecipe(db, body, { actor = 'owner' } = {}) {
  const check = validateRecipe(body);
  if (!check.valid) {
    throw badRequest(`Recipe validation failed: ${check.errors.map((e) => e.message).join('; ')}`, check);
  }
  const id = body.id || newId();
  const slug = body.slug || null;
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const limits = tightenLimits(body.limits || {}, {}, globalLimits);

  const { rows } = await db.query(
    `INSERT INTO recipes (id, slug, name, description, version, enabled, is_example, trigger, inputs, limits, steps, tags)
     VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      id,
      slug,
      String(body.name).trim(),
      String(body.description || ''),
      body.enabled !== false,
      Boolean(body.is_example),
      JSON.stringify(body.trigger || { kind: 'manual' }),
      JSON.stringify(body.inputs || []),
      JSON.stringify(limits),
      JSON.stringify(body.steps || []),
      Array.isArray(body.tags) ? body.tags : [],
    ],
  );
  const created = rows[0];
  await db.query(
    `INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ($1, $2, 1, $3)`,
    [newId(), created.id, JSON.stringify(created)],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.created',
    detail: { recipeId: created.id, name: created.name, version: 1 },
  });
  return created;
}

export async function updateRecipe(db, id, body, { actor = 'owner' } = {}) {
  const before = await getRecipe(db, id);
  const next = {
    ...before,
    ...body,
    id: before.id,
    version: before.version + 1,
  };
  const check = validateRecipe(next);
  if (!check.valid) {
    throw badRequest(`Recipe validation failed: ${check.errors.map((e) => e.message).join('; ')}`, check);
  }
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const limits = tightenLimits(next.limits || {}, {}, globalLimits);

  const { rows } = await db.query(
    `UPDATE recipes SET
       slug = $2, name = $3, description = $4, version = $5, enabled = $6,
       trigger = $7, inputs = $8, limits = $9, steps = $10, tags = $11, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [
      before.id,
      next.slug ?? null,
      String(next.name).trim(),
      String(next.description || ''),
      next.version,
      next.enabled !== false,
      JSON.stringify(next.trigger || { kind: 'manual' }),
      JSON.stringify(next.inputs || []),
      JSON.stringify(limits),
      JSON.stringify(next.steps || []),
      Array.isArray(next.tags) ? next.tags : [],
    ],
  );
  const updated = rows[0];
  await db.query(
    `INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ($1, $2, $3, $4)`,
    [newId(), updated.id, updated.version, JSON.stringify(updated)],
  );
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.updated',
    detail: { recipeId: updated.id, version: updated.version },
  });
  return updated;
}

export async function deleteRecipe(db, id, { actor = 'owner' } = {}) {
  const before = await getRecipe(db, id);
  await db.query('DELETE FROM recipes WHERE id = $1', [before.id]);
  await writeRecipeAudit(db, {
    actor,
    type: 'recipe.deleted',
    detail: { recipeId: before.id, name: before.name },
  });
  return { deleted: true, id: before.id };
}

// --- Run lifecycle ---

function applyInputDefaults(recipeInputs, provided) {
  const out = { ...(provided && typeof provided === 'object' ? provided : {}) };
  if (Array.isArray(recipeInputs)) {
    for (const def of recipeInputs) {
      if (def?.key && out[def.key] === undefined && def.default !== undefined) {
        out[def.key] = structuredClone(def.default);
      }
    }
  }
  return out;
}

export async function startRun(
  db,
  recipeId,
  { inputs = {}, limits = {}, dryRun = false, mockScenario = null, propertyId = null, actor = 'owner', now = new Date() } = {},
) {
  const recipe = await getRecipe(db, recipeId);
  const globalLimits = (await setting(db, 'recipe_limits')) || {};
  const finalLimits = tightenLimits(recipe.limits || {}, limits || {}, globalLimits);
  const ownerName = await resolveOwnerName(db, { recipe_limits: globalLimits });

  const resolvedInputs = applyInputDefaults(recipe.inputs, inputs);
  const problem = sequenceProblem(recipe, resolvedInputs);
  if (problem) throw badRequest(problem);
  const targetPropertyId = propertyId || resolvedInputs.propertyId || null;
  let propertyRow = null;
  if (targetPropertyId) {
    propertyRow = (await db.query('SELECT * FROM properties WHERE id = $1', [targetPropertyId])).rows[0] || null;
  }

  const expiresDays = Number(finalLimits.expiresAfterDays || DEFAULT_LIMITS.expiresAfterDays);
  const expiresAt = new Date(now.getTime() + expiresDays * 86400000).toISOString();
  const firstStep = Array.isArray(recipe.steps) ? recipe.steps[0] : null;
  const runId = newId();
  const context = {
    inputs: resolvedInputs,
    property: propertyRow,
    owner: { name: ownerName },
    josh: { name: ownerName },
    run: { id: runId, dryRun: Boolean(dryRun), limits: finalLimits },
    steps: {},
  };

  const { rows } = await db.query(
    `INSERT INTO recipe_runs
       (id, recipe_id, recipe_version, dry_run, mock_scenario, inputs, limits, status, current_step_id, context, property_id, expires_at, started_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'running', $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [
      runId,
      recipe.id,
      recipe.version,
      Boolean(dryRun),
      mockScenario || null,
      JSON.stringify(resolvedInputs),
      JSON.stringify(finalLimits),
      firstStep?.id || null,
      JSON.stringify(context),
      propertyRow?.id || null,
      expiresAt,
      now.toISOString(),
      actor,
    ],
  );
  const run = rows[0];

  if (firstStep) {
    await db.query(
      `INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, idempotency_key)
       VALUES ($1, $2, $3, 'pending', 1, $4)`,
      [newId(), run.id, firstStep.id, `${run.id}:${firstStep.id}:1:root`],
    );
  } else {
    await db.query(
      `UPDATE recipe_runs SET status = 'completed', finished_at = $2, updated_at = $2 WHERE id = $1`,
      [run.id, now.toISOString()],
    );
  }

  await writeRecipeAudit(db, {
    runId: run.id,
    actor,
    type: 'run.started',
    detail: { recipeId: recipe.id, recipeSlug: recipe.slug, version: recipe.version, dryRun: Boolean(dryRun), mockScenario },
  });

  return run;
}

export async function listRuns(db, { status = null, recipeId = null, recordType = null, recordId = null, limit = 50 } = {}) {
  const where = [];
  const params = [];
  if (status) {
    const arr = String(status).split(',').map((s) => s.trim()).filter(Boolean);
    params.push(arr);
    where.push(`r.status = ANY($${params.length})`);
  }
  if (recipeId) {
    params.push(recipeId);
    where.push(`r.recipe_id = $${params.length}`);
  }
  if (recordType && recordId) {
    params.push(recordType, recordId);
    where.push(`r.inputs->>'recordType' = $${params.length-1} AND r.inputs->>'recordId' = $${params.length}`);
  }
  const cap = Math.min(200, Math.max(1, Number(limit) || 50));
  const { rows } = await db.query(
    `SELECT r.*, rec.name AS recipe_name, rec.slug AS recipe_slug, p.name AS property_name
     FROM recipe_runs r
     LEFT JOIN recipes rec ON rec.id = r.recipe_id
     LEFT JOIN properties p ON p.id = r.property_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.started_at DESC
     LIMIT ${cap}`,
    params,
  );
  return rows;
}

async function getRunVersionSnapshot(db, run) {
  const ver = (await db.query(
    'SELECT snapshot FROM recipe_versions WHERE recipe_id = $1 AND version = $2',
    [run.recipe_id, run.recipe_version],
  )).rows[0];
  if (ver?.snapshot) return ver.snapshot;
  const rec = (await db.query('SELECT * FROM recipes WHERE id = $1', [run.recipe_id])).rows[0];
  return rec || { id: run.recipe_id, version: run.recipe_version, steps: [] };
}

export async function getRun(db, id) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);

  const [recipe, stepRuns, calls, mockEmails, approvals, calendarEvents, auditEvents, propertyLog] = await Promise.all([
    getRunVersionSnapshot(db, run),
    db.query('SELECT * FROM recipe_step_runs WHERE run_id = $1 ORDER BY created_at ASC, item_index ASC NULLS FIRST', [id]).then((r) => r.rows),
    db.query('SELECT * FROM call_records WHERE run_id = $1 ORDER BY started_at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_mock_emails WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
    db.query("SELECT * FROM approvals WHERE record_type = 'recipe_run' AND record_id = $1 ORDER BY created_at ASC", [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_calendar_events WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM recipe_audit_events WHERE run_id = $1 ORDER BY at ASC', [id]).then((r) => r.rows),
    db.query('SELECT * FROM property_log_entries WHERE run_id = $1 ORDER BY created_at ASC', [id]).then((r) => r.rows),
  ]);

  return {
    ...run,
    recipe,
    stepRuns,
    calls,
    mockEmails,
    approvals,
    calendarEvents,
    auditEvents,
    propertyLog,
  };
}

export async function pauseRun(db, id, { actor = 'owner' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (!['running', 'waiting'].includes(run.status)) {
    throw conflict(`Cannot pause run in status "${run.status}"`);
  }
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = 'paused', updated_at = now() WHERE id = $1 RETURNING *`,
    [id],
  );
  await writeRecipeAudit(db, { runId: id, actor, type: 'run.paused', detail: {} });
  return rows[0];
}

export async function resumeRun(db, id, { actor = 'owner' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (run.status !== 'paused') {
    throw conflict(`Cannot resume run in status "${run.status}"`);
  }
  const hasWaiting = (await db.query(
    "SELECT 1 FROM recipe_step_runs WHERE run_id = $1 AND status = 'waiting' LIMIT 1",
    [id],
  )).rows[0];
  const nextStatus = hasWaiting ? 'waiting' : 'running';
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, nextStatus],
  );
  await writeRecipeAudit(db, { runId: id, actor, type: 'run.resumed', detail: { status: nextStatus } });
  return rows[0];
}

export async function cancelRun(db, id, { actor = 'owner', reason = 'Cancelled by user' } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [id])).rows[0];
  if (!run) throw notFound(`Run ${id} not found`);
  if (['completed', 'cancelled', 'expired', 'failed'].includes(run.status)) {
    return run;
  }
  const { rows } = await db.query(
    `UPDATE recipe_runs SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
    [id],
  );
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', finished_at = now(), updated_at = now()
     WHERE run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
    [id],
  );
  await writeRecipeAudit(db, {
    runId: id,
    actor,
    type: 'run.cancelled',
    detail: {
      reason,
      note: 'Future steps stopped; already-sent messages or placed calls cannot be unsent.',
    },
  });
  return rows[0];
}

export async function skipStep(db, runId, stepRunId, { actor = 'owner', now = new Date() } = {}) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [runId])).rows[0];
  if (!run) throw notFound(`Run ${runId} not found`);
  const sr = (await db.query('SELECT * FROM recipe_step_runs WHERE id = $1 AND run_id = $2', [stepRunId, runId])).rows[0];
  if (!sr) throw notFound(`Step run ${stepRunId} not found`);
  const snapshot = await getRunVersionSnapshot(db, run);
  if (snapshot.steps.some(s => s.id === sr.step_id && s.type === 'approval.ask')) {
    throw conflict('Approve or reject this step instead of skipping it.');
  }
  if (!['pending', 'waiting', 'running'].includes(sr.status)) {
    throw conflict(`Step run already ${sr.status}`);
  }
  await db.query(
    `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2 WHERE id = $1`,
    [sr.id, now.toISOString()],
  );
  await writeRecipeAudit(db, {
    runId,
    stepRunId: sr.id,
    actor,
    type: 'step.skipped',
    detail: { stepId: sr.step_id },
  });

  if (!sr.parent_step_run_id) {
    const recipe = snapshot;
    const step = (recipe.steps || []).find((s) => s.id === sr.step_id);
    const nextId = step ? resolveNextStepId(step, 'onSuccess', recipe.steps || []) : null;
    const nextStep = nextId ? (recipe.steps || []).find((s) => s.id === nextId) : null;
    await enqueueStep(db, run, nextStep, { now });
  } else {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
  }
  return getRun(db, runId);
}

// --- Signed Approval Links & Decision Hooks ---

function hashToken(rawToken) {
  return createHash('sha256').update(String(rawToken)).digest('hex');
}

export async function createSignedApprovalLinks(
  db,
  approvalId,
  { choices = ['approve', 'reject'], expiresHours = 24, baseUrl = '' } = {},
) {
  const expiresAt = new Date(Date.now() + Math.max(1, Number(expiresHours) || 24) * 3600000).toISOString();
  const base = String(baseUrl || '').replace(/\/$/, '');
  const links = [];

  for (const item of choices) {
    let decision = 'approve';
    let choiceKey = null;
    let label = 'Approve';
    if (item === 'reject' || item === 'deny') {
      decision = 'reject';
      label = 'Reject';
    } else if (item && typeof item === 'object') {
      decision = item.decision === 'reject' ? 'reject' : 'approve';
      choiceKey = item.key != null ? String(item.key) : (item.name ? String(item.name) : null);
      label = item.label || item.name || choiceKey || 'Approve';
    } else if (item !== 'approve') {
      decision = 'approve';
      choiceKey = String(item);
      label = String(item);
    }

    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    await db.query(
      `INSERT INTO recipe_approval_tokens (id, approval_id, token_hash, decision, choice_key, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId(), approvalId, tokenHash, decision, choiceKey, expiresAt],
    );
    links.push({
      decision,
      choiceKey,
      label,
      token: rawToken,
      url: `${base}/api/approvals/signed/${rawToken}`,
      expiresAt,
    });
  }
  return { approvalId, expiresAt, links };
}

export async function redeemSignedApprovalToken(
  db,
  rawToken,
  { now = new Date(), actor = 'signed-link', note = null, providers = null } = {},
) {
  const tokenHash = hashToken(rawToken);
  const row = (await db.query(
    'SELECT * FROM recipe_approval_tokens WHERE token_hash = $1',
    [tokenHash],
  )).rows[0];
  if (!row) throw notFound('Approval link is invalid');
  if (row.used_at) throw new HttpError(410, 'Approval link has already been used');
  if (new Date(row.expires_at) <= now) throw new HttpError(410, 'Approval link has expired');

  const claimed = (await db.query(
    `UPDATE recipe_approval_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL RETURNING *`,
    [row.id, now.toISOString()],
  )).rows[0];
  if (!claimed) throw new HttpError(410, 'Approval link has already been used');

  const approval = await decide(
    db,
    row.approval_id,
    {
      decision: row.decision,
      choice: row.choice_key ?? undefined,
      note,
    },
    { actor },
  );

  await onRecipeApprovalDecided(db, approval, { providers, now, actor });
  return { approval, token: claimed };
}

export async function onRecipeApprovalDecided(db, approval, { now = new Date(), actor = 'owner' } = {}) {
  if (!approval) return null;
  const sr = (await db.query(
    `SELECT * FROM recipe_step_runs WHERE status = 'waiting' AND waiting_for->>'approvalId' = $1 LIMIT 1`,
    [approval.id],
  )).rows[0];
  if (!sr) return null;

  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run || ['cancelled', 'expired', 'completed', 'failed'].includes(run.status)) return null;

  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);

  if (approval.status === 'approved') {
    const options = Array.isArray(sr.waiting_for?.options) ? sr.waiting_for.options : [];
    const choice = approval.payload?.choice ?? null;
    const selected = options.find((o) => String(o.key) === String(choice) || String(o.name) === String(choice))
      || options[0]
      || (choice ? { key: choice, name: choice } : null);

    const output = sr.waiting_for?.postCallApproval
      ? { ...(sr.output || {}), approved: true, decision: 'approve', choice }
      : { approved: true, decision: 'approve', choice, selected };

    await db.query(
      `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
      [sr.id, JSON.stringify(output), now.toISOString()],
    );
    await updateRunContextStep(db, run, sr.step_id, output);
    await complete(db, approval.id, { ok: true, result: { runId: run.id, stepId: sr.step_id } }, { actor }).catch(() => {});
    await writeRecipeAudit(db, {
      runId: run.id,
      stepRunId: sr.id,
      actor,
      type: 'approval.approved',
      detail: { approvalId: approval.id, choice, selected },
    });

    if (sr.parent_step_run_id) {
      await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
    } else {
      const nextId = step ? resolveNextStepId(step, 'onSuccess', steps) : null;
      const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
      await enqueueStep(db, run, nextStep, { now });
    }
    return getRun(db, run.id);
  }

  // Rejected or expired
  const outcome = approval.status === 'expired' ? 'onExpired' : 'onFailure';
  const output = { approved: false, decision: approval.status };
  await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  );
  await updateRunContextStep(db, run, sr.step_id, output);
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor,
    type: `approval.${approval.status}`,
    detail: { approvalId: approval.id },
  });

  if (sr.parent_step_run_id) {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
    return getRun(db, run.id);
  }

  const nextId = step ? resolveNextStepId(step, outcome, steps) : null;
  if (nextId) {
    const nextStep = steps.find((s) => s.id === nextId);
    await enqueueStep(db, run, nextStep, { now });
  } else {
    const nextRunStatus = approval.status === 'expired' ? 'expired' : 'cancelled';
    await db.query(
      `UPDATE recipe_runs SET status = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
      [run.id, nextRunStatus, now.toISOString()],
    );
  }
  return getRun(db, run.id);
}

// --- Inbound event matching & async call step wake ---

function eventMatchesWaitingStep(sr, kind, payload) {
  if (payload.runId && payload.runId !== sr.run_id) return false;
  const wf = sr.waiting_for || {};
  if (wf.eventKind !== kind) return false;
  if (kind === 'email.reply') {
    const threadIds = Array.isArray(wf.threadIds) ? wf.threadIds.filter(Boolean) : [];
    if (threadIds.length) {
      if (!payload.threadId || !threadIds.includes(payload.threadId)) return false;
      const expected = wf.expectedThreads?.find(t=>t.threadId===payload.threadId);
      if (expected?.mailbox) return expected.mailbox === String(payload.mailbox || '').trim().toLowerCase();
      const recipients = expected?.to;
      return !recipients || [recipients].flat().some(to=>String(to).toLowerCase()===String(payload.from || '').toLowerCase());
    }
    const froms = Array.isArray(wf.fromAddresses) ? wf.fromAddresses.map((s) => s.toLowerCase()) : [];
    if (froms.length) return froms.includes(String(payload.from || '').toLowerCase());
    return sr.run_id === payload.runId && !wf.requireThread;
  }
  if (kind === 'call.completed') {
    if (wf.providerCallId) return false; // Call steps require the commitment check in handleCallStepWake.
    if (wf.callId) return wf.callId === payload.callId;
    return sr.run_id === payload.runId;
  }
  return !wf.runId || wf.runId === payload.runId;
}

export async function handleInboundEvent(db, kind, payload = {}, { now = new Date() } = {}) {
  if (kind === 'email.reply' && replyKind(payload)) return {eventId:null,matchedStepRunIds:[]};
  const eventId = newId();
  await db.query(
    `INSERT INTO recipe_events (id, kind, payload, received_at) VALUES ($1, $2, $3, $4)`,
    [eventId, kind, JSON.stringify(payload || {}), now.toISOString()],
  );

  const { rows: waitingRows } = await db.query(
    `SELECT sr.* FROM recipe_step_runs sr
     JOIN recipe_runs r ON r.id = sr.run_id
     WHERE sr.status = 'waiting'
       AND r.status IN ('running', 'waiting')
       AND sr.waiting_for->>'eventKind' = $1
     ORDER BY sr.created_at ASC`,
    [kind],
  );

  const matchedStepRunIds = [];
  for (const sr of waitingRows) {
    if (!eventMatchesWaitingStep(sr, kind, payload)) continue;

    const wf = sr.waiting_for || {};
    await db.query(
      `UPDATE recipe_events SET matched_step_run_id = $2, processed_at = $3 WHERE id = $1`,
      [eventId, sr.id, now.toISOString()],
    );
    matchedStepRunIds.push(sr.id);

    if (wf.all) {
      const replies = Array.isArray(wf.matchedReplies) ? [...wf.matchedReplies] : [];
      const already = replies.some((r) => payload.threadId && r.threadId === payload.threadId);
      if (!already) replies.push(payload);
      const expected = Array.isArray(wf.expectedThreads) ? wf.expectedThreads : [];
      const matchedSet = new Set(replies.map((r) => r.threadId).filter(Boolean));
      const noReply = expected
        .filter((t) => !matchedSet.has(t.threadId))
        .map((t) => t.item || { email: Array.isArray(t.to) ? t.to[0] : t.to });

      if (expected.length > 0 && noReply.length > 0) {
        await db.query(
          `UPDATE recipe_step_runs SET waiting_for = $2, updated_at = $3 WHERE id = $1`,
          [sr.id, JSON.stringify({ ...wf, matchedReplies: replies }), now.toISOString()],
        );
        continue;
      }

      const output = { which: 'event', replies, noReply: [] };
      await completeWaitingEventStep(db, sr, output, { now });
    } else {
      const output = { which: 'event', event: payload, reply: payload, replies: [payload], noReply: [] };
      await completeWaitingEventStep(db, sr, output, { now });
    }
  }

  return { eventId, matchedStepRunIds };
}

async function completeWaitingEventStep(db, sr, output, { now }) {
  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run) return;
  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);

  await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  );
  await updateRunContextStep(db, run, sr.step_id, output);
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor: 'engine',
    type: 'event.matched',
    detail: { stepId: sr.step_id, which: output.which },
  });

  const outcome = output.which === 'timeout' ? 'onTimeout' : 'onSuccess';
  const nextId = step ? resolveNextStepId(step, outcome, steps) : null;
  const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
  await enqueueStep(db, run, nextStep, { now });
}

export async function handleCallStepWake(db, callRecord, { providers = null, now = new Date(), baseUrl = '' } = {}) {
  if (!callRecord?.step_run_id && !callRecord?.provider_call_id) return null;
  const sr = callRecord.step_run_id
    ? (await db.query("SELECT * FROM recipe_step_runs WHERE id = $1 AND status = 'waiting'", [callRecord.step_run_id])).rows[0]
    : (await db.query(
        "SELECT * FROM recipe_step_runs WHERE status = 'waiting' AND waiting_for->>'providerCallId' = $1 LIMIT 1",
        [callRecord.provider_call_id],
      )).rows[0];
  if (!sr || sr.waiting_for?.providerCallId !== callRecord.provider_call_id) return null;
  if (callRecord.run_id && callRecord.run_id !== sr.run_id) return null;

  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [sr.run_id])).rows[0];
  if (!run || !['running','waiting'].includes(run.status)) return null;

  const output = {
    callId: callRecord.id,
    providerCallId: callRecord.provider_call_id,
    status: callRecord.status,
    summary: callRecord.summary,
    ...(callRecord.extracted || {}),
  };

  const commitCheck = checkPostCallCommitment(run, callRecord.extracted);
  if (commitCheck.needsApproval) {
    const prov = providers || await createProviders({ db, dryRun: run.dry_run, webhookBaseUrl: baseUrl });
    await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers: prov, baseUrl, now });
    return { waitingApproval: true, runId: run.id };
  }

  await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
    [sr.id, JSON.stringify(output), now.toISOString()],
  );
  if (sr.parent_step_run_id) {
    await maybeFinishFanOutParent(db, sr.parent_step_run_id, { now });
  } else {
    await updateRunContextStep(db, run, sr.step_id, output);
    const recipe = await getRunVersionSnapshot(db, run);
    const step = (recipe.steps || []).find((s) => s.id === sr.step_id);
    const nextId = step ? resolveNextStepId(step, 'onSuccess', recipe.steps || []) : null;
    const nextStep = nextId ? (recipe.steps || []).find((s) => s.id === nextId) : null;
    await enqueueStep(db, run, nextStep, { now });
  }
  return { woken: true, runId: run.id };
}

// --- Core Execution Helpers ---

async function updateRunContextStep(db, run, stepId, output) {
  const fresh = (await db.query('SELECT context FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
  const ctx = { ...(fresh?.context || run.context || {}) };
  ctx.steps = { ...(ctx.steps || {}), [stepId]: { output } };
  run.context = ctx;
  await db.query('UPDATE recipe_runs SET context = $2, updated_at = now() WHERE id = $1', [run.id, JSON.stringify(ctx)]);
}

function resolveNextStepId(step, outcome, steps) {
  if (!step) return null;
  if (step.next && typeof step.next === 'object') {
    if (step.next[outcome] !== undefined) return step.next[outcome];
    if ((outcome === 'onTimeout' || outcome === 'onExpired') && step.next.onFailure !== undefined) {
      return step.next.onFailure;
    }
    if (outcome === 'onSuccess' && step.config?.end !== true) {
      const idx = steps.findIndex((s) => s.id === step.id);
      return idx >= 0 && idx + 1 < steps.length ? steps[idx + 1].id : null;
    }
    return null;
  }
  if (outcome === 'onSuccess') {
    if (typeof step.next === 'string') return step.next;
    if (step.next === null || step.config?.end === true) return null;
    const idx = steps.findIndex((s) => s.id === step.id);
    return idx >= 0 && idx + 1 < steps.length ? steps[idx + 1].id : null;
  }
  return null;
}

async function enqueueStep(db, run, step, { now = new Date() } = {}) {
  if (!step) {
    await db.query(
      `UPDATE recipe_runs SET status = 'completed', current_step_id = NULL, finished_at = $2, updated_at = $2 WHERE id = $1`,
      [run.id, now.toISOString()],
    );
    await writeRecipeAudit(db, {
      runId: run.id,
      actor: 'engine',
      type: 'run.completed',
      detail: {},
    });
    return null;
  }
  const srId = newId();
  await db.query(
    `INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, idempotency_key)
     VALUES ($1, $2, $3, 'pending', 1, $4)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [srId, run.id, step.id, `${run.id}:${step.id}:1:root`],
  );
  await db.query(
    `UPDATE recipe_runs SET status = 'running', current_step_id = $2, updated_at = $3 WHERE id = $1`,
    [run.id, step.id, now.toISOString()],
  );
  return srId;
}

async function maybeFinishFanOutParent(db, parentStepRunId, { now = new Date() } = {}) {
  const siblings = (await db.query(
    'SELECT * FROM recipe_step_runs WHERE parent_step_run_id = $1 ORDER BY item_index ASC NULLS FIRST',
    [parentStepRunId],
  )).rows;
  if (!siblings.length) return;
  const allDone = siblings.every((s) => ['succeeded', 'failed', 'skipped'].includes(s.status));
  if (!allDone) return;

  const parent = (await db.query('SELECT * FROM recipe_step_runs WHERE id = $1', [parentStepRunId])).rows[0];
  if (!parent || parent.status !== 'waiting') return;

  const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [parent.run_id])).rows[0];
  if (!run || ['cancelled', 'expired', 'completed', 'failed'].includes(run.status)) return;

  const items = siblings.map((s) => ({
    ...(s.output || {}),
    item: s.item_value,
    status: s.status,
  }));
  const threads = items
    .filter((o) => o.threadId)
    .map((o) => ({ threadId: o.threadId, mailbox: o.mailbox, to: o.to, item: o.item }));
  const output = { items, threads, count: items.length };

  await db.query(
    `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, finished_at = $3, updated_at = $3 WHERE id = $1`,
    [parent.id, JSON.stringify(output), now.toISOString()],
  );
  await updateRunContextStep(db, run, parent.step_id, output);

  const recipe = await getRunVersionSnapshot(db, run);
  const steps = recipe.steps || [];
  const step = steps.find((s) => s.id === parent.step_id);
  const nextId = step ? resolveNextStepId(step, 'onSuccess', steps) : null;
  const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
  await enqueueStep(db, run, nextStep, { now });
}

async function triggerPostCallApproval(db, run, sr, output, reasons, { providers, baseUrl, now }) {
  const title = `Review call outcome (${sr.step_id})`;
  const summary = `${reasons.join(' ')} Summary: ${output.summary || ''}`.trim();
  const approval = await createApproval(
    db,
    {
      kind: 'call',
      title,
      summary,
      payload: { runId: run.id, stepRunId: sr.id, stepId: sr.step_id, callOutput: output, reasons },
      record_type: 'recipe_run',
      record_id: run.id,
      executor: 'nectaros',
      expiresInHours: 24,
      dedupe_key: `post-call-approval:${sr.id}`,
    },
    { actor: 'engine' },
  );
  const links = await createSignedApprovalLinks(db, approval.id, {
    choices: ['approve', 'reject'],
    expiresHours: 24,
    baseUrl,
  });
  await providers.notify.push({
    title,
    message: summary,
    priority: 'high',
    actions: links.links,
    runId: run.id,
    stepRunId: sr.id,
  });
  await db.query(
    `UPDATE recipe_step_runs SET status = 'waiting', waiting_for = $2, output = $3, wake_at = NULL, updated_at = $4 WHERE id = $1`,
    [sr.id, JSON.stringify({ approvalId: approval.id, postCallApproval: true }), JSON.stringify(output), now.toISOString()],
  );
  await db.query(
    `UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1`,
    [run.id, now.toISOString()],
  );
  await writeRecipeAudit(db, {
    runId: run.id,
    stepRunId: sr.id,
    actor: 'safety',
    type: 'approval.post_call_required',
    detail: { approvalId: approval.id, reasons },
  });
}

// --- Step Execution (all 12 step types) ---

async function executeStep(db, run, sr, step, { providers, now, baseUrl }) {
  const ctx = {
    ...(run.context || {}),
    inputs: run.inputs || {},
    item: sr.item_value || null,
    run: { id: run.id, dryRun: run.dry_run, limits: run.limits },
    now: now.toISOString(),
  };

  // Fan-out if config.forEach is defined on a root step run
  const rawConfig = step.config || {};
  if (rawConfig.forEach && sr.item_index === null) {
    const rawItems = resolveTemplates(rawConfig.forEach, ctx);
    const items = Array.isArray(rawItems) ? rawItems : (rawItems ? [rawItems] : []);
    if (!items.length) {
      return { status: 'succeeded', output: { items: [], threads: [], count: 0 } };
    }
    for (let i = 0; i < items.length; i += 1) {
      await db.query(
        `INSERT INTO recipe_step_runs (id, run_id, step_id, parent_step_run_id, item_index, item_value, status, attempt, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', 1, $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [newId(), run.id, step.id, sr.id, i, JSON.stringify(items[i]), `${run.id}:${step.id}:1:${i}`],
      );
    }
    return {
      status: 'waiting',
      waitingFor: { fanOut: true, total: items.length },
      wakeAt: null,
    };
  }

  const cfg = resolveTemplates(rawConfig, ctx);
  await db.query(
    'UPDATE recipe_step_runs SET resolved_config = $2, updated_at = now() WHERE id = $1',
    [sr.id, JSON.stringify(cfg)],
  );

  switch (step.type) {
    case 'research.find': {
      const count = Math.max(1, Math.min(20, Number(cfg.count) || 3));
      const trade = String(cfg.trade || '').trim();
      const query = String(cfg.query || trade || '').trim();
      const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 2);

      const { rows: allContacts } = await db.query(
        'SELECT * FROM contacts WHERE deleted_at IS NULL AND do_not_call = false ORDER BY core_team DESC, name ASC',
      );
      const matched = allContacts.filter((c) => {
        const hay = `${c.name} ${c.company || ''} ${c.kind || ''} ${(c.trades || []).join(' ')} ${(c.tags || []).join(' ')} ${c.notes || ''}`.toLowerCase();
        if (trade && (c.trades || []).some((t) => t.toLowerCase().includes(trade.toLowerCase()))) return true;
        return terms.some((term) => hay.includes(term));
      });

      const items = matched.slice(0, count).map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company || c.name,
        email: c.email || null,
        phone: c.phone || null,
        trades: c.trades || [],
        sample: false,
      }));

      if (items.length < count && run.dry_run) {
        const label = trade || query || 'Supplier';
        const capLabel = label.charAt(0).toUpperCase() + label.slice(1);
        for (let idx = items.length + 1; idx <= count; idx += 1) {
          items.push({
            id: `sample-${step.id}-${idx}`,
            name: `Sample ${capLabel} ${idx} Ltd`,
            company: `Sample ${capLabel} ${idx} Ltd`,
            email: `sample.${idx}@sample.local`,
            phone: `+44770090010${idx}`,
            trades: trade ? [trade] : [],
            sample: true,
          });
        }
      }
      return { status: 'succeeded', output: { items, count: items.length } };
    }

    case 'email.send':
    case 'sms.send': {
      let channel = step.type === 'sms.send' ? 'sms' : 'email';
      if (cfg.channel === 'auto') {
        const contactObj = cfg.contact && typeof cfg.contact === 'object'
          ? cfg.contact
          : { email: cfg.to || sr.item_value?.email, phone: cfg.phone || sr.item_value?.phone };
        channel = chooseAutoChannel(contactObj, { allowTime: true });
      }

      if (channel === 'call') {
        const phone = cfg.phone || cfg.to || sr.item_value?.phone;
        const gate = await checkSafetyGate(db, {
          run,
          step: sr,
          action: 'call.place',
          recipient: phone,
          contact: cfg.contact || null,
          now,
          dryRun: run.dry_run,
        });
        if (!gate.allowed) {
          if (gate.code === 'outside_call_hours' && gate.deferUntil) {
            return { status: 'deferred', wakeAt: gate.deferUntil, error: gate.reason };
          }
          throw new SafetyBlockError(gate.code, gate.reason);
        }
        const disclosure = buildDisclosure(providers.ownerName);
        const callRes = await providers.calls.placeCall({
          to: phone,
          contactName: cfg.contact?.name || sr.item_value?.name,
          disclosure,
          brief: cfg.body || cfg.message,
          limits: run.limits,
          ownerName: providers.ownerName,
          scenario: run.mock_scenario || 'quote_given',
          runId: run.id,
          stepRunId: sr.id,
          idempotencyKey: sr.idempotency_key,
        });
        if (callRes.immediateResult) {
          const saved = await processCallEvent(db, {
            ...callRes.immediateResult,
            runId: run.id,
            stepRunId: sr.id,
            contactId: gate.contact?.id || null,
            propertyId: run.property_id,
          }, { providers, now });
          const output = { channel: 'call', callId: saved.id, summary: saved.summary, ...(saved.extracted || {}) };
          const latestRun = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
          if (latestRun?.status === 'cancelled') {
            return { status: 'cancelled_by_dnc', output };
          }
          const commitCheck = checkPostCallCommitment(run, saved.extracted);
          if (commitCheck.needsApproval) {
            await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers, baseUrl, now });
            return { status: 'post_call_approval', output };
          }
          return { status: 'succeeded', output };
        }
        return {
          status: 'waiting',
          waitingFor: { eventKind: 'call.completed', providerCallId: callRes.providerCallId },
          wakeAt: new Date(now.getTime() + ((run.limits?.maxCallMinutes || 8) + 5) * 60000).toISOString(),
        };
      }

      if (channel === 'sms') {
        const toPhone = cfg.to || cfg.phone || sr.item_value?.phone;
        const gate = await checkSafetyGate(db, {
          run,
          step: sr,
          action: 'sms.send',
          recipient: toPhone,
          contact: cfg.contact || null,
          now,
          dryRun: run.dry_run,
        });
        if (!gate.allowed) throw new SafetyBlockError(gate.code, gate.reason);
        const smsRes = await providers.sms.sendSms({
          to: toPhone,
          body: cfg.body || cfg.message || '',
          idempotencyKey: sr.idempotency_key,
          runId: run.id,
          stepRunId: sr.id,
        });
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: sr.id,
          actor: 'engine',
          type: 'sms.sent',
          detail: { to: toPhone, messageId: smsRes.messageId },
        });
        return { status: 'succeeded', output: { ...smsRes, channel: 'sms' } };
      }

      const toEmail = cfg.to || sr.item_value?.email;
      const gate = await checkSafetyGate(db, {
        run,
        step: sr,
        action: 'email.send',
        recipient: toEmail,
        contact: cfg.contact || null,
        now,
        dryRun: run.dry_run,
      });
      if (!gate.allowed) throw new SafetyBlockError(gate.code, gate.reason);

      const emailRes = await providers.email.send({
        runId: run.id,
        stepRunId: sr.id,
        account: cfg.account || 'personal',
        to: toEmail,
        subject: cfg.subject || 'Update',
        body: cfg.body || cfg.message || '',
        idempotencyKey: sr.idempotency_key,
      });
      if (emailRes.queuedApprovalId) {
        const delivery = (await db.query('SELECT status,result FROM approvals WHERE id=$1',[emailRes.queuedApprovalId])).rows[0];
        if (['approved','pending'].includes(delivery?.status)) {
          return {status:'deferred',wakeAt:new Date(now.getTime()+60000).toISOString(),error:'Awaiting Hermes delivery receipt'};
        }
        if (delivery?.status !== 'done') throw Object.assign(new Error('Hermes did not send this email.'),{noRetry:true});
        emailRes.mailbox = String(delivery.result?.mailbox || '').trim().toLowerCase() || undefined;
        emailRes.messageId = delivery.result?.rfcMessageId || delivery.result?.messageId || emailRes.messageId;
        emailRes.threadId = delivery.result?.threadId || emailRes.threadId;
      }
      if (!run.dry_run && emailRes.provider === 'hermes' && !emailRes.queuedApprovalId) {
        await recordDelivery(db,emailRes,{runId:run.id,to:emailRes.to,subject:emailRes.subject,body:cfg.body || cfg.message || ''},'engine');
      }
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'email.sent',
        detail: { to: emailRes.to, threadId: emailRes.threadId, messageId: emailRes.messageId },
      });
      return { status: 'succeeded', output: { ...emailRes, channel: 'email' } };
    }

    case 'call.place': {
      const toPhone = cfg.to || sr.item_value?.phone;
      const contactId = cfg.contactId || sr.item_value?.id || null;
      let contact = null;
      if (contactId && !String(contactId).startsWith('sample-')) {
        contact = (await db.query('SELECT * FROM contacts WHERE id = $1', [contactId])).rows[0] || null;
      }
      const gate = await checkSafetyGate(db, {
        run,
        step: sr,
        action: 'call.place',
        recipient: toPhone,
        contact,
        now,
        dryRun: run.dry_run,
      });
      if (!gate.allowed) {
        if (gate.code === 'outside_call_hours' && gate.deferUntil) {
          return { status: 'deferred', wakeAt: gate.deferUntil, error: gate.reason };
        }
        throw new SafetyBlockError(gate.code, gate.reason);
      }

      const disclosure = buildDisclosure(providers.ownerName);
      const callRes = await providers.calls.placeCall({
        to: toPhone,
        contactName: cfg.contactName || sr.item_value?.name || gate.contact?.name,
        disclosure,
        brief: cfg.brief || cfg.goal || '',
        limits: run.limits,
        ownerName: providers.ownerName,
        scenario: cfg.scenario || run.mock_scenario || 'quote_given',
        runId: run.id,
        stepRunId: sr.id,
        idempotencyKey: sr.idempotency_key,
      });

      if (callRes.immediateResult) {
        const saved = await processCallEvent(db, {
          ...callRes.immediateResult,
          runId: run.id,
          stepRunId: sr.id,
          contactId: gate.contact?.id || null,
          propertyId: run.property_id,
        }, { providers, now });
        const output = {
          callId: saved.id,
          providerCallId: saved.provider_call_id,
          status: saved.status,
          summary: saved.summary,
          ...(saved.extracted || {}),
        };

        // Re-check if DNC cancelled the run during processCallEvent
        const latestRun = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
        if (latestRun?.status === 'cancelled') {
          return { status: 'cancelled_by_dnc', output };
        }

        const commitCheck = checkPostCallCommitment(run, saved.extracted);
        if (commitCheck.needsApproval) {
          await triggerPostCallApproval(db, run, sr, output, commitCheck.reasons, { providers, baseUrl, now });
          return { status: 'post_call_approval', output };
        }
        return { status: 'succeeded', output };
      }

      return {
        status: 'waiting',
        waitingFor: { eventKind: 'call.completed', providerCallId: callRes.providerCallId },
        wakeAt: new Date(now.getTime() + ((run.limits?.maxCallMinutes || 8) + 5) * 60000).toISOString(),
      };
    }

    case 'wait.duration': {
      let wakeAtMs = null;
      if (cfg.until) {
        const parsed = Date.parse(String(cfg.until));
        if (Number.isFinite(parsed)) {
          wakeAtMs = parsed + (Number(cfg.offsetDays) || 0) * 86400000;
        }
      }
      if (wakeAtMs == null) {
        if (cfg.days != null) wakeAtMs = now.getTime() + Number(cfg.days) * 86400000;
        else if (cfg.hours != null) wakeAtMs = now.getTime() + Number(cfg.hours) * 3600000;
        else if (cfg.minutes != null) wakeAtMs = now.getTime() + Number(cfg.minutes) * 60000;
        else wakeAtMs = now.getTime() + Number(cfg.fallbackDays || 1) * 86400000;
      }
      const wakeAt = new Date(Math.max(now.getTime(), wakeAtMs)).toISOString();
      return {
        status: 'waiting',
        waitingFor: { timer: true },
        wakeAt,
      };
    }

    case 'wait.event': {
      const eventKind = cfg.kind || 'email.reply';
      const timeoutMs = cfg.timeout
        ? parseDurationMs(cfg.timeout)
        : (Number(cfg.timeoutDays) ? Number(cfg.timeoutDays) * 86400000 : Number(cfg.timeoutHours || 24) * 3600000);
      const wakeAt = new Date(now.getTime() + timeoutMs).toISOString();

      let expectedThreads = [];
      let threadIds = [];
      const source = cfg.matchThreadsFrom || (eventKind === 'email.reply'
        ? Object.keys(ctx.steps || {}).reverse().find(k => ctx.steps[k]?.output?.threadId) : null);
      if (source && cfg.matchThreadsFrom && run.inputs && !run.dry_run) {
        const sent = ctx.steps?.[source]?.output;
        if (sent?.provider==='hermes' && sent.threadId?.startsWith('hermes-thread-') && sent.messageId?.endsWith('@nectaros.local>'))
          throw new SafetyBlockError('missing_receipt','No mail tracking ID returned. Check the original message before following up.');
      }
      if (source) {
        const srcOut = ctx.steps?.[source]?.output;
        if (Array.isArray(srcOut?.threads)) {
          expectedThreads = srcOut.threads;
          threadIds = expectedThreads.map((t) => t.threadId).filter(Boolean);
        } else if (Array.isArray(srcOut?.items)) {
          expectedThreads = srcOut.items.filter((i) => i.threadId).map((i) => ({ threadId: i.threadId, mailbox: i.mailbox, to: i.to, item: i.item }));
          threadIds = expectedThreads.map((t) => t.threadId);
        } else if (srcOut?.threadId) {
          expectedThreads = [{ threadId: srcOut.threadId, mailbox: srcOut.mailbox, to: srcOut.to, item: null }];
          threadIds = [srcOut.threadId];
        }
      }

      return {
        status: 'waiting',
        waitingFor: {
          eventKind,
          all: Boolean(cfg.all),
          requireThread: Boolean(source),
          threadIds,
          expectedThreads,
          matchedReplies: [],
        },
        wakeAt,
      };
    }

    case 'branch': {
      const rules = Array.isArray(rawConfig.rules) ? rawConfig.rules : [];
      for (const rule of rules) {
        const cond = rule.when ?? rule.if ?? rule.condition;
        if (evaluateCondition(cond, ctx)) {
          const target = rule.goto ?? rule.next ?? rule.target ?? null;
          return {
            status: 'succeeded',
            output: { matched: cond, goto: target },
            overrideNextStepId: target,
          };
        }
      }
      const elseTarget = rawConfig.else !== undefined ? rawConfig.else : step.next;
      return {
        status: 'succeeded',
        output: { matched: 'else', goto: elseTarget ?? null },
        overrideNextStepId: elseTarget ?? null,
      };
    }

    case 'approval.ask': {
      const title = cfg.title || step.name || 'Approval required';
      const summary = cfg.summary || '';
      const expiresInHours = Number(cfg.expiresInHours || 24);
      let options = null;
      if (rawConfig.choicesFrom) {
        const resolvedOpts = getByPath(ctx, rawConfig.choicesFrom);
        if (Array.isArray(resolvedOpts) && resolvedOpts.length) {
          options = resolvedOpts;
        }
      } else if (Array.isArray(cfg.options) && cfg.options.length) {
        options = cfg.options;
      }

      const approval = await createApproval(
        db,
        {
          kind: 'recipe',
          title,
          summary,
          payload: { runId: run.id, stepRunId: sr.id, stepId: sr.step_id, options },
          record_type: 'recipe_run',
          record_id: run.id,
          executor: 'nectaros',
          expiresInHours,
          dedupe_key: `recipe-approval:${sr.id}`,
        },
        { actor: 'engine' },
      );

      const choices = options?.length ? [...options, 'reject'] : ['approve', 'reject'];
      const links = await createSignedApprovalLinks(db, approval.id, {
        choices,
        expiresHours: expiresInHours,
        baseUrl,
      });

      await providers.notify.push({
        title,
        message: summary || `Approval needed for ${run.id}`,
        priority: 'high',
        actions: links.links,
        runId: run.id,
        stepRunId: sr.id,
      });

      await db.query(
        `UPDATE recipe_runs SET status = 'awaiting_approval', updated_at = $2 WHERE id = $1`,
        [run.id, now.toISOString()],
      );
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'approval.requested',
        detail: { approvalId: approval.id, title, linksCount: links.links.length },
      });

      return {
        status: 'waiting',
        waitingFor: { approvalId: approval.id, options },
        wakeAt: null,
        pauseRunTransition: true,
      };
    }

    case 'ai.decide': {
      const result = await providers.llm.decide({
        prompt: cfg.prompt || step.name,
        context: ctx,
        options: cfg.options || null,
        schema: cfg.schema || null,
      });
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'ai',
        type: 'ai.decided',
        detail: { stepId: sr.step_id, summary: result?.summary || null },
      });
      return { status: 'succeeded', output: result };
    }

    case 'calendar.add': {
      const calendar = cfg.calendar === 'work' ? 'work' : 'personal';
      const tentative = cfg.tentative !== false;
      const startAt = cfg.startAt && Number.isFinite(Date.parse(String(cfg.startAt)))
        ? new Date(cfg.startAt).toISOString()
        : null;
      const endAt = cfg.endAt && Number.isFinite(Date.parse(String(cfg.endAt)))
        ? new Date(cfg.endAt).toISOString()
        : null;

      if (cfg.updateFromStep && ctx.steps?.[cfg.updateFromStep]?.output?.eventId) {
        const existingEventId = ctx.steps[cfg.updateFromStep].output.eventId;
        const { rows } = await db.query(
          `UPDATE recipe_calendar_events
           SET title = COALESCE($2, title), tentative = $3, confirmed_at = CASE WHEN $3 = false THEN $4 ELSE NULL END, updated_at = $4
           WHERE id = $1 AND run_id=$5 AND sync_approved_at IS NULL RETURNING *`,
          [existingEventId, cfg.title || null, tentative, now.toISOString(),run.id],
        );
        return { status: 'succeeded', output: { eventId: existingEventId, event: rows[0] || null, tentative } };
      }

      const eventId = newId();
      const { rows } = await db.query(
        `INSERT INTO recipe_calendar_events (id, run_id, property_id, calendar, title, start_at, end_at, tentative, confirmed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          eventId,
          run.id,
          run.property_id || null,
          calendar,
          cfg.title || step.name || 'Recipe event',
          startAt,
          endAt,
          tentative,
          tentative ? null : now.toISOString(),
        ],
      );
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'calendar.added',
        detail: { eventId, calendar, tentative, title: rows[0].title },
      });
      return { status: 'succeeded', output: { eventId, event: rows[0], tentative } };
    }

    case 'notify': {
      const res = await providers.notify.push({
        title: cfg.title || step.name || 'Recipe notification',
        message: cfg.message || '',
        priority: cfg.priority || 'default',
        runId: run.id,
        stepRunId: sr.id,
      });
      return { status: 'succeeded', output: res };
    }

    case 'log': {
      const text = cfg.text || step.name || 'Workflow logged';
      const entryType = cfg.entryType || 'note';
      let logEntryId = null;
      if (run.property_id) {
        logEntryId = newId();
        await db.query(
          `INSERT INTO property_log_entries (id, property_id, run_id, entry_type, text, created_by)
           VALUES ($1, $2, $3, $4, $5, 'engine')`,
          [logEntryId, run.property_id, run.id, entryType, text],
        );
      }
      await writeRecipeAudit(db, {
        runId: run.id,
        stepRunId: sr.id,
        actor: 'engine',
        type: 'property.logged',
        detail: { logEntryId, propertyId: run.property_id, entryType, text },
      });
      return { status: 'succeeded', output: { logged: true, logEntryId, text } };
    }

    default:
      throw new Error(`Unsupported step type: ${step.type}`);
  }
}

// --- Scheduler & Trigger Checks ---

function cronMatchesLondon(cronExpr, parts) {
  const fields = String(cronExpr || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields;
  const matchField = (field, val, isDow = false) => {
    if (field === '*') return true;
    return field.split(',').some((part) => {
      if (part.includes('/')) {
        const [, stepStr] = part.split('/');
        const step = Number(stepStr);
        return step > 0 && val % step === 0;
      }
      let num = Number(part);
      if (isDow && num === 0) num = 7;
      return num === val;
    });
  };
  return (
    matchField(minF, parts.minute)
    && matchField(hourF, parts.hour)
    && matchField(domF, parts.day)
    && matchField(monF, parts.month)
    && matchField(dowF, parts.weekday, true)
  );
}

// Use the same registers as Today and the calendar. The source is selected
// from a fixed set, never interpolated from a user-supplied table or column.
const registerQueries = {
  compliance: `SELECT id,property_id,rule_key AS item,NULL::text AS agent FROM compliance_items
    WHERE next_due=$1 AND status NOT IN ('not_needed','requested') AND NOT EXISTS (
      SELECT 1 FROM approvals a WHERE a.status IN ('pending','approved')
        AND (a.payload->'onDone'->'complianceRequested') ? compliance_items.id)`,
  tenancy: `SELECT id,property_id,'Tenancy' AS item,agent_contact_id AS agent FROM tenancies WHERE fixed_term_end=$1 AND status<>'ended'`,
  loan: `SELECT id,property_id,lender AS item,NULL::text AS agent FROM loans WHERE fixed_until=$1`,
  insurance: `SELECT id,property_id,insurer AS item,NULL::text AS agent FROM insurance_policies WHERE renews_on=$1`,
};

async function registerStarts(db,recipe,date,now) {
  const {source,contactId,builder} = recipe.trigger;
  if (builder !== 'sequence' || !Object.hasOwn(registerQueries,source)) return 0;
  if (['loan','insurance'].includes(source) && !contactId) return 0;
  const {rows} = await db.query(`SELECT d.*,p.name AS property,p.address,c.id AS contact,c.name,c.email,c.phone
    FROM (${registerQueries[source]}) d JOIN properties p ON p.id=d.property_id AND p.status<>'sold'
    LEFT JOIN contacts c ON c.id=coalesce($2::text,d.agent,p.letting_agent_id) AND c.deleted_at IS NULL`,[date,contactId || null]);
  let count=0;
  for (const row of rows) {
    const inputs = {name:row.name,email:row.email,phone:row.phone,contactId:row.contact,propertyId:row.property_id,
      recordType:source,recordId:row.id,record_address:row.address || row.property,record_due:date,record_item:row.item};
    const problem = sequenceProblem(recipe,inputs);
    if (problem) {
      const reasonKey = ['missing',recipe.id,source,row.id,date].join(':');
      await db.transaction(async tx => {
        const logged = await tx.query(`INSERT INTO recipe_idempotency (key,provider,response)
          VALUES ($1,'scheduler','{}') ON CONFLICT DO NOTHING RETURNING key`,[reasonKey]);
        if (logged.rows.length) await writeRecipeAudit(tx,{actor:'scheduler',type:'trigger.missing_input',
          detail:{recipeId:recipe.id,propertyId:row.property_id,itemId:row.id,date,problem}});
      });
      continue;
    }
    const key = ['trigger',recipe.id,source,row.id,date].join(':');
    const started = await db.transaction(async tx=>{
      const result = await tx.query(`INSERT INTO recipe_idempotency (key,provider,response)
        VALUES ($1,'scheduler',$2) ON CONFLICT DO NOTHING RETURNING key`,[key,JSON.stringify({firedAt:now.toISOString()})]);
      if (!result.rows.length) return false;
      await startRun(tx, recipe.id, {actor:'scheduler',inputs,now});
      return true;
    });
    if (started) count++;
  }
  return count;
}

async function checkTriggers(db, { now = new Date() } = {}) {
  const { rows: recipes } = await db.query(
    `SELECT * FROM recipes WHERE enabled = true AND trigger->>'kind' IN ('schedule', 'relativeDate')`,
  );
  const lp = londonParts(now);
  let triggered = 0;

  for (const recipe of recipes) {
    // Example recipes contain fictional contacts and must never start live on a timer.
    if (recipe.is_example) continue;
    const trig = recipe.trigger || {};
    if (trig.kind === 'schedule' && trig.cron) {
      if (!cronMatchesLondon(trig.cron, lp)) continue;
      const key = `trigger:${recipe.id}:${lp.dateStr}:${lp.hour}:${lp.minute}`;
      const existing = (await db.query('SELECT key FROM recipe_idempotency WHERE key = $1', [key])).rows[0];
      if (existing) continue;
      await db.query(
        'INSERT INTO recipe_idempotency (key, provider, response) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING',
        [key, 'scheduler', JSON.stringify({ firedAt: now.toISOString() })],
      );
      await startRun(db, recipe.id, { actor: 'scheduler', now });
      triggered += 1;
    } else if (trig.kind === 'relativeDate') {
      const offsetDays = Number(trig.offsetDays ?? 0);
      const targetDate = new Date(Date.parse(`${lp.dateStr}T00:00:00Z`) - offsetDays * 86400000)
        .toISOString()
        .slice(0, 10);
      if (trig.source) {
        triggered += await registerStarts(db,recipe,targetDate,now);
        continue;
      }
      const field = trig.field || 'dueDate';
      const { rows: props } = await db.query(
        `SELECT id, custom FROM properties WHERE custom->>$1 = $2`,
        [field, targetDate],
      );
      for (const prop of props) {
        const key = `trigger:${recipe.id}:${prop.id}:${targetDate}`;
        const existing = (await db.query('SELECT key FROM recipe_idempotency WHERE key = $1', [key])).rows[0];
        if (existing) continue;
        await db.query(
          'INSERT INTO recipe_idempotency (key, provider, response) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING',
          [key, 'scheduler', JSON.stringify({ firedAt: now.toISOString(), propertyId: prop.id })],
        );
        await startRun(db, recipe.id, {
          propertyId: prop.id,
          inputs: { propertyId: prop.id, [field]: targetDate },
          actor: 'scheduler',
          now,
        });
        triggered += 1;
      }
    }
  }
  return triggered;
}

export async function tickScheduler(
  db,
  { providers = null, notify = null, now = new Date(), baseUrl = '', logger = null, onlyRunId = null, maxSteps = 50, checkCronTriggers = true } = {},
) {
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const stats = { expiredRuns: 0, expiredApprovals: 0, triggeredRuns: 0, processedSteps: 0 };

  // 1. Expire old runs
  const expiredRuns = (await db.query(
    `UPDATE recipe_runs SET status = 'expired', finished_at = $1, updated_at = $1
     WHERE status IN ('running', 'waiting', 'awaiting_approval') AND expires_at IS NOT NULL AND expires_at <= $1 AND ($2::text IS NULL OR id::text = $2)
     RETURNING id`,
    [nowIso, onlyRunId],
  )).rows;
  for (const er of expiredRuns) {
    await db.query(
      `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2
       WHERE run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
      [er.id, nowIso],
    );
    await writeRecipeAudit(db, { runId: er.id, actor: 'scheduler', type: 'run.expired', detail: {} });
    stats.expiredRuns += 1;
  }

  // 2. Expire old recipe approvals and route via onExpired
  const expiredApprovals = (await db.query(
    `UPDATE approvals SET status = 'expired', updated_at = $1
     WHERE record_type = 'recipe_run' AND status = 'pending' AND expires_at IS NOT NULL AND expires_at <= $1 AND ($2::text IS NULL OR record_id::text = $2)
     RETURNING *`,
    [nowIso, onlyRunId],
  )).rows;
  for (const app of expiredApprovals) {
    await onRecipeApprovalDecided(db, app, { now, actor: 'scheduler' });
    stats.expiredApprovals += 1;
  }

  // Match replies already imported by Hermes/n8n, including ones arriving before
  // the wait was installed. Legacy receipts without a mailbox still require the original sender.
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const { rows } = await db.query(`
      SELECT DISTINCT ON (sr.id,e.thread_ref) sr.run_id, e.id, e.thread_ref, e.from_address, e.mailbox,
        e.subject, left(e.body_text, 12000) AS body
      FROM recipe_step_runs sr JOIN recipe_runs r ON r.id=sr.run_id
      CROSS JOIN LATERAL jsonb_array_elements(sr.waiting_for->'expectedThreads') t
      JOIN emails e ON e.thread_ref=t->>'threadId' AND e.direction='in'
      WHERE sr.status='waiting' AND sr.waiting_for->>'eventKind'='email.reply'
        AND NOT r.dry_run AND r.status IN ('waiting','running')
        AND e.received_at >= r.started_at AND e.received_at <= $1
        AND e.reply_kind IS NULL
        AND CASE WHEN nullif(t->>'mailbox','') IS NOT NULL THEN lower(e.mailbox)=t->>'mailbox'
          ELSE lower(e.from_address) IN (SELECT lower(value) FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(t->'to')='array' THEN t->'to' ELSE jsonb_build_array(t->>'to') END)) END
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(sr.waiting_for->'matchedReplies') m
          WHERE m->>'threadId'=e.thread_ref)
      ORDER BY sr.id,e.thread_ref,e.received_at DESC`, [nowIso]);
    for (const e of rows) {
      await handleInboundEvent(db, 'email.reply', { runId:e.run_id, threadId:e.thread_ref,
        from:e.from_address, mailbox:e.mailbox, emailId:e.id, subject:e.subject, body:e.body }, {now});
    }
  }

  // Recover reports received while the call step was still being saved or paused.
  if (checkCronTriggers && !onlyRunId && !providers?.dryRun) {
    const reports = await db.query(`SELECT c.* FROM recipe_step_runs s
      JOIN recipe_runs r ON r.id=s.run_id
      JOIN call_records c ON c.provider='vapi' AND c.provider_call_id=s.waiting_for->>'providerCallId'
      WHERE s.status='waiting' AND r.status IN ('running','waiting') AND NOT r.dry_run`);
    for (const report of reports.rows) await handleCallStepWake(db,report,{providers,now,baseUrl});
  }

  // 3. Evaluate scheduled / relativeDate triggers
  if (checkCronTriggers) {
    stats.triggeredRuns = await checkTriggers(db, { now });
  }

  // 4. Process due step runs using transaction-safe leasing
  const leaseUntil = new Date(new Date(nowIso).getTime() + 60000).toISOString();
  for (let i = 0; i < maxSteps; i += 1) {
    const leased = await db.transaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT * FROM recipe_step_runs
         WHERE ($2::text IS NULL OR run_id = $2)
           AND run_id IN (SELECT id FROM recipe_runs WHERE status IN ('running', 'waiting') AND (NOT $3::boolean OR dry_run))
           AND (
             (status = 'pending' AND (wake_at IS NULL OR wake_at <= $1))
             OR
             (status = 'waiting' AND wake_at IS NOT NULL AND wake_at <= $1)
           )
           AND (lease_until IS NULL OR lease_until <= $1)
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [nowIso, onlyRunId, Boolean(providers?.dryRun)],
      );
      if (!rows[0]) return null;
      const sr = rows[0];
      const { rows: updated } = await tx.query(
        `UPDATE recipe_step_runs
         SET lease_until = $2, started_at = COALESCE(started_at, $3), updated_at = $3
         WHERE id = $1 RETURNING *`,
        [sr.id, leaseUntil, nowIso],
      );
      return updated[0];
    });

    if (!leased) break;
    stats.processedSteps += 1;

    const run = (await db.query('SELECT * FROM recipe_runs WHERE id = $1', [leased.run_id])).rows[0];
    if (!run || ['paused', 'cancelled', 'expired', 'completed', 'failed'].includes(run.status)) {
      await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
      continue;
    }

    try {
      // Handle waking timers (wait.duration / wait.event timeout / async call timeout)
      if (leased.status === 'waiting') {
        const wf = leased.waiting_for || {};
        if (wf.timer) {
          const out = { waitedUntil: leased.wake_at };
          await completeWaitingEventStep(db, leased, out, { now: new Date(nowIso) });
        } else if (wf.eventKind === 'call.completed') {
          const out = { status: 'no_answer', timedOut: true, summary: 'Call timed out awaiting completion report.' };
          await completeWaitingEventStep(db, leased, out, { now: new Date(nowIso) });
        } else if (wf.eventKind) {
          const replies = Array.isArray(wf.matchedReplies) ? wf.matchedReplies : [];
          const expected = Array.isArray(wf.expectedThreads) ? wf.expectedThreads : [];
          const matchedIds = new Set(replies.map((r) => r.threadId).filter(Boolean));
          const noReply = expected
            .filter((t) => !matchedIds.has(t.threadId))
            .map((t) => t.item || { email: Array.isArray(t.to) ? t.to[0] : t.to });
          await completeWaitingEventStep(db, leased, { which: 'timeout', replies, noReply }, { now: new Date(nowIso) });
        }
        await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
        continue;
      }

      // Execute pending step
      const recipe = await getRunVersionSnapshot(db, run);
      const steps = recipe.steps || [];
      const step = steps.find((s) => s.id === leased.step_id);
      if (!step) throw new Error(`Step "${leased.step_id}" not found in recipe snapshot`);

      const stepProviders = (providers && Boolean(providers.dryRun) === run.dry_run) ? providers : await createProviders({ db, dryRun: run.dry_run, webhookBaseUrl: baseUrl });
      if (notify && stepProviders.notify?.name === 'mock') {
        // Keep mock notify, callers can inspect audit events
      }

      const outcome = await executeStep(db, run, leased, step, {
        providers: stepProviders,
        now: new Date(nowIso),
        baseUrl,
      });

      if (outcome.status === 'cancelled_by_dnc' || outcome.status === 'post_call_approval') {
        await db.query('UPDATE recipe_step_runs SET lease_until = NULL WHERE id = $1', [leased.id]);
        continue;
      }

      if (outcome.status === 'deferred') {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'pending', wake_at = $2, error = $3, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, outcome.wakeAt, outcome.error || null, nowIso],
        );
        await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2 WHERE id = $1`, [run.id, nowIso]);
        continue;
      }

      if (outcome.status === 'waiting') {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'waiting', waiting_for = $2, wake_at = $3, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, JSON.stringify(outcome.waitingFor || {}), outcome.wakeAt || null, nowIso],
        );
        if (!outcome.pauseRunTransition) {
          await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2 WHERE id = $1`, [run.id, nowIso]);
        }
        continue;
      }

      // Succeeded
      await db.query(
        `UPDATE recipe_step_runs SET status = 'succeeded', output = $2, error = NULL, lease_until = NULL, finished_at = $3, updated_at = $3 WHERE id = $1`,
        [leased.id, JSON.stringify(outcome.output || {}), nowIso],
      );

      if (leased.parent_step_run_id) {
        await maybeFinishFanOutParent(db, leased.parent_step_run_id, { now: new Date(nowIso) });
      } else {
        await updateRunContextStep(db, run, leased.step_id, outcome.output || {});
        const nextId = outcome.overrideNextStepId !== undefined
          ? outcome.overrideNextStepId
          : resolveNextStepId(step, 'onSuccess', steps);
        const nextStep = nextId ? steps.find((s) => s.id === nextId) : null;
        await enqueueStep(db, run, nextStep, { now: new Date(nowIso) });
      }
    } catch (err) {
      if (err?.code === 'kill_switch') {
        const retryAt = new Date(new Date(nowIso).getTime() + 60000).toISOString();
        await db.query(
          `UPDATE recipe_step_runs SET status = 'pending', wake_at = $2, error = $3, lease_until = NULL, updated_at = $4 WHERE id = $1`,
          [leased.id, retryAt, err.message, nowIso],
        );
        await db.query(`UPDATE recipe_runs SET status = 'waiting', updated_at = $2 WHERE id = $1`, [run.id, nowIso]);
        continue;
      }
      if (logger?.error) logger.error(err, 'Recipe step failed');
      const isPermanent = Boolean(err?.isSafetyBlock || err?.noRetry);
      const attempt = Number(leased.attempt || 1);

      if (!isPermanent && attempt < RETRY_BACKOFF_MINUTES.length) {
        const delayMin = RETRY_BACKOFF_MINUTES[attempt - 1];
        const retryAt = new Date(new Date(nowIso).getTime() + delayMin * 60000).toISOString();
        await db.query(
          `UPDATE recipe_step_runs
           SET status = 'pending', attempt = $2, wake_at = $3, error = $4, lease_until = NULL, updated_at = $5
           WHERE id = $1`,
          [leased.id, attempt + 1, retryAt, err.message, nowIso],
        );
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: leased.id,
          actor: 'engine',
          type: 'step.retry_scheduled',
          detail: { stepId: leased.step_id, attempt: attempt + 1, retryAt, error: err.message },
        });
      } else {
        await db.query(
          `UPDATE recipe_step_runs SET status = 'failed', error = $2, lease_until = NULL, finished_at = $3, updated_at = $3 WHERE id = $1`,
          [leased.id, err.message, nowIso],
        );
        await writeRecipeAudit(db, {
          runId: run.id,
          stepRunId: leased.id,
          actor: 'engine',
          type: 'step.failed',
          detail: { stepId: leased.step_id, code: err.code || null, error: err.message },
        });

        if (leased.parent_step_run_id) {
          await maybeFinishFanOutParent(db, leased.parent_step_run_id, { now: new Date(nowIso) });
        } else {
          const recipe = await getRunVersionSnapshot(db, run);
          const steps = recipe.steps || [];
          const step = steps.find((s) => s.id === leased.step_id);
          const failNextId = step ? resolveNextStepId(step, 'onFailure', steps) : null;
          if (failNextId) {
            const nextStep = steps.find((s) => s.id === failNextId);
            await enqueueStep(db, run, nextStep, { now: new Date(nowIso) });
          } else {
            await db.query(
              `UPDATE recipe_runs SET status = 'failed', finished_at = $2, updated_at = $2 WHERE id = $1`,
              [run.id, nowIso],
            );
          }
        }
      }
    }
  }

  return stats;
}

export async function runDryRun(
  db,
  recipeId,
  {
    inputs = {},
    limits = {},
    mockScenario = 'quote_given',
    propertyId = null,
    actor = 'owner',
    now = new Date(),
    baseUrl = '',
    maxCycles = 25,
    advanceTimers = true,
  } = {},
) {
  const run = await startRun(db, recipeId, {
    inputs,
    limits,
    dryRun: true,
    mockScenario,
    propertyId,
    actor,
    now,
  });

  const providers = await createProviders({ db, dryRun: true, webhookBaseUrl: baseUrl });
  let simNow = now instanceof Date ? new Date(now.getTime()) : new Date(now);

  for (let cycle = 0; cycle < maxCycles; cycle += 1) {
    const res = await tickScheduler(db, {
      providers,
      onlyRunId: run.id,
      now: simNow,
      baseUrl,
      maxSteps: 50,
      checkCronTriggers: false,
    });

    const current = (await db.query('SELECT status FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
    if (!current || ['completed', 'failed', 'cancelled', 'expired', 'awaiting_approval'].includes(current.status)) {
      break;
    }

    if (res.processedSteps === 0) {
      if (!advanceTimers) break;
      const nextDue = (await db.query(
        `SELECT wake_at FROM recipe_step_runs
         WHERE run_id = $1 AND status IN ('pending', 'waiting') AND wake_at IS NOT NULL
         ORDER BY wake_at ASC LIMIT 1`,
        [run.id],
      )).rows[0];
      if (!nextDue?.wake_at) break;
      const nextTime = new Date(nextDue.wake_at);
      if (nextTime <= simNow) break;
      simNow = nextTime;
    }
  }

  return getRun(db, run.id);
}

export async function draftRecipeFromPrompt(db, prompt, { providers = null, askAi = null } = {}) {
  const prov = providers || await createProviders({ db, askAi, dryRun: true });
  const draft = await prov.llm.draftRecipe({ prompt });
  const validation = validateRecipe(draft);
  return { draft, validation };
}
