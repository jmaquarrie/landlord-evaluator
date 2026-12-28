// Unified Autopilot scheduler, autonomy tiers, undo-window approvals,
// and daily portfolio event emission.
import { calendarDay } from '../../../src/lib/calendar.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { latestSettings, setting } from './settings.js';
import { syncLicences } from './licences.js';
import { runChasers } from './chasers.js';
import { syncEntity, freeagentConfig } from './freeagent.js';
import { syncInvoicesToo } from './invoices.js';
import { emitRecipeEvent } from './recipes/engine.js';
import { rentSince } from './recipes/results.js';
import { certificateCounts, certificateWaits, letOnlyKeys, standsEmpty } from './certificates.js';
import { syncDirectCalendar, syncDirectGmail, googleDirectStatus } from './googleDirect.js';
import { decide } from './approvals.js';
import { advanceJobs } from './maintenance.js';
import { scanAgents } from './agentWatch.js';
import { warmRegions } from './rentalLaw.js';
import { publishEvent } from './events.js';

export const AUTOPILOT_KEY = 'autopilot';

export const DEFAULT_AUTOPILOT = {
  freeagentSyncEnabled: true,
  freeagentSyncHours: 6,
  chasersEnabled: false,
  chasersHourUk: 8,
  googleSyncEnabled: false,
  googleSyncMinutes: 10,
  autoPostCleanStatements: false,
  statementToleranceGbp: 1,
  autoFileCertificates: false,
  maintenanceAiFallback: true,
  maintenanceAutoApproveUnderGbp: 0,
  undoWindowMinutes: 20,
  tiers: {
    routineChasers: 'ask',
    repairFollowUps: 'ask',
    repairSmallQuotes: 'ask',
    recipeComms: 'ask',
  },
};

const TIER_ALLOWED = {
  routineChasers: new Set(['ask', 'undo', 'auto']),
  repairFollowUps: new Set(['ask', 'undo']),
  repairSmallQuotes: new Set(['ask', 'undo']),
  recipeComms: new Set(['ask']),
};

const clampInt = (val, min, max, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
};

export function normalizeAutopilotSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const rawTiers = r.tiers && typeof r.tiers === 'object' ? r.tiers : {};
  const tiers = {};
  for (const [k, allowed] of Object.entries(TIER_ALLOWED)) {
    const v = String(rawTiers[k] ?? DEFAULT_AUTOPILOT.tiers[k]);
    tiers[k] = allowed.has(v) ? v : 'ask';
  }
  return {
    freeagentSyncEnabled: r.freeagentSyncEnabled !== undefined ? Boolean(r.freeagentSyncEnabled) : DEFAULT_AUTOPILOT.freeagentSyncEnabled,
    freeagentSyncHours: clampInt(r.freeagentSyncHours, 1, 168, DEFAULT_AUTOPILOT.freeagentSyncHours),
    chasersEnabled: r.chasersEnabled !== undefined ? Boolean(r.chasersEnabled) : DEFAULT_AUTOPILOT.chasersEnabled,
    chasersHourUk: clampInt(r.chasersHourUk, 0, 23, DEFAULT_AUTOPILOT.chasersHourUk),
    googleSyncEnabled: r.googleSyncEnabled !== undefined ? Boolean(r.googleSyncEnabled) : DEFAULT_AUTOPILOT.googleSyncEnabled,
    googleSyncMinutes: clampInt(r.googleSyncMinutes, 2, 1440, DEFAULT_AUTOPILOT.googleSyncMinutes),
    autoPostCleanStatements: r.autoPostCleanStatements !== undefined ? Boolean(r.autoPostCleanStatements) : DEFAULT_AUTOPILOT.autoPostCleanStatements,
    statementToleranceGbp: Math.max(0, Math.min(500, Number(r.statementToleranceGbp ?? DEFAULT_AUTOPILOT.statementToleranceGbp) || 0)),
    autoFileCertificates: r.autoFileCertificates !== undefined ? Boolean(r.autoFileCertificates) : DEFAULT_AUTOPILOT.autoFileCertificates,
    maintenanceAiFallback: r.maintenanceAiFallback !== undefined ? Boolean(r.maintenanceAiFallback) : DEFAULT_AUTOPILOT.maintenanceAiFallback,
    maintenanceAutoApproveUnderGbp: Math.max(0, Math.min(5000, Number(r.maintenanceAutoApproveUnderGbp ?? 0) || 0)),
    undoWindowMinutes: clampInt(r.undoWindowMinutes, 5, 120, DEFAULT_AUTOPILOT.undoWindowMinutes),
    tiers,
  };
}

export async function getAutopilotSettings(db) {
  const saved = await setting(db, AUTOPILOT_KEY);
  return normalizeAutopilotSettings(saved || {});
}

export async function saveAutopilotSettings(db, patch, { actor = 'owner' } = {}) {
  const current = await getAutopilotSettings(db);
  const merged = {
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {}),
    tiers: { ...current.tiers, ...(patch?.tiers && typeof patch.tiers === 'object' ? patch.tiers : {}) },
  };
  if (patch?.tiers && typeof patch.tiers === 'object') {
    for (const [k, v] of Object.entries(patch.tiers)) {
      if (!TIER_ALLOWED[k]) throw badRequest(`Unknown autonomy category: ${k}`);
      if (!TIER_ALLOWED[k].has(v)) throw badRequest(`"${v}" is not allowed for ${k}`);
    }
  }
  const clean = normalizeAutopilotSettings(merged);
  await db.query(
    `INSERT INTO settings (key, effective_from, value, updated_at)
     VALUES ($1, CURRENT_DATE, $2, now())
     ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [AUTOPILOT_KEY, JSON.stringify(clean)],
  );
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: AUTOPILOT_KEY, before: current, after: clean });
  return clean;
}

/**
 * Determine how an approval in `category` should be handled.
 * Offers, legal notices, and unknown categories always return `'ask'`.
 */
export async function resolveAutonomyTier(db, category, { quoteAmount = null } = {}) {
  if (!category || !TIER_ALLOWED[category]) return { tier: 'ask', undoWindowMinutes: 20 };
  const cfg = await getAutopilotSettings(db);
  let tier = cfg.tiers?.[category] || 'ask';
  if (category === 'repairSmallQuotes') {
    const cap = Number(cfg.maintenanceAutoApproveUnderGbp) || 0;
    const amt = Number(quoteAmount);
    if (!(cap > 0 && Number.isFinite(amt) && amt > 0 && amt <= cap)) {
      tier = 'ask';
    }
  }
  return { tier, undoWindowMinutes: cfg.undoWindowMinutes };
}

export async function isKillSwitchOn(db) {
  const ks = await setting(db, 'recipe_kill_switch');
  return ks?.enabled === true;
}

export async function recordAutopilotRun(db, jobKey, { ok, summary = null, error = null } = {}) {
  await db.query(
    `INSERT INTO autopilot_runs (job_key, last_run_at, last_ok, last_summary, last_error, updated_at)
     VALUES ($1, now(), $2, $3, $4, now())
     ON CONFLICT (job_key) DO UPDATE SET
       last_run_at = now(), last_ok = EXCLUDED.last_ok,
       last_summary = EXCLUDED.last_summary, last_error = EXCLUDED.last_error, updated_at = now()`,
    [jobKey, Boolean(ok), summary ? String(summary).slice(0, 500) : null, error ? String(error).slice(0, 500) : null],
  );
}

export async function listAutopilotRuns(db) {
  const { rows } = await db.query('SELECT * FROM autopilot_runs ORDER BY job_key');
  return Object.fromEntries(rows.map((r) => [r.job_key, r]));
}

function londonHourAndDate(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? 0 : Number(parts.hour);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour };
}

/** Auto-approve pending undo-window approvals whose timer has expired. */
export async function processDueUndoApprovals(db, { now = new Date() } = {}) {
  if (await isKillSwitchOn(db)) {
    return { approved: 0, skipped: 'kill_switch' };
  }
  const { rows } = await db.query(
    `SELECT id FROM approvals
      WHERE status = 'pending'
        AND auto_approve_at IS NOT NULL
        AND auto_approve_at <= $1::timestamptz
      ORDER BY auto_approve_at ASC
      LIMIT 50`,
    [now.toISOString()],
  );
  let approved = 0;
  let errors = 0;
  for (const r of rows) {
    try {
      await decide(db, r.id, { decision: 'approve', note: 'Auto-approved after undo window' }, { actor: 'autopilot', isOwner: true });
      approved += 1;
    } catch {
      errors += 1;
    }
  }
  if (rows.length > 0) {
    await recordAutopilotRun(db, 'undo_approvals', {
      ok: errors === 0,
      summary: `Approved ${approved} undo-window item${approved === 1 ? '' : 's'}${errors ? `, ${errors} failed` : ''}.`,
    });
  }
  return { approved, errors };
}

async function runDailyEvents(db, { now = new Date() } = {}) {
  const day = calendarDay(now.getTime());
  let emitted = 0;

  // Compliance expiring or missing within lead days
  const settings = await latestSettings(db);
  const leadDays = Number(settings.chasers?.complianceLeadDays ?? 30);
  const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) + leadDays * 86400000).toISOString().slice(0, 10);
  const certs = (await db.query(
    `SELECT c.id, c.property_id, c.rule_key, c.status, c.next_due, p.name AS property_name
       FROM compliance_items c
       JOIN properties p ON p.id = c.property_id
      WHERE p.status <> 'sold'
        AND c.status <> 'not_needed'
        AND (c.status = 'missing' OR (c.next_due IS NOT NULL AND c.next_due <= $1))
        AND ${certificateCounts('c')} AND NOT ${certificateWaits('c', 'p', '$2::date', '$3')}
      LIMIT 100`,
    [cutoff, day, letOnlyKeys(settings.compliance_rules)],
  )).rows;
  for (const c of certs) {
    const r = await emitRecipeEvent(db, 'compliance.expiring', {
      recordType: 'compliance',
      recordId: c.id,
      propertyId: c.property_id,
      propertyName: c.property_name,
      ruleKey: c.rule_key,
      status: c.status,
      dueOn: c.next_due,
    }, { dedupeKey: `evt:compliance.expiring:${c.id}:${c.next_due || 'missing'}`, now }).catch(() => ({ triggered: 0 }));
    emitted += r.triggered || 0;
  }

  // Overdue rent: the rent day passed at least 5 days ago and no rent is in the books this month.
  // An owner whose books come from FreeAgent is left alone until FreeAgent has been read since then,
  // so a late sync never looks like a late tenant.
  const monthStart = `${day.slice(0, 7)}-01`;
  const dom = Number(day.slice(8, 10));
  const dueByNow = (await db.query(
    `SELECT t.id, t.property_id, t.rent, t.rent_due_day, p.name AS property_name
       FROM tenancies t
       JOIN properties p ON p.id = t.property_id
       LEFT JOIN freeagent_connections f ON f.entity_id = p.entity_id
      WHERE t.status IN ('current', 'periodic')
        AND p.status <> 'sold'
        AND (t.start_on IS NULL OR t.start_on <= $2::date + (t.rent_due_day - 1))
        AND (t.ended_on IS NULL OR t.ended_on >= $2::date + (t.rent_due_day - 1))
        AND coalesce(t.rent, 0) > 0
        AND t.rent_due_day <= $1
        AND (f.entity_id IS NULL OR f.last_sync_at >= $2::date + (t.rent_due_day + 4))
      LIMIT 200`,
    [Math.max(0, dom - 5), monthStart],
  )).rows;
  const overdueTenancies = [];
  for (const t of dueByNow) if (!(await rentSince(db, t.property_id, monthStart)).total) overdueTenancies.push(t);
  for (const t of overdueTenancies) {
    const r = await emitRecipeEvent(db, 'rent.overdue', {
      recordType: 'tenancy',
      recordId: t.id,
      propertyId: t.property_id,
      propertyName: t.property_name,
      amount: Number(t.rent),
      dueDay: t.rent_due_day,
    }, { dedupeKey: `evt:rent.overdue:${t.id}:${day.slice(0, 7)}`, now }).catch(() => ({ triggered: 0 }));
    emitted += r.triggered || 0;
  }

  // Someone has said they are leaving: an end date on a tenancy that is still running.
  const leaving = (await db.query(
    `SELECT t.id, t.property_id, t.ended_on, p.name AS property_name FROM tenancies t JOIN properties p ON p.id = t.property_id
      WHERE t.status IN ('current', 'periodic') AND t.ended_on >= $1 AND p.status <> 'sold' LIMIT 100`, [day])).rows;
  for (const t of leaving) {
    const r = await emitRecipeEvent(db, 'tenancy.ending', {
      recordType: 'tenancy', recordId: t.id, propertyId: t.property_id, propertyName: t.property_name, endsOn: t.ended_on,
    }, { dedupeKey: `evt:tenancy.ending:${t.id}:${t.ended_on}`, now }).catch(() => ({ triggered: 0 }));
    emitted += r.triggered || 0;
  }

  // Newly empty: the last tenancy ended in the past fortnight and nothing follows it.
  const empty = (await db.query(
    `SELECT p.id, p.name, last.id AS tenancy_id, last.ended_on FROM properties p
       JOIN LATERAL (SELECT id, ended_on FROM tenancies t WHERE t.property_id = p.id AND t.ended_on IS NOT NULL ORDER BY t.ended_on DESC LIMIT 1) last ON true
      WHERE p.status <> 'sold' AND last.ended_on < $1::date AND last.ended_on >= $1::date - 14 AND ${standsEmpty('p', '$1::date')} LIMIT 100`, [day])).rows;
  for (const p of empty) {
    const r = await emitRecipeEvent(db, 'property.empty', {
      recordType: 'property', recordId: p.id, propertyId: p.id, propertyName: p.name, emptySince: p.ended_on,
    }, { dedupeKey: `evt:property.empty:${p.id}:${p.tenancy_id}`, now }).catch(() => ({ triggered: 0 }));
    emitted += r.triggered || 0;
  }

  return { emitted, checkedCerts: certs.length, checkedTenancies: overdueTenancies.length };
}

export async function runAutopilotJob(db, jobKey, { env = process.env, fetchImpl = fetch, storage = null, freeagentCfg = undefined, now = new Date() } = {}) {
  try {
    if (jobKey === 'undo_approvals') {
      const r = await processDueUndoApprovals(db, { now });
      await recordAutopilotRun(db, jobKey, { ok: true, summary: `Approved ${r.approved} item${r.approved === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped})` : ''}.` });
      return r;
    }
    if (jobKey === 'freeagent_sync') {
      const cfg = freeagentCfg !== undefined ? freeagentCfg : freeagentConfig(env);
      const { rows } = await db.query('SELECT entity_id FROM freeagent_connections');
      if (!cfg || !rows.length) {
        await recordAutopilotRun(db, jobKey, { ok: true, summary: 'No connected FreeAgent entities.' });
        return { synced: 0 };
      }
      let synced = 0;
      let errs = 0;
      let unread = 0;
      for (const { entity_id } of rows) {
        try {
          await syncEntity(db, cfg, entity_id, { fetchImpl, actor: 'autopilot' });
          if ((await syncInvoicesToo(db, cfg, entity_id, { fetchImpl, actor: 'autopilot' })).invoices_error) unread += 1;
          synced += 1;
        } catch {
          errs += 1;
        }
      }
      await recordAutopilotRun(db, jobKey, {
        ok: errs === 0 && unread === 0,
        summary: `Synced ${synced} FreeAgent entit${synced === 1 ? 'y' : 'ies'}${errs ? ` (${errs} failed)` : ''}.${unread ? ` Invoices could not be read for ${unread}.` : ''}`,
      });
      return { synced, errors: errs };
    }
    if (jobKey === 'chasers') {
      if (await isKillSwitchOn(db)) {
        await recordAutopilotRun(db, jobKey, { ok: true, summary: 'Paused by kill switch.' });
        return { count: 0, skipped: 'kill_switch' };
      }
      const r = await runChasers(db, { on: calendarDay(now.getTime()), actor: 'autopilot' });
      await recordAutopilotRun(db, jobKey, { ok: true, summary: `Drafted ${r.count} chaser${r.count === 1 ? '' : 's'}, skipped ${r.skipped.length}.` });
      return r;
    }
    if (jobKey === 'google_sync') {
      const status = await googleDirectStatus(db, env);
      if (!status.connected) {
        await recordAutopilotRun(db, jobKey, { ok: true, summary: 'Google Direct is not connected.' });
        return { skipped: 'not_connected' };
      }
      const mail = await syncDirectGmail(db, env, { fetchImpl, storage, actor: 'autopilot' });
      const cal = await syncDirectCalendar(db, env, { fetchImpl, actor: 'autopilot' });
      const summary = `Email: ${mail.imported || 0} new; Calendar: ${cal.calendars || 0} calendars synced.`;
      await recordAutopilotRun(db, jobKey, { ok: true, summary });
      return { mail, cal };
    }
    if (jobKey === 'daily_events') {
      // First, so a licence that has become needed is in today's checks.
      await syncLicences(db, { fetchImpl, on: calendarDay(now.getTime()) }).catch(() => {});
      const r = await runDailyEvents(db, { now });
      // Prune stale event dedupe entries (never removing permanent :once: per-record enrolment guards).
      const cutoff = new Date(now.getTime() - 90 * 86400000).toISOString();
      const pruned = (await db.query(
        `DELETE FROM recipe_event_dedupe
         WHERE created_at < $1 AND event_key NOT LIKE '%:once:%'`,
        [cutoff],
      ).catch(() => ({ rowCount: 0 }))).rowCount || 0;
      await recordAutopilotRun(db, jobKey, {
        ok: true,
        summary: `Checked ${r.checkedCerts} certificates and ${r.checkedTenancies} tenancies; started ${r.emitted} recipe${r.emitted === 1 ? '' : 's'}${pruned ? `; pruned ${pruned} old dedupe key${pruned === 1 ? '' : 's'}` : ''}.`,
      });
      return { ...r, prunedDedupe: pruned };
    }
    if (jobKey === 'maintenance') {
      const r = await advanceJobs(db, { now: now.getTime() });
      const summary = `Checked open repairs (${r?.length || 0} updated).`;
      await recordAutopilotRun(db, jobKey, { ok: true, summary });
      return r;
    }
    if (jobKey === 'agent_watch') {
      const r = await scanAgents(db, { on: calendarDay(now.getTime()) });
      await recordAutopilotRun(db, jobKey, { ok: true, summary: `Checked letting agent questions (${r?.added ?? r?.created ?? 0} new).` });
      return r;
    }
    if (jobKey === 'rental_rules') {
      const r = await warmRegions(db, { fetchImpl });
      await recordAutopilotRun(db, jobKey, { ok: true, summary: `Refreshed rental rules (${r?.updated ?? r?.count ?? 0} updated).` });
      return r;
    }
    throw badRequest(`Unknown autopilot job: ${jobKey}`);
  } catch (err) {
    await recordAutopilotRun(db, jobKey, { ok: false, error: err?.message || String(err) }).catch(() => {});
    throw err;
  } finally {
    publishEvent('autopilot', { job: jobKey });
  }
}

export async function runAutopilotTick(db, { env = process.env, fetchImpl = fetch, storage = null, freeagentCfg = undefined, now = new Date(), log = null } = {}) {
  const cfg = await getAutopilotSettings(db);
  const runs = await listAutopilotRuns(db);
  const nowMs = now.getTime();
  const { date, hour } = londonHourAndDate(now);
  const out = {};

  // 1. Always process expired undo-window approvals
  out.undo_approvals = await processDueUndoApprovals(db, { now }).catch((err) => {
    log?.error?.(err, 'autopilot undo_approvals failed');
    return { error: err.message };
  });

  // 2. Scheduled FreeAgent sync
  if (cfg.freeagentSyncEnabled) {
    const last = runs.freeagent_sync?.last_run_at ? Date.parse(runs.freeagent_sync.last_run_at) : 0;
    if (nowMs - last >= cfg.freeagentSyncHours * 3600000) {
      out.freeagent_sync = await runAutopilotJob(db, 'freeagent_sync', { env, fetchImpl, storage, freeagentCfg, now }).catch((err) => {
        log?.warn?.(err, 'autopilot freeagent_sync failed');
        return { error: err.message };
      });
    }
  }

  // 3. Daily chasers (once per London day at or after chasersHourUk)
  if (cfg.chasersEnabled && hour >= cfg.chasersHourUk) {
    const lastDay = runs.chasers?.last_run_at ? londonHourAndDate(new Date(runs.chasers.last_run_at)).date : '';
    if (lastDay !== date) {
      out.chasers = await runAutopilotJob(db, 'chasers', { env, fetchImpl, storage, freeagentCfg, now }).catch((err) => {
        log?.warn?.(err, 'autopilot chasers failed');
        return { error: err.message };
      });
    }
  }

  // 4. Direct Google Gmail & Calendar sync
  if (cfg.googleSyncEnabled) {
    const last = runs.google_sync?.last_run_at ? Date.parse(runs.google_sync.last_run_at) : 0;
    if (nowMs - last >= cfg.googleSyncMinutes * 60000) {
      out.google_sync = await runAutopilotJob(db, 'google_sync', { env, fetchImpl, storage, freeagentCfg, now }).catch((err) => {
        log?.warn?.(err, 'autopilot google_sync failed');
        return { error: err.message };
      });
    }
  }

  // 5. Daily recipe event emission (rent.overdue, compliance.expiring)
  const lastEvtDay = runs.daily_events?.last_run_at ? londonHourAndDate(new Date(runs.daily_events.last_run_at)).date : '';
  if (lastEvtDay !== date && hour >= 7) {
    out.daily_events = await runAutopilotJob(db, 'daily_events', { env, fetchImpl, storage, freeagentCfg, now }).catch((err) => {
      log?.warn?.(err, 'autopilot daily_events failed');
      return { error: err.message };
    });
  }

  return out;
}
