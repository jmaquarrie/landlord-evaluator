import { round2 } from '../../../src/lib/finance/payments.js';
// Goals and pace; sell vs hold per property.
import { loadHolding, project } from './holding.js';
import { netWorth } from './networth.js';
import { lenderPack } from './lending.js';
import { latestSettings } from './settings.js';
import { today } from './ids.js';

const num = (v) => Number(v) || 0;
const days = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const DOWN = new Set(['debt', 'ltv']); // goals where lower is better

/** Current value of each goal metric, for the household or one entity. */
export async function metrics(db, { on = today(), entityId = null } = {}) {
  const ids = entityId ? [entityId] : null;
  const nw = await netWorth(db, { at: on, entityIds: ids });
  const pack = await lenderPack(db, { at: on, entityIds: ids });
  const sum = (k) => pack.entities.reduce((t, e) => t + (e.totals[k] || 0), 0);
  const value = nw.entities.reduce((t, e) => t + e.value, 0);
  const debt = nw.entities.reduce((t, e) => t + e.debt, 0);
  return {
    properties: nw.entities.reduce((t, e) => t + e.properties.length, 0),
    equity: round2(nw.entities.reduce((t, e) => t + e.equity, 0)),
    portfolio_value: round2(value),
    monthly_rent: round2(sum('rentMonthly')),
    monthly_cashflow: round2(sum('netMonthly')),
    debt: round2(debt),
    ltv: value ? Math.round((debt / value) * 1000) / 10 : 0,
    cash: round2(nw.entities.reduce((t, e) => t + e.cash, 0)),
  };
}

/** Progress and pace for each goal: where you should be today on a straight line, and when you'll get there. */
export async function goalProgress(db, { on = today() } = {}) {
  const goals = (await db.query('SELECT * FROM goals WHERE NOT archived ORDER BY target_on, label')).rows;
  const cache = new Map();
  const out = [];
  for (const g of goals) {
    const key = g.entity_id || 'household';
    if (!cache.has(key)) cache.set(key, await metrics(db, { on, entityId: g.entity_id }));
    const current = cache.get(key)[g.metric];
    const start = g.start_value != null ? Number(g.start_value) : current;
    const target = Number(g.target);
    const down = DOWN.has(g.metric);
    const total = days(g.start_on, g.target_on);
    const elapsed = Math.min(Math.max(days(g.start_on, on), 0), total);
    const expected = total > 0 ? start + ((target - start) * elapsed) / total : target;
    const span = target - start;
    const progress = span ? Math.max(0, Math.min(100, Math.round(((current - start) / span) * 100))) : (down ? current <= target : current >= target) ? 100 : 0;
    const done = down ? current <= target : current >= target;
    const onPace = done || (down ? current <= expected : current >= expected);
    // Projected date at the pace so far (only once some time has passed and things have moved).
    let projected = null;
    const moved = current - start;
    if (!done && elapsed >= 7 && moved && Math.sign(moved) === Math.sign(span)) {
      projected = addDays(g.start_on, Math.round((span / moved) * elapsed));
    }
    out.push({
      ...g, target, start_value: start, current, expected: round2(expected), progress, done, onPace,
      projected, daysLeft: Math.max(0, Math.round(days(on, g.target_on))),
    });
  }
  return out;
}

/** Sell now vs hold for N more years, after tax (the sum itself is in holding.js). */
export async function sellVsHold(db, propertyId, { on = today(), overrides = {} } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = { ...(settings.sell_vs_hold || {}), ...overrides };
  const h = await loadHolding(db, propertyId, { on, settings });
  if (!h) return null;
  if (h.missing.length) return { property_id: propertyId, name: h.prop.name, missing: h.missing };
  const { years, now, hold } = project(h, cfg);
  const c = h.costs;
  return {
    property_id: propertyId, name: h.prop.name, entity: h.entity.name, company: h.company, years, cfg, now, hold, costs: c,
    better: hold.total >= now.grownTo ? 'hold' : 'sell', difference: Math.abs(hold.total - now.grownTo),
    notes: [
      c.basis === 'books' ? `Costs are what ${c.source === 'FreeAgent' ? 'FreeAgent shows' : 'your agent statements show'} for the last ${c.months} months${c.scaled ? ', scaled up to a year' : ''}, rising with rent.`
        : `Costs are estimated from Settings, because the books cover ${c.months} of the last 12 months for this property.`,
      h.company ? 'Company: gain taxed as profit at corporation tax; tax on taking the cash out of the company is not included.' : `Personal: capital gains at ${cfg.cgtBasicPercent}%/${cfg.cgtHigherPercent}% after a £${num(cfg.cgtAllowanceGbp)} allowance each, using each owner's other income.`,
      ...(h.residence ? [`The time the owners lived there and the last ${h.residence.finalMonths} months of ownership are exempt from capital gains tax.`] : []),
      `Money from selling, and the yearly cash from holding, both grow at ${cfg.alternativeReturnPercent}% a year (before any tax on that).`,
      'The mortgage is assumed interest only at today\'s balance: the fixed rate until it ends, then the rate after it.',
      ...(h.erc ? [`Selling now pays an early repayment charge of about £${h.erc.toLocaleString('en-GB')}.`] : []),
    ],
  };
}
