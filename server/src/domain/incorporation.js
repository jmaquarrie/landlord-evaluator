// Incorporation check: for each property held in personal names, the yearly tax now (Section 24)
// against owning it in a limited company, and the one-off cost of moving it across.
// A guide for a conversation with an accountant, not tax advice.
import { corporationTax, dividendTax, personalPropertyTax, purchaseTax } from '../../../src/lib/finance/tax.js';
import { netWorth } from './networth.js';
import { latestSettings } from './settings.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { today } from './ids.js';

const PERSONAL = new Set(['sole', 'joint', 'partnership']);
const round = (n) => Math.round(n);

export async function incorporationCheck(db, { on = today() } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = settings.incorporation || {};
  const svh = settings.sell_vs_hold || {};
  const cash = settings.cashflow || {};
  const cap = settings.capital_planner || {};
  const pct = (o, k) => (Number(o[k]) || 0) / 100;
  const agentFee = (Number(settings.letting_agent_fee?.percentOfRent) || 0) * (cash.agentFeeVat ? 1.2 : 1) / 100;
  const rates2027 = on >= '2027-04-06';
  const divCfg = {
    allowance: Number(cfg.dividendAllowanceGbp ?? 500),
    basic: pct(cfg, 'dividendBasicPercent'), higher: pct(cfg, 'dividendHigherPercent'), additional: pct(cfg, 'dividendAdditionalPercent'),
  };
  const extract = Math.min(1, Math.max(0, pct(cfg, 'extractPercent')));
  const people = new Map((await db.query('SELECT id, name, other_income FROM people')).rows.map((x) => [x.id, x]));
  const nw = await netWorth(db, { at: on });
  const out = [];

  for (const e of nw.entities.filter((x) => PERSONAL.has(x.kind))) {
    const owners = (e.owners.length ? e.owners : [{ person_id: null, share: 1 }]).map((o) => ({
      share: o.share, name: people.get(o.person_id)?.name || 'Owner', otherIncome: Number(people.get(o.person_id)?.other_income) || 0,
    }));
    for (const p of e.properties) {
      const prop = (await db.query('SELECT * FROM properties WHERE id = $1', [p.property_id])).rows[0];
      const tenancies = (await db.query("SELECT * FROM tenancies WHERE property_id = $1 AND status <> 'ended'", [p.property_id])).rows;
      const rent = liveOn(tenancies, on).reduce((t, x) => t + (monthlyRent(x) || 0), 0) * 12;
      const missing = [];
      if (p.value == null) missing.push('a value');
      if (!rent) missing.push('the rent');
      if (missing.length) { out.push({ property_id: p.property_id, name: p.name, entity: e.name, missing }); continue; }

      const loans = (await db.query('SELECT * FROM loans WHERE property_id = $1', [p.property_id])).rows;
      const insurance = (await db.query('SELECT premium FROM insurance_policies WHERE property_id = $1', [p.property_id])).rows.reduce((t, i) => t + (Number(i.premium) || 0), 0);
      const debt = p.debt || 0;
      const rate = debt ? loans.reduce((t, l) => t + (Number(l.balance) || 0) * (Number(l.revert_rate ?? l.rate) || 0), 0) / debt / 100 : 0;
      const costs = rent * (agentFee + (Number(cash.maintenancePercentOfRent) || 0) / 100) + (Number(cash.compliancePerPropertyGbp) || 0) + insurance;
      const before = rent - costs;

      // Personal: Section 24 (interest gets a 20% credit, 22% from April 2027), per owner on top of other income.
      const interest = debt * rate;
      const personalTax = owners.reduce((t, o) => t + personalPropertyTax({ otherIncome: o.otherIncome, profitBeforeFinance: before * o.share, financeCosts: interest * o.share, propertyRates2027: rates2027 }), 0);
      const personalKeep = before - interest - personalTax;

      // Company: interest is a cost, but company mortgages cost more and the company has running costs.
      const interestCo = debt * (rate + pct(cfg, 'companyRatePremiumPercent'));
      const profitCo = before - interestCo - (Number(cfg.companyRunningCostGbp) || 0);
      const ct = corporationTax(profitCo);
      const afterCt = profitCo - ct;
      const taken = Math.max(0, afterCt) * extract;
      const divTax = owners.reduce((t, o) => t + dividendTax(o.otherIncome, taken * o.share, divCfg), 0);
      const companyKeep = afterCt - divTax;
      const saving = companyKeep - personalKeep;

      // Moving it: the company buys at market value.
      const sdlt = purchaseTax(p.value, { nation: prop.nation || 'england', additional: true });
      const gain = p.baseCost != null ? p.value - p.baseCost : 0;
      const cgt = owners.reduce((t, o) => {
        const taxable = Math.max(0, gain * o.share - (Number(svh.cgtAllowanceGbp) || 0));
        const atBasic = Math.min(taxable, Math.max(0, 50270 - o.otherIncome));
        return t + atBasic * pct(svh, 'cgtBasicPercent') + (taxable - atBasic) * pct(svh, 'cgtHigherPercent');
      }, 0);
      const erc = loans.filter((l) => l.fixed_until && l.fixed_until > on && l.erc)
        .reduce((t, l) => t + (Number(l.balance) || 0) * (Number(String(l.erc).match(/(\d+(?:\.\d+)?)\s*%/)?.[1]) || 0) / 100, 0);
      const refinance = debt ? Number(cap.refinanceCostGbp) || 0 : 0;
      const legal = Number(cfg.legalCostGbp) || 0;
      const oneOff = sdlt + cgt + erc + refinance + legal;
      out.push({
        property_id: p.property_id, name: p.name, entity: e.name, entity_id: e.entity_id,
        owners: owners.map((o) => ({ name: o.name, share: o.share })),
        yearly: {
          rent: round(rent), costs: round(costs), interest: round(interest), personalTax: round(personalTax), personalKeep: round(personalKeep),
          interestCompany: round(interestCo), companyRunning: Number(cfg.companyRunningCostGbp) || 0, corporationTax: round(ct),
          dividends: round(taken), dividendTax: round(divTax), companyKeep: round(companyKeep), saving: round(saving),
        },
        oneOff: { sdlt: round(sdlt), cgt: round(cgt), erc: round(erc), refinance, legal, total: round(oneOff), gain: round(gain) },
        paybackYears: saving > 0 ? Math.round((oneOff / saving) * 10) / 10 : null,
      });
    }
  }
  const ok = out.filter((r) => !r.missing);
  return {
    on, rates2027, extractPercent: Math.round(extract * 100), cfg,
    properties: out,
    totals: {
      saving: ok.reduce((t, r) => t + r.yearly.saving, 0),
      oneOff: ok.reduce((t, r) => t + r.oneOff.total, 0),
      cgt: ok.reduce((t, r) => t + r.oneOff.cgt, 0),
    },
    notes: [
      rates2027 ? 'Personal tax uses the property income rates from April 2027 (22/42/47%, finance credit 22%).' : 'Personal tax uses current rates; property income rates rise to 22/42/47% from April 2027.',
      extract ? `Company: ${Math.round(extract * 100)}% of profit after corporation tax taken as dividends each year.` : 'Company: profit left in the company to buy more (no dividends). Set "take out as dividends" to compare money in your pocket.',
      'Incorporation relief can defer the capital gains tax when the letting is run as a business (usually several properties and real time spent on them). Stamp duty relief can apply when moving from a genuine partnership. Both need an accountant\'s view.',
      'Each property is worked out on its own; in one company, the profits add up and can reach the higher corporation tax rate.',
    ],
  };
}
