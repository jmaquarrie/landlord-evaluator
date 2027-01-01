import { retryMinutes } from '../../../src/lib/research.js';
import { templates, resolveSearch } from "./searchTemplates.js";
import { audit } from './audit.js';
import { badRequest, conflict, HttpError, notFound } from './errors.js';
import { connections, defaultAgentFor, parseAgent } from './hermes.js';
import { newId } from './ids.js';
import { setting } from './settings.js';
import { runLogger } from './researchLog.js';
import { discover } from './researchAgent.js';
import { fetchPhotoBuffers, purgeExpiredDismissed, storeMatches } from './researchInbox.js';
import { selectedAgent } from './workshop.js';

export async function searchOverview(db) {
  const jobs = (
    await db.query(`SELECT j.*, w.name AS agent_name, COALESCE(history.runs,'[]') AS runs FROM deal_searches j
    LEFT JOIN workshop_agents w ON 'workshop::'||w.id=j.config->>'agent'
    CROSS JOIN LATERAL (SELECT json_agg(r) AS runs FROM
      (SELECT * FROM deal_search_runs WHERE search_id=j.id ORDER BY started_at DESC LIMIT 5) r) history
    ORDER BY j.archived ASC,j.created_at DESC`)
  ).rows;
  // The page asks every few seconds: the log is fetched on its own, when someone opens it.
  for (const j of jobs) for (const r of j.runs) r.report = withoutLog(r.report);
  const { n } = (await db.query("SELECT count(*)::int AS n FROM deal_candidates WHERE status='new'")).rows[0];
  const savedDefaults = (await setting(db, 'deal_research')) || {};
  return {
    jobs,
    templates: await templates(db),
    newCount: n,
    defaults: { agent: await defaultAgentFor(db,'research'), timeoutMinutes: 3, blacklistedPostcodes: [], ...savedDefaults },
  };
}

const withoutLog = (report) => {
  const { log: _log, setup: _setup, ...rest } = report || {};
  return rest.sites ? { ...rest, sites: rest.sites.map(({ reply: _reply, ...site }) => site) } : rest;
};

/** Everything kept about one run, for finding out why it failed (F-458). */
export async function runLog(db, id) {
  const row = (await db.query(
    `SELECT r.*, j.config->>'name' AS search_name FROM deal_search_runs r JOIN deal_searches j ON j.id=r.search_id WHERE r.id=$1`,
    [id],
  )).rows[0];
  if (!row) throw notFound('That run is no longer kept.');
  const { log, setup, ...report } = row.report || {};
  return {
    id: row.id, search: row.search_name, status: row.status, trigger: row.trigger_type, actor: row.actor, version: row.version,
    started_at: row.started_at, finished_at: row.finished_at,
    // Runs from before logs were kept only have their summary.
    detailed: Array.isArray(log), setup: setup || null, log: log || [], report,
  };
}

async function stopRun(tx, job, actor, status, error) {
  await tx.query(
    `UPDATE deal_search_runs SET status=$2,report=COALESCE(report::jsonb,'{}'::jsonb) || $3::jsonb,finished_at=now()
    WHERE id=$1 AND status='running'`,
    [job.running_id, status, JSON.stringify({ error })],
  );
  await tx.query('UPDATE deal_searches SET running_id=null,lease_until=null WHERE id=$1', [job.id]);
  await audit(tx, {
    actor,
    action: status,
    recordType: 'deal_search_runs',
    recordId: job.running_id,
    after: { error },
  });
}

export async function saveSearch(db, id, body, actor, env) {
  let config = body.config ? resolveSearch(body.config, await templates(db)) : null;
  if (!id && !config) throw badRequest('Configure a search first.');
  if (['enabled', 'archived'].some((k) => body[k] !== undefined && typeof body[k] !== 'boolean'))
    throw badRequest('Check the search status.');
  const selection = config && await selectedAgent(db,parseAgent(config.agent));
  if (config && !(await connections(db, env)).some((conn) => conn.id === selection.connection))
    throw badRequest('Choose an agent from a configured Hermes connection.');
  if (body.nextRunAt != null && (typeof body.nextRunAt !== 'string' || !Number.isFinite(Date.parse(body.nextRunAt))))
    throw badRequest('Check the first run date.');
  return db.transaction(async (tx) => {
    if (config?.templateIds) {
      await tx.query("LOCK TABLE search_templates IN SHARE MODE");
      config = resolveSearch(body.config, await templates(tx));
    }
    const before = id ? (await tx.query('SELECT * FROM deal_searches WHERE id=$1 FOR UPDATE', [id])).rows[0] : null;
    if (id && !before) throw notFound('Search not found.');
    if (before && body.version !== before.version) throw conflict('This search has changed. Reload before saving.');
    const archived = body.archived ?? before?.archived ?? false;
    const enabled = !archived && (body.enabled ?? before?.enabled ?? false);
    const next = enabled
      ? body.nextRunAt || (before?.enabled ? before.next_run_at : null) || new Date().toISOString()
      : null;
    if (before?.running_id) await stopRun(tx, before, actor, 'cancelled', 'The search was changed or paused.');
    const args = [id || newId(), JSON.stringify(config || before.config), enabled, archived, next];
    const sql = id
      ? `UPDATE deal_searches SET config=$2,enabled=$3,archived=$4,next_run_at=$5,
      version=version+1,updated_at=now() WHERE id=$1 RETURNING *`
      : 'INSERT INTO deal_searches (id,config,enabled,archived,next_run_at) VALUES ($1,$2,$3,$4,$5) RETURNING *';
    const job = (await tx.query(sql, args)).rows[0];
    await audit(tx, {
      actor,
      action: id ? 'update' : 'create',
      recordType: 'deal_searches',
      recordId: job.id,
      before,
      after: job,
    });
    return { job, stopped: before?.running_id };
  });
}

// Advance from the saved start rather than the end of a slow site visit.
// After downtime check once and skip older intervals instead of replaying a backlog.
export function followingRun(start, minutes, now) {
  const anchor = Date.parse(start);
  const interval = minutes * 60000;
  return new Date(anchor + Math.max(0, Math.floor((now - anchor) / interval) + 1) * interval).toISOString();
}

async function claim(db, id, actor, retryRun, extendTimeout) {
  return db.transaction(async (tx) => {
    const job = (
      await tx.query(
        id
          ? 'SELECT * FROM deal_searches WHERE id=$1 FOR UPDATE'
          : `SELECT * FROM deal_searches WHERE enabled AND NOT archived AND next_run_at<=now()
        AND running_id IS NULL ORDER BY next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        id ? [id] : [],
      )
    ).rows[0];
    if (!job || job.archived) {
      if (id) throw notFound('Select a current search.');
      return null;
    }
    if (job.running_id) throw conflict('This search is already running.');
    let retrySites, retryLimits;
    if (retryRun) {
      const previous = (
        await tx.query('SELECT * FROM deal_search_runs WHERE search_id=$1 ORDER BY started_at DESC LIMIT 1', [job.id])
      ).rows[0];
      if (
        !previous ||
        previous.id !== retryRun ||
        previous.version !== job.version ||
        !['partial', 'failed'].includes(previous.status)
      )
        throw conflict('The search has changed. Reload to see its latest results.');
      retrySites = job.config.websites.filter((url) => previous.report.sites?.some((s) => s.site === url && s.error));
      if (extendTimeout) {
        retryLimits = new Map((previous.report.sites || []).filter(s => s.error).map(s => [s.site, retryMinutes(s, job.config.timeoutMinutes)]));
      }
      if (!retrySites.length) throw badRequest('There are no failed websites to retry.');
    }
    const run = newId();
    const next = job.enabled
      ? followingRun(new Date(job.next_run_at).toISOString(), job.config.intervalMinutes, Date.now())
      : null;
    const after = (
      await tx.query(
        `UPDATE deal_searches SET running_id=$2,lease_until=now()+interval '15 minutes',
      next_run_at=$3 WHERE id=$1 RETURNING *`,
        [job.id, run, next],
      )
    ).rows[0];
    const row = (
      await tx.query(
        `INSERT INTO deal_search_runs (id,search_id,version,trigger_type,actor,status)
      VALUES ($1,$2,$3,$4,$5,'running') RETURNING *`,
        [run, job.id, job.version, id ? 'manual' : 'scheduled', actor],
      )
    ).rows[0];
    await audit(tx, { actor, action: 'start', recordType: 'deal_search_runs', recordId: run, after: row });
    if (retryLimits) after.retryLimits = retryLimits;
    if (retrySites) after.config = { ...after.config, websites: retrySites };
    return after;
  });
}

async function recover(db) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      'SELECT id,running_id FROM deal_searches WHERE lease_until<now() AND running_id IS NOT NULL FOR UPDATE SKIP LOCKED',
    );
    for (const j of rows)
      await stopRun(tx, j, 'research', 'failed', 'The server stopped before this run completed. Run the search again.');
  });
}

async function finish(db, job, actor, { report, matches }, opts = {}) {
  for (const m of matches) {
    if (m.listing?.photoUrls?.length) {
      m.photoBuffers = await fetchPhotoBuffers(m.listing.photoUrls, { fetchImpl: opts.fetchImpl });
    }
  }
  const added = await db.transaction(async (tx) => {
    const live = (await tx.query('SELECT running_id FROM deal_searches WHERE id=$1 FOR UPDATE', [job.id])).rows[0];
    if (live?.running_id !== job.running_id) return; // edited, paused or recovered
    await storeMatches(tx, job, matches, actor, new Date().toISOString(), opts);
    const sites = report.sites || [];
    const status =
      report.error || sites.every((r) => r.error)
        ? 'failed'
        : sites.some((r) => r.error || r.invalid || r.unlocated)
          ? 'partial'
          : 'complete';
    const summary = { status, added: sites.reduce((n, s) => n + s.added, 0), sites: sites.length };
    await tx.query('UPDATE deal_search_runs SET status=$2,report=$3,finished_at=now() WHERE id=$1', [
      job.running_id,
      status,
      JSON.stringify({ ...report, added: summary.added }),
    ]);
    // If a run lasted longer than its repeat interval, skip missed starts.
    const next =
      job.enabled && job.next_run_at
        ? followingRun(new Date(job.next_run_at).toISOString(), job.config.intervalMinutes, Date.now())
        : job.next_run_at;
    await tx.query('UPDATE deal_searches SET running_id=null,lease_until=null,next_run_at=$2 WHERE id=$1', [
      job.id,
      next,
    ]);
    await audit(tx, {
      actor,
      action: status,
      recordType: 'deal_search_runs',
      recordId: job.running_id,
      after: summary,
    });
    return summary.added;
  });
  if (added && job.config.recipeId) {
    const {emitRecipeEvent}=await import('./recipes/engine.js');
    const result=await emitRecipeEvent(db,'research.matches',{
      searchId:job.id, searchName:job.config.name, added, runId:job.running_id,
      matchesUrl:'#/deal-inbox?run='+job.running_id,
    },{dedupeKey:'research:'+job.running_id,searchRecipeId:job.config.recipeId,outside:true});
    await db.query("UPDATE deal_search_runs SET report=report || $2::jsonb WHERE id=$1",
      [job.running_id, JSON.stringify({recipeRuns:result.runIds})]);
  }
}

// The production API polls for due searches. The web app can close after Run now.
// Database claims also protect deployments with multiple API processes.
export function researchWorker(db, { fetchImpl = fetch, env = process.env, logger = console, attachmentsDir } = {}) {
  const active = new Map();
  let polling = null,
    closed = false;
  const photoOpts = { fetchImpl, attachmentsDir, env };
  async function execute(job, actor, controller) {
    // Each site gets its own time. Keep the short recovery window even when a
    // healthy multi-site run lasts longer than 15 minutes.
    const signal = controller.signal;
    const refresh = async () => {
      const lease = await db.query(
        "UPDATE deal_searches SET lease_until=now()+interval '15 minutes' WHERE id=$1 AND running_id=$2 RETURNING id",
        [job.id, job.running_id],
      );
      if (!lease.rows.length) controller.abort();
    };
    const heartbeat = setInterval(
      () =>
        refresh().catch((e) => {
          logger.error(e);
          controller.abort();
        }),
      30000,
    );
    heartbeat.unref();
    const log = runLogger();
    let latest = {};
    const progress = async (report) => {
      latest = report;
      const state = await db.query(
        "UPDATE deal_search_runs SET report=$2 WHERE id=$1 AND status='running' RETURNING id",
        [job.running_id, JSON.stringify(report)],
      );
      if (!state.rows.length) controller.abort();
    };
    try {
      const result = await discover(db, job, { fetchImpl, env, actor, signal, progress, log });
      signal.throwIfAborted();
      await finish(db, job, actor, result, photoOpts);
    } catch (e) {
      const error =
        e instanceof HttpError
          ? e.message
          : 'Search failed: ' + (e?.message || 'Check the connection and try again.');
      if (!(e instanceof HttpError) && !signal.aborted) logger.error(e);
      log.error('The run stopped', e);
      await finish(db, job, actor, { report: { ...latest, ...log.saved(), error }, matches: [] }, photoOpts);
    } finally {
      clearInterval(heartbeat);
    }
  }
  async function start(id = null, actor = 'research', retryRun = null, extendTimeout = false) {
    if (closed) return null;
    const job = await claim(db, id, actor, retryRun, extendTimeout);
    if (!job) return null;
    const controller = new AbortController();
    const result = execute(job, actor, controller)
      .catch((e) => logger.error(e))
      .finally(() => active.delete(job.running_id));
    active.set(job.running_id, { controller, result });
    return { id: job.running_id, status: 'running' };
  }
  async function tick() {
    if (polling || closed) return polling;
    polling = (async () => {
      await recover(db);
      await purgeExpiredDismissed(db, photoOpts).catch((e) => logger.error(e));
      if (!active.size && !closed) await start();
    })().finally(() => {
      polling = null;
    });
    return polling;
  }
  const drain = () => Promise.all([...active.values()].map((r) => r.result));
  return {
    start,
    tick,
    drain,
    cancel: (run) => active.get(run)?.controller.abort(),
    async close() {
      closed = true;
      await polling;
      for (const r of active.values()) r.controller.abort();
      await drain();
    },
  };
}
