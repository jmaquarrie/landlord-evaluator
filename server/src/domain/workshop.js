import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { setting } from './settings.js';
import { createApproval } from './approvals.js';

const destinations = (env) => ({
  hermes: { url: env.HERMES_WORKSHOP_URL, key: env.HERMES_WORKSHOP_KEY },
  n8n: { url: env.N8N_AGENT_SYNC_URL, key: env.N8N_AGENT_SYNC_KEY },
});
function configured({ url, key }) {
  try {
    const target = new URL(url);
    return (
      !!key &&
      key.length >= 24 &&
      ['http:', 'https:'].includes(target.protocol) &&
      !target.username &&
      !target.password &&
      !target.hash
    );
  } catch {
    return false;
  }
}

export const workshopId = (row) => 'workshop::' + row.id;

/** Returns the configured agent for a function ('chat', 'research', 'email_sync', 'engagement', 'finance'), falling back to the global default only if unset. */
export async function defaultAgentFor(db, fn) {
  const defaults = (await setting(db, 'agent_defaults')) || {};
  const direct = fn && typeof defaults[fn] === 'string' ? defaults[fn].trim() : '';
  if (direct) return direct;
  if (fn === 'research' && typeof defaults.deals === 'string' && defaults.deals.trim()) return defaults.deals.trim();
  if (fn === 'deals' && typeof defaults.research === 'string' && defaults.research.trim()) return defaults.research.trim();
  const hermes = (await setting(db, 'hermes_chat')) || {};
  return hermes.agent || null;
}

export async function savedAgents(db, includeArchived = false) {
  return (
    await db.query('SELECT * FROM workshop_agents WHERE ($1 OR NOT archived) ORDER BY archived, lower(name)', [
      includeArchived,
    ])
  ).rows;
}

export async function selectedAgent(db, parsed) {
  if (parsed?.connection !== 'workshop') return parsed;
  const row = (await db.query('SELECT * FROM workshop_agents WHERE id=$1 AND NOT archived', [parsed.model])).rows[0];
  if (!row) throw badRequest('This agent is unavailable. Choose an active agent in Agent Workshop.');
  return row;
}

export async function workshopStatus(db, env) {
  const rows = await savedAgents(db, true);
  const states = await db.query(
    "SELECT id,status FROM approvals WHERE record_type='workshop_agent' AND id=ANY($1::text[])",
    [
      rows.flatMap((row) =>
        Object.values(row.sync)
          .map((s) => s.approvalId)
          .filter(Boolean),
      ),
    ],
  );
  const statuses = new Map(states.rows.map((a) => [a.id, a.status]));
  for (const row of rows)
    for (const sync of Object.values(row.sync)) sync.status = statuses.get(sync.approvalId) || 'unknown';
  return {
    rows,
    styles: await setting(db, 'workshop_icons'),
    targets: Object.entries(destinations(env))
      .filter(([, c]) => configured(c))
      .map(([key]) => key),
  };
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
export async function saveAgent(db, id, body, actor, options) {
  const { icons, colours } = await setting(db, 'workshop_icons');
  const name = clean(body.name),
    context = clean(body.context);
  const { colour, icon, connection, model } = body;
  const provider = body.provider || null;
  const archiveOnly = id && typeof body.archived === 'boolean';
  return db
    .transaction(async (tx) => {
      const before = id ? (await tx.query('SELECT * FROM workshop_agents WHERE id=$1 FOR UPDATE', [id])).rows[0] : null;
      if (id && !before) throw notFound('Agent not found.');
      if (id && before.revision !== body.revision) throw conflict('This agent has changed. Reload the workshop.');
      if (archiveOnly && body.archived) {
        const wid = workshopId(before);
        const pinned = await tx.query(
          "SELECT 1 FROM deal_searches WHERE NOT archived AND config->>'agent'=$1 LIMIT 1",
          [wid],
        );
        const agentDefaults = Object.values((await setting(tx, 'agent_defaults')) || {});
        if (pinned.rows.length || (await setting(tx, 'hermes_chat'))?.agent === wid || agentDefaults.includes(wid))
          throw conflict('Choose another default and research agent before archiving this one.');
      }
      if (!archiveOnly) {
        if (
          !name ||
          name.length > 60 ||
          /[\x00-\x1f]/.test(name) ||
          !context ||
          context.length > 6000 ||
          !icons.includes(icon) ||
          !colours.includes(colour) ||
          !/^#[0-9a-f]{6}$/i.test(colour)
        )
          throw badRequest('Check the name, icon, colour and instructions.');
        if (!options.some((o) => o.connection === connection && (o.provider || null) === provider && o.model === model))
          throw badRequest('Choose an available Hermes profile, provider and model. Refresh the list if needed.');
      }
      const args = [id || newId(), name, icon, colour, context, connection, provider, model];
      const row = (
        await tx.query(
          archiveOnly
            ? 'UPDATE workshop_agents SET archived=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *'
            : id
              ? 'UPDATE workshop_agents SET name=$2,icon=$3,colour=$4,context=$5,connection=$6,provider=$7,model=$8,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *'
              : 'INSERT INTO workshop_agents (id,name,icon,colour,context,connection,provider,model) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
          archiveOnly ? [id, body.archived] : args,
        )
      ).rows[0];
      await audit(tx, {
        actor,
        action: id ? 'update' : 'create',
        recordType: 'workshop_agent',
        recordId: row.id,
        before,
        after: row,
      });
      return row;
    })
    .catch((err) => {
      if (err.code === '23505') throw conflict('An agent already has that name.');
      throw err;
    });
}

// Keep messages, website URLs, portfolio data and connection keys out of both
// destinations. Only transmit this revision of the owner's definition.
function definition(row) {
  const { id, name, icon, colour, model, provider, context, revision } = row;
  return { id, agent: workshopId(row), name, icon, colour, model, provider, context, revision };
}
async function syncState(tx, row, target, value, actor) {
  const sync = { ...row.sync, [target]: value };
  await tx.query('UPDATE workshop_agents SET sync=$2 WHERE id=$1', [row.id, JSON.stringify(sync)]);
  await audit(tx, {
    actor,
    action: 'update',
    recordType: 'workshop_agent',
    recordId: row.id,
    before: row.sync,
    after: sync,
  });
}

export async function requestPublish(db, id, { target, revision }, actor, env) {
  const available = destinations(env);
  if (!Object.hasOwn(available, target) || !configured(available[target]))
    throw badRequest('Configure this destination on the server first.');
  return db.transaction(async (tx) => {
    const row = (await tx.query('SELECT * FROM workshop_agents WHERE id=$1 AND NOT archived FOR UPDATE', [id])).rows[0];
    if (!row || revision !== row.revision) throw conflict('Reload the current agent before sharing it.');
    const last = row.sync[target];
    if (
      last?.revision === revision &&
      (
        await tx.query(
          "SELECT 1 FROM approvals WHERE id=$1 AND status IN ('pending','approved') AND (expires_at IS NULL OR expires_at>now())",
          [last.approvalId],
        )
      ).rows.length
    )
      throw conflict('A request is already waiting on Today.');
    const a = await createApproval(
      tx,
      {
        kind: 'other',
        executor: 'app',
        title: 'Sync ' + row.name + ' to ' + (target === 'n8n' ? 'n8n' : 'Hermes'),
        record_type: 'workshop_agent',
        record_id: id,
        summary:
          'Share the agent name, icon, instructions and model settings. Review the instructions before approving.',
        payload: { action: 'publish_agent', target, ...definition(row) },
      },
      { actor },
    );
    await syncState(tx, row, target, { approvalId: a.id, revision }, actor);
    return { approvalId: a.id };
  });
}

export async function publishAgent(db, a, { env, fetchImpl, actor }) {
  const { target } = a.payload;
  const targets = destinations(env);
  if (!Object.hasOwn(targets, target) || !configured(targets[target]))
    throw badRequest('Sync destination unavailable.');
  const { url, key } = targets[target];
  const row = (await db.query('SELECT * FROM workshop_agents WHERE id=$1 AND NOT archived', [a.record_id])).rows[0];
  const request = row?.sync[target];
  if (!request || request.approvalId !== a.id || request.revision !== row.revision)
    throw conflict('Agent changed. Request sync again.');
  let outcome;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + key,
        'Idempotency-Key': row.id + '-' + row.revision,
      },
      body: JSON.stringify(definition(row)),
    });
    if (!res.ok)
      outcome = { error: 'Sync returned HTTP ' + res.status + '. Check the destination and its credentials.' };
    else {
      const ack = await res.json();
      outcome =
        ack?.id === row.id && Number(ack.revision) === row.revision
          ? { syncedAt: new Date().toISOString() }
          : { error: 'Destination did not confirm this agent revision.' };
    }
  } catch {
    outcome = { error: 'Sync was not confirmed. Check the destination before retrying.' };
  }
  await db.transaction(async (tx) => {
    const current = (await tx.query('SELECT * FROM workshop_agents WHERE id=$1 FOR UPDATE', [row.id])).rows[0];
    if (current.sync[target]?.approvalId === a.id)
      await syncState(tx, current, target, { ...request, ...outcome }, actor);
  });
  return { ok: !outcome.error, result: outcome };
}
