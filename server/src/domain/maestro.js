import { localVoices } from '../../../src/lib/maestroVoices.js';
import { localSpeech } from '../integrations/localVoice.js';
// Property Maestro: periodic cross-app & property-management briefing, synthesis, voice context, and optional TTS proxy.
import { operatingProfile } from '../../../src/lib/propertyOperations.js';
import { FULL_ACCESS } from './access.js';
import { chatJson } from './ai.js';
import { audit } from './audit.js';
import { HttpError, badRequest } from './errors.js';
import { newId, today } from './ids.js';
import { open, seal } from './secrets.js';
import { setting } from './settings.js';
import { todayBriefing } from './todayBriefing.js';

export const MAESTRO_AGENT_ID = 'maestro';

export const DEFAULT_MAESTRO_SETTINGS = {
  enabled: true,
  assistantName:'Maestro',
  tone:'direct',
  syncHours: 4,
  specialistRouting: false,
  useAiSynthesis: true,
  voiceProvider: 'browser',
  voiceRate: 1.0,
  localVoice: localVoices[0],
  voiceAutoListen: false,
  ttsUrl: '',
  ttsModel: 'tts-1',
  ttsVoice: 'onyx',
};

const TTS_SECRET_NAME = 'maestro:tts';
const MAX_SNAPSHOTS_KEPT = 30;
const DAY_MS = 86400000;

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function validHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    return u.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function normalizeMaestroSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const syncHoursRaw = r.syncHours === undefined ? DEFAULT_MAESTRO_SETTINGS.syncHours : Number(r.syncHours);
  const syncHours = Number.isFinite(syncHoursRaw)
    ? (syncHoursRaw <= 0 ? 0 : Math.min(24, Math.max(1, Math.round(syncHoursRaw))))
    : DEFAULT_MAESTRO_SETTINGS.syncHours;
  const rateRaw = r.voiceRate === undefined ? DEFAULT_MAESTRO_SETTINGS.voiceRate : Number(r.voiceRate);
  const voiceRate = Number.isFinite(rateRaw)
    ? Math.round(Math.min(1.4, Math.max(0.7, rateRaw)) * 100) / 100
    : DEFAULT_MAESTRO_SETTINGS.voiceRate;
  const voiceProvider = ['local','openai_compatible'].includes(r.voiceProvider) ? r.voiceProvider : 'browser';
  const ttsUrlRaw = String(r.ttsUrl ?? DEFAULT_MAESTRO_SETTINGS.ttsUrl).trim();
  const ttsUrl = ttsUrlRaw ? (validHttpUrl(ttsUrlRaw) || '') : '';
  return {
    assistantName:/^[\p{L} '-]{1,32}$/u.test(String(r.assistantName||'').trim()) ? String(r.assistantName).trim() : 'Maestro',
    tone:['direct','supportive','analytical'].includes(r.tone)?r.tone:'direct',
    enabled: r.enabled !== undefined ? Boolean(r.enabled) : DEFAULT_MAESTRO_SETTINGS.enabled,
    syncHours,
    specialistRouting:r.specialistRouting===true,
    useAiSynthesis: r.useAiSynthesis !== undefined ? Boolean(r.useAiSynthesis) : DEFAULT_MAESTRO_SETTINGS.useAiSynthesis,
    voiceProvider,
    localVoice: localVoices.includes(r.localVoice) ? r.localVoice : localVoices[0],
    voiceRate,
    voiceAutoListen: r.voiceAutoListen !== undefined ? Boolean(r.voiceAutoListen) : DEFAULT_MAESTRO_SETTINGS.voiceAutoListen,
    ttsUrl,
    ttsModel: String(r.ttsModel || DEFAULT_MAESTRO_SETTINGS.ttsModel).trim().slice(0, 120) || 'tts-1',
    ttsVoice: String(r.ttsVoice || DEFAULT_MAESTRO_SETTINGS.ttsVoice).trim().slice(0, 80) || 'onyx',
  };
}

// An installed worker is the default only until the owner chooses an engine.
function withVoiceDefaults(saved, env) {
  // Migration 111 seeded browser speech before localVoice existed. An explicit
  // selection saved by the voice settings form always includes localVoice.
  const seed = saved.voiceProvider === 'browser' && !saved.localVoice && !saved.ttsUrl;
  if (env.MAESTRO_LOCAL_URL && (seed || !saved.voiceProvider)) return { ...saved, voiceProvider: 'local' };
  return saved;
}

export async function getMaestroSettings(db, env = process.env) {
  const saved = (await setting(db, 'maestro')) || {};
  const normalized = normalizeMaestroSettings(withVoiceDefaults(saved, env));
  const keyRow = (await db.query('SELECT 1 FROM app_secrets WHERE name = $1', [TTS_SECRET_NAME])).rows[0];
  return { ...normalized, hasTtsKey: Boolean(keyRow) };
}

export async function saveMaestroSettings(db, patch = {}, { actor = 'owner', env = process.env } = {}) {
  const current = (await setting(db, 'maestro')) || {};
  const merged = { ...DEFAULT_MAESTRO_SETTINGS, ...withVoiceDefaults(current, env), ...(patch && typeof patch === 'object' ? patch : {}) };
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'ttsUrl') && String(patch.ttsUrl || '').trim()) {
    if (!validHttpUrl(patch.ttsUrl)) {
      throw badRequest('TTS endpoint URL must start with http:// or https:// and must not include credentials.');
    }
  }
  const next = normalizeMaestroSettings(merged);
  await db.query(
    `INSERT INTO settings (key, effective_from, value)
     VALUES ('maestro', $2, $1::jsonb)
     ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(next), today()],
  );
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: 'maestro', after: next });
  const keyRow = (await db.query('SELECT 1 FROM app_secrets WHERE name = $1', [TTS_SECRET_NAME])).rows[0];
  return { ...next, hasTtsKey: Boolean(keyRow) };
}

export async function setMaestroTtsKey(db, key, { actor = 'owner' } = {}) {
  const trimmed = String(key || '').trim();
  if (!trimmed) {
    await db.query('DELETE FROM app_secrets WHERE name = $1', [TTS_SECRET_NAME]);
    await audit(db, { actor, action: 'delete', recordType: 'secrets', recordId: TTS_SECRET_NAME });
    return { hasTtsKey: false };
  }
  await db.query(
    `INSERT INTO app_secrets (name, value) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [TTS_SECRET_NAME, seal(trimmed)],
  );
  await audit(db, { actor, action: 'update', recordType: 'secrets', recordId: TTS_SECRET_NAME, after: { saved: true } });
  return { hasTtsKey: true };
}

async function safeRows(db, sql, params = []) {
  try {
    return (await db.query(sql, params)).rows;
  } catch {
    return [];
  }
}

/** Pulls real-time facts across properties, PR #177 property operations, watchdog, rent, compliance, tasks, comms and deals. */
export async function collectMaestroFacts(db, { day = today() } = {}) {
  const soon30 = addDays(day, 30);
  const next7 = addDays(day, 7);
  const weekAgo = new Date(Date.parse(`${day}T00:00:00Z`) - 7 * DAY_MS).toISOString();

  const [
    profilesSetting,
    properties,
    commitments,
    findings,
    rentIssues,
    complianceDue,
    overdueTasks,
    todayTasks,
    openProjectsCountRows,
    approvals,
    unreadEmails,
    openWhatsapp,
    recentCalls,
    dealStages,
    candidateCountRows,
    upcomingViewings,
    briefing,
  ] = await Promise.all([
    setting(db, 'property_operations').catch(() => ({})),
    safeRows(
      db,
      `SELECT p.id, p.name, p.entity_id, p.status, p.letting_agent_id, p.purchase_price,
              c.name AS letting_agent_name
         FROM properties p
         LEFT JOIN contacts c ON c.id = p.letting_agent_id
        WHERE p.status <> 'sold'
        ORDER BY p.name`,
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, (count(*) FILTER (WHERE t.due_on < $1) OVER ())::int AS overdue_total, t.id, t.name, t.due_on, t.owner_contact_id, j.property_id,
              p.name AS property_name, c.name AS agent_name
         FROM tasks t
         JOIN projects j ON j.id = t.project_id
         LEFT JOIN properties p ON p.id = j.property_id
         LEFT JOIN contacts c ON c.id = t.owner_contact_id
        WHERE j.deleted_at IS NULL
          AND j.data->>'type' = 'agent_commitments'
          AND t.done_at IS NULL
        ORDER BY t.due_on ASC NULLS LAST, t.created_at ASC
        LIMIT 30`,
      [day],
    ),
    safeRows(
      db,
      `SELECT f.id, f.kind, f.title, f.amount, f.property_id, f.agent_contact_id,
              p.name AS property_name, c.name AS agent_name
         FROM agent_findings f
         LEFT JOIN properties p ON p.id = f.property_id
         LEFT JOIN contacts c ON c.id = f.agent_contact_id
        WHERE f.status = 'open'
        ORDER BY f.amount DESC NULLS LAST, f.created_at DESC
        LIMIT 20`,
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, r.id, r.property_id, r.period_month, r.due_on, r.status,
              r.expected_amount, r.received_amount, r.net_expected, r.net_received,
              p.name AS property_name
         FROM rent_ledger_entries r
         LEFT JOIN properties p ON p.id = r.property_id
        WHERE NOT EXISTS (SELECT 1 FROM freeagent_connections f WHERE f.entity_id=r.entity_id) AND r.due_on <= $1
          AND r.status IN ('due', 'part_paid', 'arrears')
        ORDER BY r.due_on ASC
        LIMIT 15`,
      [day],
    ),
    safeRows(
      db,
      `SELECT ci.id, ci.property_id, ci.rule_key, ci.next_due, ci.status,
              p.name AS property_name
         FROM compliance_items ci
         JOIN properties p ON p.id = ci.property_id
        WHERE ci.status <> 'not_needed'
          AND p.status <> 'sold'
          AND ci.next_due IS NOT NULL
          AND ci.next_due <= $1
        ORDER BY ci.next_due ASC
        LIMIT 20`,
      [soon30],
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, t.id, t.name, t.due_on, j.name AS project_name, p.name AS property_name
         FROM tasks t
         JOIN projects j ON j.id = t.project_id
         LEFT JOIN properties p ON p.id = j.property_id
        WHERE j.deleted_at IS NULL
          AND t.done_at IS NULL
          AND t.due_on IS NOT NULL
          AND t.due_on < $1
        ORDER BY t.due_on ASC
        LIMIT 20`,
      [day],
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, t.id, t.name, t.due_on, j.name AS project_name, p.name AS property_name
         FROM tasks t
         JOIN projects j ON j.id = t.project_id
         LEFT JOIN properties p ON p.id = j.property_id
        WHERE j.deleted_at IS NULL
          AND t.done_at IS NULL
          AND t.due_on = $1
        ORDER BY t.created_at ASC
        LIMIT 15`,
      [day],
    ),
    safeRows(
      db,
      `SELECT count(*)::int AS count
         FROM projects
        WHERE deleted_at IS NULL
          AND COALESCE(stage, '') NOT IN ('Done', 'Completed', 'Archived', 'Closed')`,
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, id, kind, title, created_at
         FROM approvals
        WHERE status = 'pending'
        ORDER BY created_at DESC
        LIMIT 10`,
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, id, from_name, from_address, subject, received_at, property_id
         FROM emails
        WHERE direction = 'in' AND status = 'new'
        ORDER BY received_at DESC
        LIMIT 10`,
    ),
    safeRows(
      db,
      `SELECT count(*) OVER ()::int AS total, id, sender_name, thread_phone, left(body, 140) AS snippet, received_at, property_id
         FROM whatsapp_messages
        WHERE direction = 'in' AND status = 'new'
        ORDER BY received_at DESC
        LIMIT 8`,
    ),
    safeRows(
      db,
      `SELECT id, direction, from_number, to_number, left(summary, 160) AS summary, started_at, property_id
         FROM call_records
        WHERE provider <> 'mock' AND started_at >= $1
        ORDER BY started_at DESC
        LIMIT 8`,
      [weekAgo],
    ),
    safeRows(
      db,
      `SELECT COALESCE(stage, 'Lead') AS stage, count(*)::int AS count
         FROM deals
        GROUP BY COALESCE(stage, 'Lead')
        ORDER BY count DESC`,
    ),
    safeRows(db, `SELECT count(*)::int AS count FROM deal_candidates WHERE status = 'new'`),
    safeRows(
      db,
      `SELECT id, title, address, scheduled_for, status
         FROM viewings
        WHERE status = 'scheduled'
          AND scheduled_for >= ($1::date::timestamp AT TIME ZONE 'Europe/London')
          AND scheduled_for < (($2::date + 1)::timestamp AT TIME ZONE 'Europe/London')
        ORDER BY scheduled_for ASC
        LIMIT 10`,
      [day, next7],
    ),
    todayBriefing(db, { access: FULL_ACCESS, on: day }).catch(() => null),
  ]);

  const withAgent = properties.filter((p) => {
    const prof = operatingProfile(profilesSetting || {}, p.entity_id, p.id);
    return Boolean(p.letting_agent_id || prof?.agent);
  });
  const trackedProperties = properties.filter((p) => operatingProfile(profilesSetting || {}, p.entity_id, p.id)?.track === true);

  const expiredCompliance = complianceDue.filter((c) => c.next_due && c.next_due < day);
  const expiringCompliance = complianceDue.filter((c) => c.next_due && c.next_due >= day);

  return {
    asOf: day,
    portfolio: {
      activeProperties: properties.length,
      withLettingAgent: withAgent.length,
      trackingAgentPromises: trackedProperties.length,
      openProjects: openProjectsCountRows[0]?.count || 0,
      cashAvailable: briefing?.totals?.available ?? null,
      reserves: briefing?.totals?.reservedTotal ?? null,
      headline: briefing?.headline || null,
    },
    agentManagement: {
      openCommitments: commitments[0]?.total ?? 0,
      overdueCommitments: commitments[0]?.overdue_total ?? 0,
      commitments: commitments.map((c) => ({
        name: c.name,
        property: c.property_name || null,
        agent: c.agent_name || null,
        dueOn: c.due_on,
        overdue: Boolean(c.due_on && c.due_on < day),
      })),
      openFindings: findings.length,
      findings: findings.map((f) => ({
        kind: f.kind,
        title: f.title,
        property: f.property_name || null,
        agent: f.agent_name || null,
        amount: f.amount !== null && f.amount !== undefined ? Number(f.amount) : null,
      })),
    },
    rentLedger: {
      recordedRent:briefing?.rent?.incomplete ? null : briefing?.rent?.finance?.received ?? null,
      expectedRent:briefing?.rent?.planned ?? null,
      incomplete:briefing?.rent?.incomplete ?? true,
      issueCount: (rentIssues[0]?.total ?? 0)+(briefing?.rent?.checks?.length || 0),
      issues: [...(briefing?.rent?.checks || []), ...rentIssues.map((r) => ({
        property: r.property_name || null,
        month: r.period_month,
        dueOn: r.due_on,
        status: r.status,
        expected: Number(r.expected_amount || 0),
        received: Number(r.received_amount || 0),
      }))],
    },
    compliance: {
      expiredCount: expiredCompliance.length,
      dueWithin30DaysCount: expiringCompliance.length,
      items: complianceDue.map((c) => ({
        property: c.property_name || null,
        rule: c.rule_key,
        nextDue: c.next_due,
        expired: Boolean(c.next_due && c.next_due < day),
      })),
    },
    tasks: {
      overdueCount: overdueTasks[0]?.total ?? 0,
      dueTodayCount: todayTasks[0]?.total ?? 0,
      overdue: overdueTasks.map((t) => ({ name: t.name, dueOn: t.due_on, project: t.project_name, property: t.property_name || null })),
      dueToday: todayTasks.map((t) => ({ name: t.name, project: t.project_name, property: t.property_name || null })),
    },
    inbox: {
      pendingApprovals: approvals[0]?.total ?? 0,
      approvals: approvals.map((a) => ({ kind: a.kind, title: a.title })),
      unreadEmails: unreadEmails[0]?.total ?? 0,
      emails: unreadEmails.map((e) => ({ from: e.from_name || e.from_address, subject: e.subject || '(no subject)' })),
      unreadWhatsapp: openWhatsapp[0]?.total ?? 0,
      whatsapp: openWhatsapp.map((w) => ({ from: w.sender_name || w.thread_phone, snippet: w.snippet })),
      recentCalls: recentCalls.map((c) => ({ direction: c.direction, summary: c.summary })),
    },
    deals: {
      byStage: dealStages,
      newCandidates: candidateCountRows[0]?.count || 0,
      upcomingViewings: upcomingViewings.map((v) => ({ title: v.title, address: v.address || null, scheduledFor: v.scheduled_for })),
    },
  };
}

/** Pure deterministic summary so Maestro always gives accurate figures even with no AI synthesis configured. */
export function buildRuleSummary(facts) {
  const priorities = [];
  const watchouts = [];
  const parts = [];

  if (facts.rentLedger.issueCount > 0) {
    priorities.push(`${facts.rentLedger.issueCount} rent entr${facts.rentLedger.issueCount === 1 ? 'y needs' : 'ies need'} attention`);
    parts.push(`${facts.rentLedger.issueCount} rent issue${facts.rentLedger.issueCount === 1 ? '' : 's'}`);
  }
  if (facts.compliance.expiredCount > 0) {
    priorities.push(`${facts.compliance.expiredCount} compliance certificate${facts.compliance.expiredCount === 1 ? ' is' : 's are'} overdue`);
    parts.push(`${facts.compliance.expiredCount} overdue cert${facts.compliance.expiredCount === 1 ? '' : 's'}`);
  }
  if (facts.agentManagement.overdueCommitments > 0) {
    priorities.push(`${facts.agentManagement.overdueCommitments} agent promise${facts.agentManagement.overdueCommitments === 1 ? ' is' : 's are'} overdue`);
    parts.push(`${facts.agentManagement.overdueCommitments} overdue agent promise${facts.agentManagement.overdueCommitments === 1 ? '' : 's'}`);
  }
  if (facts.agentManagement.openFindings > 0) {
    watchouts.push(`${facts.agentManagement.openFindings} open letting-agent watchdog finding${facts.agentManagement.openFindings === 1 ? '' : 's'}`);
  }
  if (facts.compliance.dueWithin30DaysCount > 0) {
    watchouts.push(`${facts.compliance.dueWithin30DaysCount} certificate${facts.compliance.dueWithin30DaysCount === 1 ? '' : 's'} due within 30 days`);
  }
  if (facts.inbox.pendingApprovals > 0) {
    priorities.push(`${facts.inbox.pendingApprovals} approval${facts.inbox.pendingApprovals === 1 ? ' waits' : 's wait'} for your review`);
  }
  if (facts.tasks.overdueCount > 0) {
    watchouts.push(`${facts.tasks.overdueCount} overdue task${facts.tasks.overdueCount === 1 ? '' : 's'}`);
  }
  if (facts.inbox.unreadWhatsapp > 0 || facts.inbox.unreadEmails > 0) {
    watchouts.push(`${facts.inbox.unreadEmails} unread email${facts.inbox.unreadEmails === 1 ? '' : 's'} and ${facts.inbox.unreadWhatsapp} unread WhatsApp message${facts.inbox.unreadWhatsapp === 1 ? '' : 's'}`);
  }

  const headline = parts.length
    ? `${facts.portfolio.activeProperties} active propert${facts.portfolio.activeProperties === 1 ? 'y' : 'ies'}: ${parts.join(', ')}.`
    : `${facts.portfolio.activeProperties} active propert${facts.portfolio.activeProperties === 1 ? 'y' : 'ies'} with no overdue rent, certificates, or agent promises.`;

  const agentStatus = facts.agentManagement.openCommitments || facts.agentManagement.openFindings
    ? `${facts.agentManagement.openCommitments} open agent promise${facts.agentManagement.openCommitments === 1 ? '' : 's'} (${facts.agentManagement.overdueCommitments} overdue) and ${facts.agentManagement.openFindings} watchdog finding${facts.agentManagement.openFindings === 1 ? '' : 's'}.`
    : `No open agent promises or watchdog findings across ${facts.portfolio.withLettingAgent} managed propert${facts.portfolio.withLettingAgent === 1 ? 'y' : 'ies'}.`;

  const summary = [headline, agentStatus, priorities.length ? `Top priorities: ${priorities.join('; ')}.` : 'Nothing urgent flagged.'].join(' ');

  return { headline, summary, topPriorities: priorities.slice(0, 6), agentStatus, watchouts: watchouts.slice(0, 6) };
}

export async function refreshMaestroBrief(
  db,
  { trigger = 'manual', actor = 'maestro', useAi = undefined, fetchImpl = fetch, env = process.env, day = today(), resolveAi = null } = {},
) {
  const cfg = await getMaestroSettings(db, env);
  const facts = await collectMaestroFacts(db, { day });
  const ruleSummary = buildRuleSummary(facts);
  let via = 'rules';
  let agentId = null;
  let synthesis = { ...ruleSummary };

  const shouldUseAi = useAi !== undefined ? Boolean(useAi) : cfg.useAiSynthesis;
  if (shouldUseAi) {
    let ai = null;
    try {
      if (resolveAi) {
        ai = await resolveAi();
      } else {
        const { resolveAiForFunction } = await import('./hermes.js');
        ai = await resolveAiForFunction(db, 'maestro', { env });
      }
      agentId = ai?.agentId || null;
    } catch {
      ai = null;
    }
    if (ai?.url && ai?.model) {
      try {
        // Only reuse a scheduled synthesis when all facts (including the day), model
        // and assigned agent still match. A manual refresh always asks the provider.
        const previous=trigger==='scheduled' && agentId ? (await db.query(
          `SELECT synthesis FROM (SELECT facts,via,agent_id,synthesis FROM maestro_snapshots
            ORDER BY created_at DESC LIMIT 1) last_brief
           WHERE via='ai' AND agent_id=$1 AND facts=$2::jsonb AND synthesis->>'model'=$3`,
          [agentId,JSON.stringify(facts),ai.model])).rows[0]?.synthesis : null;
        const out = previous || await chatJson({
          db,
          ai,
          fetchImpl,
          actor,
          job: 'maestro_brief',
          maxTokens: 900,
          system: [
            'You are Property Maestro, a calm, sharp UK property portfolio chief of staff.',
            'Synthesise the provided live JSON snapshot of property managers, agent commitments, watchdog findings, rent ledger, compliance, tasks, inbox, and deals.',
            'Make "headline" one concise, single-line piece of advice, guidance, or the single most critical update right now across your whole memory and sub-agent stack (max 140 characters).',
            'Use plain UK English. Never invent numbers, dates, names, or facts not present in the JSON.',
            'Return ONLY valid JSON: {"headline": string, "summary": string, "topPriorities": string[], "agentStatus": string, "watchouts": string[]}.',
          ].join(' '),
          user: JSON.stringify(facts),
        });
        if (out && typeof out === 'object' && (out.headline || out.summary)) {
          via = 'ai';
          synthesis = {
            model:ai.model, reused:Boolean(previous),
            headline: String(out.headline || ruleSummary.headline).slice(0, 240),
            summary: String(out.summary || ruleSummary.summary).slice(0, 1200),
            topPriorities: Array.isArray(out.topPriorities)
              ? out.topPriorities.map((x) => String(x).slice(0, 220)).filter(Boolean).slice(0, 6)
              : ruleSummary.topPriorities,
            agentStatus: String(out.agentStatus || ruleSummary.agentStatus).slice(0, 500),
            watchouts: Array.isArray(out.watchouts)
              ? out.watchouts.map((x) => String(x).slice(0, 220)).filter(Boolean).slice(0, 6)
              : ruleSummary.watchouts,
          };
        }
      } catch (err) {
        synthesis = { ...ruleSummary, aiError: err?.message || 'AI synthesis unavailable' };
      }
    }
  }

  const row = (await db.query(
    `INSERT INTO maestro_snapshots (id, trigger, via, agent_id, headline, summary, facts, synthesis)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
     RETURNING *`,
    [newId(), trigger, via, agentId, synthesis.headline, synthesis.summary, JSON.stringify(facts), JSON.stringify(synthesis)],
  )).rows[0];

  await db.query(
    `DELETE FROM maestro_snapshots
      WHERE id NOT IN (SELECT id FROM maestro_snapshots ORDER BY created_at DESC LIMIT $1)`,
    [MAX_SNAPSHOTS_KEPT],
  ).catch(() => {});

  if (trigger === 'manual') {
    await audit(db, { actor, action: 'refresh', recordType: 'maestro_snapshots', recordId: row.id, after: { via, headline: row.headline } });
  }
  return row;
}

export async function latestMaestroBrief(
  db,
  { maxAgeMinutes = null, refreshIfStale = false, fetchImpl = fetch, env = process.env } = {},
) {
  const row = (await db.query('SELECT * FROM maestro_snapshots ORDER BY created_at DESC LIMIT 1')).rows[0] || null;
  if (!refreshIfStale) return row;
  const ageMs = row ? Date.now() - new Date(row.created_at).getTime() : Infinity;
  const stale = !row || (maxAgeMinutes !== null && ageMs > maxAgeMinutes * 60000);
  if (!stale) return row;
  // Fast deterministic refresh so chat/voice never waits on a second LLM call.
  return refreshMaestroBrief(db, { trigger: 'auto_facts', actor: 'maestro', useAi: false, fetchImpl, env });
}

export async function maestroPromptContext(db, { voiceMode = false } = {}) {
  const snapshot = await latestMaestroBrief(db, { maxAgeMinutes: 15, refreshIfStale: true });
  const {assistantName,tone}=normalizeMaestroSettings(await setting(db,'maestro'));
  const sysParts = [
    'You are Property Maestro, the owner’s senior UK property portfolio advisor and orchestrator across all property management agents, rent ledger, compliance, maintenance, inbox, and deals.',
    'Ground every figure, date, property, and letting-agent claim strictly in the snapshot JSON or tool lookups. If something is missing or unknown, say so honestly.',
    'Use crisp UK English. Give decisive, prioritised guidance on what needs attention first.',
    'Your conversational name is '+JSON.stringify(assistantName)+'.',
    tone==='analytical'?'Explain assumptions and trade-offs with supporting figures.':
      tone==='supportive'?'Be warm and encouraging, with clear next steps.':'Lead with the decision and keep the answer concise.',
  ];
  if (voiceMode) {
    sysParts.push(
      'VOICE MODE: Your reply will be spoken aloud. Respond in 2 to 4 short, natural spoken sentences unless the owner asks for a full breakdown. Do not use markdown, bullet points, asterisks, hashtags, URLs, or raw IDs.',
    );
  }
  const compact = snapshot
    ? {
        snapshotAt: snapshot.created_at,
        via: snapshot.via,
        headline: snapshot.headline,
        summary: snapshot.summary,
        // Headline and summary are already present. Never send internal provider errors.
        synthesis: { topPriorities: snapshot.synthesis?.topPriorities, watchouts: snapshot.synthesis?.watchouts, agentStatus: snapshot.synthesis?.agentStatus },
        facts: snapshot.facts,
      }
    : null;
  return {
    system: sysParts.join(' '),
    briefJson: JSON.stringify(compact),
  };
}

export async function synthesizeSpeech(db, { text, voice, rate, provider } = {}, { fetchImpl = fetch, env = process.env } = {}) {
  const cleanText = String(text || '').trim().slice(0, 4000);
  if (!cleanText) throw badRequest('Nothing to speak.');
  const cfg = await getMaestroSettings(db, env);
  if (provider && provider !== cfg.voiceProvider) throw badRequest('Voice settings changed. Reopen Maestro.');
  if (cfg.voiceProvider === 'local' && voice && voice !== cfg.localVoice)
    throw badRequest('The saved voice changed. Reopen Maestro to use it.');
  if (cfg.voiceProvider === 'local') return localSpeech(cleanText, cfg, {fetchImpl, env});
  const base = validHttpUrl(cfg.ttsUrl);
  if (!base) {
    throw badRequest('Server TTS endpoint is not configured. Set an OpenAI-compatible TTS URL in Settings › AI and Hermes.');
  }
  const endpoint = /\/audio\/speech$/i.test(base)
    ? base
    : /\/v1$/i.test(base)
      ? `${base}/audio/speech`
      : `${base}/v1/audio/speech`;
  const keyRow = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [TTS_SECRET_NAME])).rows[0];
  const apiKey = keyRow ? open(keyRow.value) : '';
  const speedRaw = rate !== undefined ? Number(rate) : cfg.voiceRate;
  const speed = Number.isFinite(speedRaw) ? Math.min(1.4, Math.max(0.7, speedRaw)) : 1.0;

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.ttsModel || 'tts-1',
        voice: String(voice || cfg.ttsVoice || 'onyx').trim().slice(0, 80),
        input: cleanText,
        response_format: 'mp3',
        speed,
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    throw new HttpError(502, `Could not reach TTS server: ${err.message}`);
  }
  if (!res.ok) {
    throw new HttpError(502, `TTS server replied ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') || 'audio/mpeg';
  return { buffer: buf, contentType };
}
