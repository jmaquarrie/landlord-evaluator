import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { operatingProfile } from '../../../src/lib/propertyOperations.js';
import { createRecord } from './records.js';
import { FULL_ACCESS } from './access.js';
import { setting } from './settings.js';
import { today } from './ids.js';
import { notFound } from './errors.js';

const access = { ...FULL_ACCESS, actor: 'property-manager' };
const addDays = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);

export function promiseIn(text, day, chase) {
  const fresh = String(text || '').split(/\n(?:>|On .+wrote:|From:|---+Original Message)/i)[0];
  const line = fresh
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .find((s) =>
      /\b(?:(?:we|i|agent)\s*(?:will|['’]ll|agreed to|promised to)|promised to)\s+(?:send|confirm|arrange|book|inspect|provide|forward|repair|fix|pay|chase|call|check|update|obtain)\b/i.test(
        s,
      ),
    );
  if (!line) return null;
  const uk = line.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  const date = uk ? [uk[3],uk[2].padStart(2,'0'),uk[1].padStart(2,'0')].join('-') : line.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
  const weekday = line.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)?.[1];
  const offset =
    weekday &&
    ('sunday monday tuesday wednesday thursday friday saturday'.split(' ').indexOf(weekday.toLowerCase()) -
      new Date(day).getUTCDay() +
      7) %
      7;
  const due =
    date && Number.isFinite(Date.parse(date)) && addDays(date, 0) === date
      ? date
      : addDays(day, /\btomorrow\b/i.test(line) ? 1 : /\btoday\b/i.test(line) ? 0 : weekday ? offset || 7 : chase);
  const action = line
    .match(/\b(send|confirm|arrange|book|inspect|provide|forward|repair|fix|pay|chase|call|check|update|obtain)\b/i)[1]
    .toLowerCase();
  return { action, due };
}

// Only linked messages from the selected agent. No LLM, automatic acceptance or outbound mail.
export async function capturePromises(db, profiles, day) {
  if (!Object.values(profiles || {}).some((v) => v?.track === true)) return;
  const homes = (await db.query("SELECT id,entity_id,letting_agent_id FROM properties WHERE status <> 'sold'")).rows;
  for (const home of homes) {
    const profile = operatingProfile(profiles, home.entity_id, home.id);
    const agent = home.letting_agent_id || profile.agent;
    if (!profile.track || !agent) continue;
    const sources = (
      await db.query(
        `WITH sources AS (
      SELECT id,'email' kind,received_at at_time,body_text body FROM emails
        WHERE property_id=$1 AND contact_id=$2 AND direction='in' AND status<>'ignored'
      UNION ALL SELECT id,'whatsapp',received_at,body FROM whatsapp_messages
        WHERE property_id=$1 AND contact_id=$2 AND direction='in'
      UNION ALL SELECT id,'call',started_at,summary FROM call_records
        WHERE property_id=$1 AND contact_id=$2 AND provider<>'mock'
      UNION ALL SELECT id,'meeting',happened_at,summary FROM contact_activities
        WHERE property_id=$1 AND contact_id=$2 AND kind='meeting')
      SELECT id,kind,at_time,left(body,4000) body FROM sources
      WHERE at_time >= (($3::date - 7)::timestamp AT TIME ZONE 'Europe/London') AND at_time < (($3::date + 1)::timestamp AT TIME ZONE 'Europe/London')
        AND NOT EXISTS (SELECT 1 FROM tasks WHERE data ? 'promiseKey' AND data->>'promiseKey'=kind||':'||sources.id)
      ORDER BY at_time DESC LIMIT 300`,
        [home.id, agent, day],
      )
    ).rows;
    for (const source of sources) {
      const promise = promiseIn(source.body, today(new Date(source.at_time)), profile.chase);
      if (!promise) continue;
      await db.transaction(async (tx) => {
        await tx.query('SELECT id FROM properties WHERE id=$1 FOR UPDATE', [home.id]);
        const key = source.kind + ':' + source.id;
        if (
          (await tx.query("SELECT id FROM tasks WHERE data ? 'promiseKey' AND data->>'promiseKey'=$1", [key])).rows
            .length
        )
          return;
        const project =
          (
            await tx.query(
              "SELECT id FROM projects WHERE property_id=$1 AND data->>'type'='agent_commitments' AND deleted_at IS NULL",
              [home.id],
            )
          ).rows[0] ||
          (await createRecord(
            tx,
            'projects',
            {
              name: 'Agent commitments',
              property_id: home.id,
              entity_id: home.entity_id,
              data: { type: 'agent_commitments' },
            },
            { access },
          ));
        await createRecord(
          tx,
          'tasks',
          {
            project_id: project.id,
            name: 'Check agent promise · ' + promise.action + ' (' + source.kind + ')',
            due_on: promise.due,
            owner_contact_id: agent,
            description: 'Source: ' + key + '\nConfirm the outcome before marking done.',
            data: { promiseKey: key, agent, source: source.kind, sourceId: source.id },
          },
          { access },
        );
      });
    }
  }
}

export async function operations(db, id, day = today()) {
  const home = (await db.query('SELECT * FROM properties WHERE id=$1', [id])).rows[0];
  if (!home) throw notFound('Property not found');
  const profiles = await setting(db, 'property_operations');
  const profile = operatingProfile(profiles, home.entity_id, id);
  const rows = async (sql) => (await db.query(sql, [id])).rows;
  const promises =
    await rows(`SELECT t.id,t.project_id,t.name,t.due_on,t.data,t.done_at FROM tasks t JOIN projects j ON j.id=t.project_id
    WHERE j.property_id=$1 AND j.deleted_at IS NULL AND t.data ? 'promiseKey' ORDER BY t.done_at NULLS FIRST,t.due_on LIMIT 50`);
  // Keep private correspondence out of ordinary tasks, which can be shared with a contractor.
  const evidence = !promises.length
    ? []
    : await rows(`WITH sources AS (
    SELECT 'email:'||id AS key,contact_id,body_text AS body FROM emails WHERE property_id=$1 AND direction='in'
    UNION ALL SELECT 'whatsapp:'||id,contact_id,body FROM whatsapp_messages WHERE property_id=$1 AND direction='in'
    UNION ALL SELECT 'call:'||id,contact_id,summary FROM call_records WHERE property_id=$1
    UNION ALL SELECT 'meeting:'||id,contact_id,summary FROM contact_activities WHERE property_id=$1)
    SELECT s.key,left(s.body,500) AS excerpt FROM sources s JOIN tasks t ON t.data->>'promiseKey'=s.key AND t.data->>'agent'=s.contact_id
    JOIN projects j ON j.id=t.project_id WHERE j.property_id=$1 AND t.done_at IS NULL AND j.deleted_at IS NULL LIMIT 50`);
  const excerpts = new Map(evidence.map((e) => [e.key, e.excerpt]));
  for (const t of promises) t.excerpt = excerpts.get(t.data.promiseKey);
  const rents =
    await rows(`SELECT due_on,status,expected_amount,received_amount,discrepancy_flags FROM rent_ledger_entries
    WHERE NOT EXISTS(SELECT 1 FROM freeagent_connections fc WHERE fc.entity_id=rent_ledger_entries.entity_id) AND property_id=$1 AND due_on<=CURRENT_DATE ORDER BY due_on DESC LIMIT 12`);
  const tenancy = (
    await rows(
      "SELECT rent,rent_due_day,rent_frequency FROM tenancies WHERE property_id=$1 AND status IN ('current','periodic') ORDER BY start_on DESC LIMIT 1",
    )
  )[0];
  const checks = (
    await db.query(
      `SELECT c.rule_key,c.status,c.next_due FROM compliance_items c JOIN properties p ON p.id=c.property_id
    WHERE c.property_id=$1 AND c.status<>'not_needed' AND ${certificateCounts('c')} AND NOT ${certificateWaits('c', 'p', '$2::date', '$3')}
    ORDER BY c.next_due`,
      [id, day, letOnlyKeys(await setting(db, 'compliance_rules'))],
    )
  ).rows;
  const repairs =
    await rows(`SELECT j.id,j.name,m.paused,m.needs FROM maintenance_jobs m JOIN projects j ON j.id=m.project_id
    WHERE j.property_id=$1 AND j.deleted_at IS NULL AND m.closed_at IS NULL`);
  const issues = checks.filter((c) => c.status === 'missing' || (c.next_due && c.next_due <= addDays(day, 30)));
  const overdue = promises.filter((t) => !t.done_at && t.due_on <= day);
  const unpaid = rents.filter((r) => ['part_paid', 'arrears'].includes(r.status));
  const gap = unpaid.reduce((n, r) => n + Math.max(0, r.expected_amount - r.received_amount), 0);
  const flags = rents.filter((r) => r.discrepancy_flags?.length);
  const monthly = tenancy?.rent_frequency === 'monthly' && Number(tenancy.rent);
  const gross = monthly && home.purchase_price > 0 ? (monthly * 1200) / home.purchase_price : null;
  const finance = [
    flags.length && flags.length + ' rent discrepancies',
    gross && gross < profile.yield && 'Gross yield ' + gross.toFixed(1) + '% below target',
    monthly && monthly < profile.rent && 'Rent below target',
    profile.due && tenancy && tenancy.rent_due_day !== profile.due && 'Check rent day',
  ].filter(Boolean);
  const items = [
    ['Rent', gap ? '£' + gap.toFixed(2) + ' short' : rents[0]?.status || 'No ledger evidence', 'tenancy', gap > 0],
    [
      'Compliance',
      issues.length
        ? issues.length + ' missing or due within 30 days'
        : checks.length
          ? 'No upcoming deadlines'
          : 'No checks recorded',
      'compliance',
      !!issues.length,
    ],
    [
      'Repairs',
      repairs.length
        ? repairs[0].name + (repairs[0].paused ? ' · paused' : repairs[0].needs ? ' · ' + repairs[0].needs : '')
        : 'No active repair jobs',
      'maintenance',
      repairs.some((r) => r.paused || r.needs),
    ],
    [
      'Promises',
      overdue.length ? overdue.length + ' to follow up' : promises.filter((t) => !t.done_at).length + ' open',
      'activity',
      !!overdue.length,
    ],
    [
      'Finance',
      finance.join(' · ') || (rents.length ? 'No rent exceptions' : 'Check ledger'),
      'money',
      !!finance.length,
    ],
  ];
  const recent = (
    await rows(`SELECT r.id,r.status,r.started_at,c.name FROM recipe_runs r JOIN recipes c ON c.id=r.recipe_id
    WHERE r.property_id=$1 AND NOT r.dry_run ORDER BY r.started_at DESC LIMIT 1`)
  )[0];
  const next = [
    ...promises
      .filter((t) => !t.done_at)
      .map((t) => ({ title: t.name, date: t.due_on, path: '/tasks/' + t.project_id + '/' + t.id })),
    ...checks.map((c) => ({
      title: c.rule_key.replaceAll('_', ' '),
      date: c.next_due,
      path: '/property/' + id + '/compliance',
    })),
  ]
    .filter((e) => e.date)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const relevant = Object.fromEntries(
    ['account', 'entity:' + home.entity_id, 'property:' + id].filter((k) => profiles?.[k]).map((k) => [k, profiles[k]]),
  );
  return {
    items,
    promises,
    profile,
    recent,
    next,
    profiles: relevant,
    agent: home.letting_agent_id || profile.agent,
    day,
  };
}
