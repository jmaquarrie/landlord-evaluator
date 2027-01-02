// Unified Autopilot scheduler, autonomy tiers, undo-window approvals,
// and daily portfolio event emission.
import { calendarDay } from '../../../src/lib/calendar.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { modeFor } from './sendGate.js';
import { latestSettings, setting } from './settings.js';
import { syncLicences } from './licences.js';
import { runChasers } from './chasers.js';
import { syncEntity, freeagentConfig } from './freeagent.js';
import { syncInvoicesToo } from './invoices.js';
import { emitRecipeEvent } from './recipes/engine.js';
import { reviewRent } from './rentLedger.js';
import { capturePromises } from './operations.js';
import { needsOwner, operatingProfile } from '../../../src/lib/propertyOperations.js';
import { certificateCounts, certificateWaits, letOnlyKeys, standsEmpty } from './certificates.js';
import { syncDirectCalendar, syncDirectGmail, googleDirectStatus } from './googleDirect.js';
import { decide } from './approvals.js';
import { advanceJobs } from './maintenance.js';
import { scanAgents, coordinateAgents } from './agentWatch.js';
import { warmRegions } from './rentalLaw.js';
import { getMaestroSettings, refreshMaestroBrief } from './maestro.js';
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
};

const clampInt = (val, min, max, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
};

export function normalizeAutopilotSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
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
  };
  if (patch?.tiers) throw badRequest('What is sent without asking is chosen in Settings › Message approval.');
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

/** How a new message sent this `way` is handled: 'ask', 'undo' (goes after a wait) or 'auto'. Quotes over the limit always ask. */
export async function resolveAutonomyTier(db, way, { quoteAmount = null } = {}) {
  const cfg = await getAutopilotSettings(db);
  const mode = await modeFor(db, way);
  let tier = mode === 'send' ? 'auto' : mode;
  if (way === 'auto_quotes') {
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
    `SELECT id,payload->'maintenance' AS repair FROM approvals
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
      // An owner may lower a ceiling during the undo window. Never accept a stale quote automatically.
      if (r.repair?.step === 'accept') {
        const project = (await db.query('SELECT property_id,entity_id FROM projects WHERE id=$1 AND deleted_at IS NULL',[r.repair.projectId])).rows[0];
        const policy = operatingProfile(await setting(db,'property_operations'), project?.entity_id, project?.property_id);
        const amount = r.repair.total;
        const { tier } = await resolveAutonomyTier(db,'auto_quotes',{quoteAmount:amount});
        if (!project || !Number.isFinite(amount) || tier==='ask' || needsOwner(policy,amount)) {
          const changed = await db.query(`UPDATE approvals SET autonomy_tier='ask',auto_approve_at=NULL,
            summary=split_part(coalesce(summary,''),'(Auto-approves in',1)||'Check this quote against the current repair limits.'
            WHERE id=$1 AND status='pending' RETURNING id`,[r.id]);
          if (changed.rows.length) await audit(db,{actor:'autopilot',action:'update',recordType:'approvals',recordId:r.id,after:{autonomy_tier:'ask'}});
          continue;
        }
      }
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

  await capturePromises(db,settings.property_operations,day);
  const month = day.slice(0,7);
  const previous = new Date(Date.parse(month+'-01')-86400000).toISOString().slice(0,7);
  const { entries } = await reviewRent(db,{fromMonth:previous,toMonth:month,asOf:day});
  const active = (await db.query(`SELECT t.id,t.property_id,t.start_on,t.rent_due_day,p.name,p.entity_id,f.last_sync_at,f.entity_id AS connected
    FROM tenancies t JOIN properties p ON p.id=t.property_id LEFT JOIN freeagent_connections f ON f.entity_id=p.entity_id
    WHERE t.status IN ('current','periodic') AND p.status<>'sold'`)).rows;
  const byId = new Map(active.map(t=>[t.id,t]));
  const overdueTenancies = [];
  const send = async (name,payload,key) => {
    const result = await emitRecipeEvent(db,name,payload,{dedupeKey:'evt:'+name+':'+key,now});
    emitted += result.triggered;
  };
  for (const entry of entries) {
    const t = byId.get(entry.tenancy_id);
    const r = entry.after;
    if (!t?.rent_due_day || !['arrears','part_paid'].includes(r.status)) continue;
    const grace = Math.max(5,Number(settings.rent_ledger?.graceDays ?? 5));
    const ready = Date.parse(r.due_on)+grace*86400000;
    if (Date.parse(day)<ready || (t.connected && !(Date.parse(t.last_sync_at)>=ready))) continue;
    overdueTenancies.push(t);
    await send(r.status==='part_paid'?'rent.shortfall':'rent.overdue',{
      recordType:'tenancy', recordId:t.id, propertyId:t.property_id,propertyName:t.name,
      amount:r.expected_amount-r.received_amount,received:r.received_amount,dueDay:Number(r.due_on.slice(8)),dueOn:r.due_on,
    },t.id+':'+entry.period_month);
  }
  for (const t of active) {
    const profile = operatingProfile(settings.property_operations,t.entity_id,t.property_id);
    const months = (Number(day.slice(0,4))-Number(t.start_on?.slice(0,4)))*12+Number(day.slice(5,7))-Number(t.start_on?.slice(5,7));
    const lastDay = new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).getUTCDate();
    if (months>0 && months%profile.review===0 && Number(day.slice(8))>=Math.min(lastDay,Number(t.start_on.slice(8))))
      await send('rent.review',{recordType:'tenancy',recordId:t.id,propertyId:t.property_id,propertyName:t.name,targetRent:profile.rent},t.id+':'+month);
  }
  const pending = (await db.query(`SELECT t.id,t.name,t.due_on,j.property_id,j.entity_id FROM tasks t JOIN projects j ON j.id=t.project_id
    WHERE t.data ? 'promiseKey' AND t.done_at IS NULL AND j.deleted_at IS NULL AND t.due_on<=$1`,[day])).rows;
  for (const t of pending) {
    const profile = operatingProfile(settings.property_operations,t.entity_id,t.property_id);
    if (!profile.track || !t.property_id) continue;
    const payload = {recordType:'property',recordId:t.property_id,propertyId:t.property_id,taskId:t.id,promise:t.name,dueOn:t.due_on};
    const late = Date.parse(day)-Date.parse(t.due_on)>=profile.chase*86400000;
    await send(late?'promise.escalate':'promise.due',payload,t.id+':'+t.due_on);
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
    if (jobKey === 'maestro_brief') {
      const coordination = await coordinateAgents(db,{on:calendarDay(now.getTime())});
      const snap = await refreshMaestroBrief(db, { trigger: 'scheduled', actor: 'autopilot', fetchImpl, env });
      await recordAutopilotRun(db, jobKey, { ok: true, summary: `Prepared ${coordination.drafted} agent drafts for owner review. ${coordination.failed} need attention. Maestro brief refreshed (${snap.via}): ${snap.headline}` });
      return snap;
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

  // 6. Periodic Property Maestro portfolio & agent briefing
  const maestroCfg = await getMaestroSettings(db).catch(() => null);
  if (maestroCfg?.enabled && maestroCfg.syncHours > 0) {
    const last = runs.maestro_brief?.last_run_at ? Date.parse(runs.maestro_brief.last_run_at) : 0;
    if (nowMs - last >= maestroCfg.syncHours * 3600000) {
      out.maestro_brief = await runAutopilotJob(db, 'maestro_brief', { env, fetchImpl, storage, freeagentCfg, now }).catch((err) => {
        log?.warn?.(err, 'autopilot maestro_brief failed');
        return { error: err.message };
      });
    }
  }

  return out;
}
