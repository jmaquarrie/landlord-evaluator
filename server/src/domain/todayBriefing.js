import { groupBy } from '../../../src/lib/groupBy.js';
import { addMonthsYm } from '../../../src/lib/ukDate.js';
// Dedicated single-round-trip payload for the unified Business briefing on Today.
// Replaces three separate calls (/api/investor, /api/reports/net-worth, /api/reports/books)
// and skips unrelated deal appraisal, recipe, email and team calculations.
import { RENT_EXPECTED } from './rentLedger.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { milestoneStage } from '../../../src/lib/defaults.js';
import { requireOwner } from './access.js';
import { can } from './areaRules.js';
import { bookLines } from './books.js';
import { headroom, projectFunding } from './capital.js';
import { badRequest } from './errors.js';
import { isIncome, performanceLine } from './ledgerPolicy.js';
import { netWorth } from './networth.js';
import { upcomingLoanRenewals, weekKeyOf } from './review.js';
import { latestSettings } from './settings.js';
import { ownerReserve } from '../../../src/lib/reserves.js';
import { readState } from './state.js';
import { rentPosition } from './financePosition.js';
import { liveOn, monthlyRent } from './tenancies.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const gbp = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
const daysBetween = (fromIso, toIso) =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);

const TONE_RANK = { danger: 0, warning: 1, accent: 2, neutral: 3 };
const NON_VACANT_STATUSES = new Set(['sold', 'refurb', 'pipeline', 'buying']);

function threeMonthSeries(lines, monthKeys, propertyId) {
  const buckets = new Map(monthKeys.map((month) => [month, { month, income: 0, costs: 0 }]));
  for (const l of lines) {
    if (propertyId && l.property_id !== propertyId) continue;
    if (l.capital_or_revenue === 'capital') continue;
    const b = buckets.get(String(l.date).slice(0, 7));
    if (!b) continue;
    const amt = Number(l.amount) || 0;
    if (isIncome(l)) b.income += amt;
    else b.costs += -amt;
  }
  return monthKeys.map((month) => {
    const b = buckets.get(month);
    const income = round2(b.income);
    const costs = round2(b.costs);
    return { month, income, costs, net: round2(income - costs) };
  });
}

export async function todayBriefing(
  db,
  access,
  { entity_id: entityId = null, property_id: propertyId = null } = {},
  now = new Date(),
) {
  requireOwner(access);

  const canWork = can(access, 'work');
  const canDeals = can(access, 'deals');
  const canProperties = can(access, 'properties');

  const on = calendarDay(now);
  const curYm = on.slice(0, 7);
  const m1Ym = addMonthsYm(curYm, -1);
  const m2Ym = addMonthsYm(curYm, -2);
  const monthKeys = [m2Ym, m1Ym, curYm];
  const curStart = `${curYm}-01`;
  const m2Start = `${m2Ym}-01`;
  const currentWeekKey = weekKeyOf(now);

  let scopeType = 'all';
  let scopeId = '';
  let scopeLabel = 'All entities';
  let requestedEntityIds = null;

  if (propertyId) {
    const prop = (await db.query('SELECT id, entity_id, name FROM properties WHERE id = $1', [propertyId])).rows[0];
    if (!prop) throw badRequest('Property not found');
    scopeType = 'property';
    scopeId = prop.id;
    scopeLabel = prop.name;
    requestedEntityIds = prop.entity_id ? [prop.entity_id] : [];
  } else if (entityId) {
    const ent = (await db.query('SELECT id, name FROM entities WHERE id = $1 AND archived_at IS NULL', [entityId])).rows[0];
    if (!ent) throw badRequest('Choose an active entity');
    scopeType = 'entity';
    scopeId = ent.id;
    scopeLabel = ent.name;
    requestedEntityIds = [ent.id];
  }

  const activeEntities = (
    await db.query(
      `SELECT e.id, e.name, e.kind, e.color, e.cash_balance, e.cash_balance_on,
              f.entity_id AS connected, f.last_sync_at, (f.last_error IS NOT NULL OR f.books_note IS NOT NULL) AS sync_issue
         FROM entities e LEFT JOIN freeagent_connections f ON f.entity_id=e.id
        WHERE e.archived_at IS NULL ${requestedEntityIds ? 'AND e.id = ANY($1)' : ''} ORDER BY e.name`,
      requestedEntityIds ? [requestedEntityIds] : [],
    )
  ).rows;

  const ids = activeEntities.map((e) => e.id);
  if (!ids.length) {
    return {
      asOf: on, profit: null, sources: [],
      month: curYm,
      scope: { type: scopeType, id: scopeId, label: scopeLabel },
      totals: {
        bankCash: null,
        reserve: 0,
        committed: 0,
        reservedTotal: 0,
        available: null,
        hasIncompleteCosts: false,
        equity: null,
        value: 0,
        debt: 0,
        ltv: null,
        propertyCount: 0,
      },
      rent: { planned: 0, byEntity: [], expected: 0, received: 0, arrears: 0, arrearsCount: 0, entryCount: 0, collectedPct: null },
      entities: [],
      properties: [],
      watchlist: [],
      cashflow: {
        months: monthKeys.map((month) => ({ month, income: 0, costs: 0, net: 0 })),
        current: { month: curYm, income: 0, costs: 0, net: 0 },
      },
      weekly: { summary: null, currentWeekKey, hasCurrentWeek: false },
    };
  }

  const rentParams = [ids, curYm];
  const rentWhere = ['r.entity_id = ANY($1)', "(r.period_month = $2 OR (r.period_month < $2 AND r.status IN ('arrears','part_paid','due','upcoming')))"];
  if (propertyId) rentWhere.push(`r.property_id = $${rentParams.push(propertyId)}`);

  const propParams = [ids];
  const propWhere = ['entity_id = ANY($1)', "status <> 'sold'"];
  if (propertyId) propWhere.push(`id = $${propParams.push(propertyId)}`);

  const [
    nw,
    projects,
    settings,
    lines,
    localRentRows,
    renewals,
    weeklyRow,
    propRowsForWatch,
    dealState,
  ] = await Promise.all([
    netWorth(db, { at: on, entityIds: ids }),
    projectFunding(db, ids, on),
    latestSettings(db, on),
    bookLines(db, { ids, from: m2Start, to: on, connected: new Set(activeEntities.filter(e => e.connected).map(e => e.id)) }),
    db.query(
      `SELECT r.id, r.property_id, r.entity_id, r.period_month, r.due_on,
              r.expected_amount, r.received_amount, r.status, p.name AS property_name
         FROM rent_ledger_entries r
         JOIN properties p ON p.id = r.property_id
         JOIN tenancies t ON t.id = r.tenancy_id
        WHERE ${RENT_EXPECTED} AND ${rentWhere.join(' AND ')}
        ORDER BY r.due_on ASC, p.name ASC`,
      rentParams,
    ).then((res) => res.rows),
    upcomingLoanRenewals(db, { entityIds: ids, propertyId, days: 180, on }),
    db.query(
      `SELECT id, week_key, scope_type, scope_id, generated_at, summary
         FROM weekly_summaries
        WHERE scope_type = $1 AND scope_id = $2
        ORDER BY (week_key = $3) DESC, generated_at DESC
        LIMIT 1`,
      [scopeType, scopeId, currentWeekKey],
    ).then((res) => res.rows[0] || null),
    canProperties
      ? db.query(`SELECT id, name, entity_id, status FROM properties WHERE ${propWhere.join(' AND ')} ORDER BY name`, propParams).then((res) => res.rows)
      : Promise.resolve([]),
    canDeals && !propertyId ? readState(db) : Promise.resolve(null),
  ]);

  const tenancies = canProperties && propRowsForWatch.length
    ? (await db.query(
      "SELECT id, property_id, status, rent, rent_frequency, start_on, ended_on FROM tenancies WHERE property_id = ANY($1) AND status <> 'ended'",
      [propRowsForWatch.map((p) => p.id)],
    )).rows
    : [];

  // Build these once. Scanning the whole portfolio for each property or entity
  // made the briefing progressively more expensive as a portfolio grew.
  const projectsByEntity = groupBy(projects, 'entity_id');
  const entities = nw.entities.map((e) => {
    const bankCash = e.cashKnown ? Number(e.cash) : null;
    const { reserve } = ownerReserve(settings.reserves, e.properties);
    const room = headroom({ cash: bankCash }, reserve, projectsByEntity.get(e.entity_id) || []);
    const available = room.availableToday ?? room.knownHeadroom;
    return {
      entity_id: e.entity_id,
      name: e.name,
      color: e.color,
      bankCash,
      cashSource: e.cashSource,
      reserve,
      committed: room.committed,
      reservedTotal: round2(reserve + room.committed),
      available,
      incompleteCount: room.incomplete.length,
      incomplete: canWork ? room.incomplete : [],
    };
  });

  // Share the same scoped ledger snapshot for both the monthly cards and trend.
  const curByProp = new Map();
  for (const line of lines) {
    if (line.date < curStart || line.capital_or_revenue === 'capital') continue;
    const item = curByProp.get(line.property_id) || { income: 0, costs: 0 };
    if (isIncome(line)) item.income += Number(line.amount);
    else item.costs -= Number(line.amount);
    curByProp.set(line.property_id, item);
  }
  const properties = nw.entities
    .flatMap((e) => e.properties.map((p) => {
      const b = curByProp.get(p.property_id);
      const monthIncome = round2(b?.income || 0);
      const monthCosts = round2(b?.costs || 0);
      return {
        property_id: p.property_id,
        entity_id: e.entity_id,
        entityName: e.name,
        entityColor: e.color,
        name: p.name,
        value: p.value,
        debt: p.debtKnown ? p.debt : null,
        equity: p.debtKnown ? p.equity : null,
        ltv: p.ltv,
        monthIncome,
        monthCosts,
        monthNet: round2(monthIncome - monthCosts),
        monthBooked: Boolean(b && (b.income || b.costs)),
      };
    }))
    .filter((p) => !propertyId || p.property_id === propertyId);

  const linked = new Set(activeEntities.filter(e=>e.connected).map(e=>e.id));
  const position = linked.size && canProperties ? await rentPosition(db,{ids:[...linked],day:on,propertyId,postings:lines}) : null;
  const rentRows = [...localRentRows.filter(r=>!linked.has(r.entity_id)), ...(position?.rows || []).map(r=>({
    id:r.property_id || r.entity_id,property_name:r.property_name,entity_id:r.entity_id,property_id:r.property_id,
    period_month:curYm,due_on:r.due,expected_amount:r.expected,received_amount:r.received,
    status:r.review && !r.reason && ['Overdue','Part paid'].includes(r.status) ? 'arrears' : 'paid',
  }))];
  const nonWaivedRent = rentRows.filter((r) => r.period_month === curYm && r.status !== 'waived');
  // Group the very same ledger periods as the headline. A bank line can
  // represent several homes or an agent payout and must not be added again.
  const rentTotals = rows => ({
    expected: round2(rows.reduce((sum, row) => sum + Number(row.expected_amount), 0)),
    received: round2(rows.reduce((sum, row) => sum + Number(row.received_amount), 0)),
  });
  const { expected: rentExpected, received: rentReceived } = rentTotals(nonWaivedRent);
  function breakdown(entries, totals) {
    const byOwner = groupBy(entries, 'entity_id');
    return activeEntities.filter(e => byOwner.has(e.id)).map(({ id, name }) => {
      const rows = byOwner.get(id);
      const homes = canProperties ? Array.from(groupBy(rows, 'property_id'), ([propertyId, items]) => ({
        id: propertyId, name: items[0].property_name || 'Unassigned', ...totals(items),
      })).sort((a, b) => a.name.localeCompare(b.name)) : [];
      return { id, name, ...totals(rows), homes };
    });
  }
  const byEntity = breakdown(nonWaivedRent, rentTotals);
  // Today only counts synced FreeAgent rent. General books may also contain manual income.
  const scopedMonth = lines.filter(l => l.date >= curStart && (!propertyId || propertyId === l.property_id));
  const postings = scopedMonth.filter(l => performanceLine(l, 'rent'));
  const booked = rows => ({ received: round2(rows.reduce((s, l) => s + Number(l.amount), 0)) });
  const finance = postings.length ? { ...booked(postings), byEntity: breakdown(postings, booked) } : null;
  const grace = Number(settings.rent_ledger?.graceDays ?? 5);
  const arrearsEntries = rentRows.filter((r) => !['paid','waived'].includes(r.status)
    && daysBetween(r.due_on, on) > grace && Number(r.expected_amount) > Number(r.received_amount));
  const rentArrears = round2(
    arrearsEntries.reduce((s, r) => s + Math.max(0, (Number(r.expected_amount) || 0) - (Number(r.received_amount) || 0)), 0),
  );
  const monthly = scopedMonth.filter(l => performanceLine(l, 'profit'));
  const byOwner=groupBy(monthly,'entity_id');
  const rentByOwner=groupBy(postings,'entity_id');
  const contributions=activeEntities.map(({id,name,color})=>({
    id,name,color,
    equity: properties.filter(p => p.entity_id === id).reduce((sum,p) => sum == null || p.equity == null ? null : sum + p.equity, 0),
    rent:booked(rentByOwner.get(id)||[]).received,
    profit:round2((byOwner.get(id)||[]).reduce((sum,l)=>sum+Number(l.amount),0)),
  }));
  const rent = {
    byEntity, finance, contributions,
    checks:position?.rows.filter(r=>r.review).map(r=>({property:r.property_name,status:r.status,why:r.reason,dueOn:r.due,expected:r.expected,received:r.received})) || [],
    incomplete:Boolean(position?.accounts.some(a=>a.warning)),
    planned: round2(liveOn(tenancies, on).filter(t => t.status !== 'upcoming' || t.start_on)
      .reduce((sum, t) => sum + (monthlyRent(t) || 0), 0)),
    expected: rentExpected,
    received: rentReceived,
    arrears: rentArrears,
    arrearsCount: arrearsEntries.length,
    entryCount: nonWaivedRent.length,
    collectedPct: rentExpected > 0 ? Math.round((rentReceived / rentExpected) * 100) : null,
  };

  const knownBank = entities.filter((e) => e.bankCash != null);
  const knownAvail = entities.filter((e) => e.available != null);
  const knownProps = properties.filter((p) => p.equity != null);
  const totalValue = properties.some((p) => p.value == null) ? null : round2(properties.reduce((s, p) => s + (p.value || 0), 0));
  const totalDebt = properties.some((p) => p.debt == null) ? null : round2(properties.reduce((s, p) => s + (p.debt || 0), 0));
  const totalReserve = round2(entities.reduce((s, e) => s + e.reserve, 0));
  const totalCommitted = round2(entities.reduce((s, e) => s + e.committed, 0));

  const totals = {
    bankCash: knownBank.length && knownBank.length === entities.length ? round2(knownBank.reduce((s, e) => s + e.bankCash, 0)) : null,
    reserve: totalReserve,
    committed: totalCommitted,
    reservedTotal: round2(totalReserve + totalCommitted),
    available: knownAvail.length && knownAvail.length === entities.length ? round2(knownAvail.reduce((s, e) => s + e.available, 0)) : null,
    hasIncompleteCosts: entities.some((e) => e.incompleteCount > 0),
    equity: knownProps.length && knownProps.length === properties.length ? round2(knownProps.reduce((s, p) => s + p.equity, 0)) : null,
    value: totalValue,
    debt: totalDebt,
    ltv: totalValue > 0 && totalDebt != null ? Math.round((totalDebt / totalValue) * 1000) / 10 : null,
    propertyCount: properties.length,
  };

  const months = threeMonthSeries(lines, monthKeys, propertyId);
  const current = months[months.length - 1] || { month: curYm, income: 0, costs: 0, net: 0 };

  const watchlist = [];

  // 1. Rent arrears
  for (const r of arrearsEntries) {
    const unpaid = round2(Math.max(0, (Number(r.expected_amount) || 0) - (Number(r.received_amount) || 0)));
    const daysLate = r.due_on ? daysBetween(r.due_on, on) : 0;
    const timing = daysLate > 0 ? `${daysLate} day${daysLate === 1 ? '' : 's'} overdue` : 'part paid';
    watchlist.push({
      key: `arrears:${r.id}`,
      kind: 'arrears',
      tone: 'danger',
      title: `${r.property_name} · Check outstanding rent`,
      detail: `${gbp(unpaid)} unpaid · ${timing}`,
      href: '#/finance/rent-ledger',
    });
  }

  // 2. Refurb / active projects over budget (gated by 'work')
  if (canWork) {
    for (const p of projects) {
      if (propertyId && p.property_id !== propertyId) continue;
      if (p.budget != null && p.spent > p.budget) {
        watchlist.push({
          key: `budget:${p.id}`,
          kind: 'budget',
          tone: 'danger',
          title: `${p.name} · Over budget`,
          detail: `${gbp(p.spent - p.budget)} over budget`,
          href: `#/project/${encodeURIComponent(p.id)}`,
        });
      }
    }
  }

  // 3. Upcoming loan fixed-rate / term expiries (within 180 days)
  for (const l of renewals) {
    const daysLeft = daysBetween(on, l.date);
    const label = l.kind === 'fixed_until' ? 'Fixed rate ending' : 'Loan term ending';
    const rateBit = l.rate != null ? `${Number(l.rate)}% · ` : '';
    const whenBit = daysLeft < 0
      ? `ended ${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} ago`
      : daysLeft === 0
        ? 'ends today'
        : `ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
    watchlist.push({
      key: `loan:${l.id}:${l.kind}`,
      kind: 'loan',
      tone: daysLeft <= 30 ? 'danger' : 'warning',
      title: `${l.property_name || l.lender} · ${label}`,
      detail: `${rateBit}${whenBit} (${gbp(l.balance)} balance)`,
      href: '#/finance/loans',
    });
  }

  const occupancy = canProperties ? { total: propRowsForWatch.length, let: 0, vacant: [] } : null;
  // 4. Vacant properties & rent below target (gated by 'properties')
  if (canProperties) {
    const liveByProperty = groupBy(liveOn(tenancies, on), 'property_id');
    const byProperty = groupBy(projects, 'property_id');
    for (const p of propRowsForWatch) {
      const propLive = liveByProperty.get(p.id) || [];
      if (propLive.length) occupancy.let += 1;
      const propertyProjects = byProperty.get(p.id) || [];
      const rents = propLive.map(monthlyRent);
      const liveRent = rents.length && rents.every((x) => x != null) ? rents.reduce((s, v) => s + v, 0) : null;
      const target = propertyProjects.find(pr => pr.plan?.rent)?.plan.rent ?? null;
      const hasActiveProject = propertyProjects.some(pr => pr.active && pr.buying);

      if (!propLive.length && (p.status === 'void' || p.status === 'vacant' || (!NON_VACANT_STATUSES.has(p.status) && !hasActiveProject))) {
        occupancy.vacant.push({ id: p.id, name: p.name });
        watchlist.push({
          key: `vacant:${p.id}`,
          kind: 'vacant',
          tone: 'warning',
          title: `${p.name} · Vacant`,
          detail: target ? `No active tenancy · target ${gbp(target)}/mo` : 'No active tenancy',
          href: `#/property/${encodeURIComponent(p.id)}/tenancy`,
        });
      } else if (liveRent != null && target != null && liveRent < target) {
        watchlist.push({
          key: `rent_target:${p.id}`,
          kind: 'rent_target',
          tone: 'warning',
          title: `${p.name} · Rent below target`,
          detail: `${gbp(target - liveRent)}/mo below appraisal (${gbp(liveRent)} vs ${gbp(target)})`,
          href: `#/property/${encodeURIComponent(p.id)}/tenancy`,
        });
      }
    }
  }

  // 5. Accepted deals awaiting purchase start & price-dropped dropped deals (gated by 'deals')
  if (canDeals && dealState && !propertyId) {
    const acceptedStage = milestoneStage(dealState.settings, 'accepted');
    const scopedDeals = (dealState.deals || []).filter((d) => !d.sample && (!d.buyerId || ids.includes(d.buyerId)));
    for (const d of scopedDeals) {
      if (!d.projectId && !d.propertyId && d.stage !== 'Dropped' && d.stage === acceptedStage) {
        watchlist.push({
          key: `deal_accepted:${d.id}`,
          kind: 'deal',
          tone: 'accent',
          title: `${d.address} · Accepted deal`,
          detail: 'Offer accepted · purchase not started yet',
          href: `#/deal/${encodeURIComponent(d.id)}`,
        });
      } else if (d.stage === 'Dropped' && d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice) {
        watchlist.push({
          key: `deal_drop:${d.id}`,
          kind: 'deal',
          tone: 'accent',
          title: `${d.address} · Price reduced`,
          detail: `Down ${gbp(d.rejectedAtPrice - d.askingPrice)} since rejected`,
          href: `#/deal/${encodeURIComponent(d.id)}`,
        });
      }
    }
  }

  watchlist.sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));

  return {
    asOf: on,
    profit: scopedMonth.length ? round2(contributions.reduce((total, row) => total + row.profit, 0)) : null,
    sources: activeEntities.filter(e => e.connected).map(e => ({
      id: e.id, name: e.name, syncedAt: e.last_sync_at, issue: e.sync_issue,
    })),
    month: curYm,
    scope: { type: scopeType, id: scopeId, label: scopeLabel },
    totals,
    occupancy,
    rent,
    entities,
    properties,
    watchlist,
    cashflow: { months, current },
    weekly: {
      summary: weeklyRow,
      currentWeekKey,
      hasCurrentWeek: Boolean(weeklyRow && weeklyRow.week_key === currentWeekKey),
    },
  };
}
