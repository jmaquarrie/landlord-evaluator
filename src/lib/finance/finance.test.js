import { describe, expect, it } from 'vitest';
import { corporationTax, gainsTax, incomeTax, personalPropertyTax, purchaseTax } from './tax.js';
import { balanceAfter, brrOfferIrr, calcBrr, computeIrr, dealForecast, dealIrr, dealReturns, holdYear, maxOffer, modelOfferPoints, monthlyPayment, project, requiredIcr, stressTests, xirr } from './deal.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../defaults.js';
import { analyseDeal, dealInputs } from '../analyse.js';
import { ceilingCheck, excludeBulk, rankSectors, streetStats, postcodeSector } from '../evidence.js';
import { parseListing } from '../signals.js';

const A = DEFAULT_ASSUMPTIONS;
const deal = { purchasePrice: 128000, refurbCost: 28000, arv: 185000, rent: 925, monthsToRefi: 6 };

describe('purchase tax', () => {
  it('England SDLT with the 5% surcharge', () => {
    expect(purchaseTax(128000)).toBe(6460);
    expect(purchaseTax(300000)).toBe(20000);
  });
  it('no surcharge for a main home or under £40k', () => {
    expect(purchaseTax(300000, { additional: false })).toBe(5000);
    expect(purchaseTax(30000)).toBe(0);
  });
  it('Scotland LBTT plus 8% ADS', () => {
    expect(purchaseTax(200000, { nation: 'scotland' })).toBe(17100);
  });
  it('Wales LTT higher rates', () => {
    expect(purchaseTax(200000, { nation: 'wales' })).toBe(10700);
  });
});

describe('income and company tax', () => {
  it('income tax bands', () => {
    expect(incomeTax(50000)).toBe(7486);
    expect(incomeTax(60000)).toBe(11432);
  });
  it('Section 24: finance costs give a 20% credit, not a deduction', () => {
    expect(personalPropertyTax({ otherIncome: 60000, profitBeforeFinance: 10000, financeCosts: 6000 })).toBe(2800);
    expect(personalPropertyTax({ otherIncome: 30000, profitBeforeFinance: 10000, financeCosts: 6000 })).toBe(800);
  });
  it('2027 property income rates add 2 points', () => {
    expect(personalPropertyTax({ otherIncome: 60000, profitBeforeFinance: 10000, financeCosts: 0, propertyRates2027: true })).toBe(4200);
  });
  it('corporation tax with marginal relief', () => {
    expect(corporationTax(40000)).toBe(7600);
    expect(corporationTax(100000)).toBe(22750);
    expect(corporationTax(300000)).toBe(75000);
    expect(corporationTax(-500)).toBe(0);
  });
  it('CGT for individuals uses the basic band left', () => {
    expect(gainsTax(23000, { buyerType: 'individual', otherIncome: 60000 })).toBe(4800);
  });
});

describe('mortgage maths', () => {
  it('repayment and balance', () => {
    expect(monthlyPayment(100000, 0.06, 25)).toBeCloseTo(644.3, 1);
    expect(balanceAfter(100000, 0.06, 25, 300)).toBeCloseTo(0, 2);
  });
  it('xirr', () => {
    expect(xirr([{ t: 0, amount: -100 }, { t: 1, amount: 110 }])).toBeCloseTo(0.1, 6);
  });
});

describe('BRR', () => {
  const r = calcBrr(deal, A);
  it('builds the cash waterfall', () => {
    expect(r.bridge).toBe(96000);
    expect(r.deposit).toBe(32000);
    expect(r.stampDuty).toBe(6460);
    expect(r.bridgeInterest).toBeCloseTo(96000 * 0.0085 * 6, 6);
    expect(r.works).toBeCloseTo(30800, 6);
    const sum = r.deposit + r.stampDuty + r.purchaseFees + r.bridgeFees + r.bridgeInterest + r.works + r.holding;
    expect(r.cashIn).toBeCloseTo(sum, 6);
    expect(r.moneyLeftIn).toBeCloseTo(r.cashIn - r.released, 6);
  });
  it('refinance limited by rent when rental cover binds', () => {
    const low = calcBrr({ ...deal, rent: 500 }, A);
    expect(low.limitedBy).toBe('rent');
    expect(low.refiLoan).toBeCloseTo((500 * 12) / (1.25 * 0.055), 4);
  });
  it('higher-rate individuals need 145% cover', () => {
    const ind = mergeAssumptions(A, { buyer: { type: 'individual', owners: [{ income: 70000, share: 1 }] } });
    expect(requiredIcr(ind)).toBe(1.45);
  });
  it('max offer hits the target', () => {
    const target = 5000;
    const p = maxOffer(deal, A, target);
    expect(calcBrr({ ...deal, purchasePrice: p }, A).moneyLeftIn).toBeLessThanOrEqual(target);
    expect(calcBrr({ ...deal, purchasePrice: p + 1000 }, A).moneyLeftIn).toBeGreaterThan(target);
  });
  it('stress tests are worse than the base case', () => {
    const s = stressTests(deal, A, 5000);
    const base = s.find((x) => x.id === 'base');
    for (const x of s.filter((v) => ['arv', 'refurb', 'time', 'combo'].includes(v.id))) {
      expect(x.moneyLeftIn).toBeGreaterThan(base.moneyLeftIn);
    }
  });
  it('supports monthsToRefi = 0 as a direct mortgage with no bridge or refinance', () => {
    const direct = calcBrr({ purchasePrice: 120000, refurbCost: 5000, arv: 120000, rent: 950, monthsToRefi: 0 }, A);
    expect(direct.months).toBe(0);
    expect(direct.directMortgage).toBe(true);
    expect(direct.bridge).toBe(0);
    expect(direct.bridgeFees).toBe(0);
    expect(direct.bridgeInterest).toBe(0);
    expect(direct.holding).toBe(0);
    expect(direct.refiFees).toBe(0);
    expect(direct.released).toBe(0);
    expect(direct.refiLoan).toBe(90000); // 75% of 120,000 purchase price
    expect(direct.deposit).toBe(30000);
    expect(direct.works).toBeCloseTo(5500, 6);
    const expectedCashIn = direct.deposit + direct.stampDuty + direct.purchaseFees + direct.works;
    expect(direct.cashIn).toBeCloseTo(expectedCashIn, 6);
    expect(direct.moneyLeftIn).toBeCloseTo(expectedCashIn, 6);
    expect(direct.recycledPct).toBe(0);

    const directNoWorks = calcBrr({ purchasePrice: 120000, refurbCost: 0, arv: 0, rent: 950, monthsToRefi: 0 }, A);
    expect(directNoWorks.works).toBe(0);
    expect(directNoWorks.equityAfterRefi).toBe(30000);
    const proj = project({ purchasePrice: 120000, refurbCost: 0, arv: 0, rent: 950, monthsToRefi: 0 }, A, { years: 5 });
    expect(proj.rows[0].value).toBe(120000);
    expect(proj.rows[5].value).toBeGreaterThan(120000);

    const tests = stressTests({ purchasePrice: 120000, refurbCost: 5000, arv: 120000, rent: 950, monthsToRefi: 0 }, A, 40000);
    expect(tests.some((t) => t.id === 'time')).toBe(false);
  });
  it('models the entered day-one deposit even when rent cover falls short', () => {
    const m = calcBrr({ purchaseMode:'mortgage', purchasePrice:120000, mortgageDeposit:0.3, rent:100, arv:190000 }, A);
    expect(m.deposit).toBeCloseTo(36000);
    expect(m.refiLoan).toBeCloseTo(84000);
    expect(m.icrLoan).toBeLessThan(m.refiLoan);
    expect(m.moneyLeftIn).toBeCloseTo(m.deposit + m.purchaseFees + m.stampDuty + m.mortgageFee);
  });
  it('supports explicit purchaseMode mortgage with day-1 mortgage arrangement fee and zero bridge/refi costs', () => {
    const m = calcBrr(
      { purchasePrice: 120000, refurbCost: 10000, arv: 145000, rent: 950, purchaseMode: 'mortgage', monthsToRefi: 6 },
      A,
    );
    expect(m.purchaseMode).toBe('mortgage');
    expect(m.directMortgage).toBe(true);
    expect(m.months).toBe(0);
    expect(m.bridge).toBe(0);
    expect(m.bridgeFees).toBe(0);
    expect(m.bridgeInterest).toBe(0);
    expect(m.holding).toBe(0);
    expect(m.refiFees).toBe(0);
    expect(m.refiLoan).toBe(90000); // 75% of purchasePrice 120,000
    expect(m.deposit).toBe(30000);
    expect(m.mortgageFee).toBeCloseTo(90000 * A.refi.productFeePct, 6);
    const expectedCashIn = m.deposit + m.stampDuty + m.purchaseFees + m.works + m.mortgageFee;
    expect(m.cashIn).toBeCloseTo(expectedCashIn, 6);
    expect(m.moneyLeftIn).toBeCloseTo(expectedCashIn, 6);
    const tests = stressTests({ purchasePrice: 120000, refurbCost: 10000, arv: 145000, rent: 950, purchaseMode: 'mortgage' }, A, 45000);
    expect(tests.some((t) => t.id === 'time')).toBe(false);
  });
  it('handles explicit purchaseMode refinance with 0 months cleanly without NaN or bogus bridge interest', () => {
    const r0 = calcBrr(
      { purchasePrice: 128000, refurbCost: 28000, arv: 185000, rent: 925, purchaseMode: 'refinance', monthsToRefi: 0 },
      A,
    );
    expect(r0.purchaseMode).toBe('refinance');
    expect(r0.directMortgage).toBe(false);
    expect(r0.months).toBe(0);
    expect(r0.bridgeInterest).toBe(0);
    expect(r0.holding).toBe(0);
    expect(Number.isFinite(r0.cashIn)).toBe(true);
    expect(Number.isFinite(r0.moneyLeftIn)).toBe(true);
    expect(r0.moneyLeftIn).toBeLessThan(calcBrr({ ...deal, purchaseMode: 'refinance', monthsToRefi: 6 }, A).moneyLeftIn);
  });
  it('computes IRR accurately with Newton-Raphson and bisection fallback', () => {
    expect(computeIrr([-1000, 1100])).toBeCloseTo(0.10, 6);
    expect(computeIrr([-1000, 200, 200, 1200])).toBeCloseTo(0.20, 4);
    expect(computeIrr([-1000, 0, 0, 0])).toBeNull();
    expect(computeIrr([100, 200])).toBeNull();
    expect(computeIrr([-100, -200])).toBeNull();
    expect(computeIrr([])).toBeNull();
    expect(computeIrr([-1000, 500])).toBeCloseTo(-0.5, 6);
  });
  it('has one IRR for a deal, however it is bought, on the BRR and the long-term pages', () => {
    for (const x of [deal, { ...deal, purchasePrice: 67000, refurbCost: 12000, arv: 95000, rent: 795 }, { ...deal, purchaseMode: 'mortgage' }, { ...deal, purchaseMode: 'remortgage', monthsToRefi: 24 }]) {
      expect(brrOfferIrr(x, A).irr).toBeCloseTo(dealIrr(x, A, 10), 9);
    }
    // All the cash back out is still a rate, because it was in for six months first.
    const out = brrOfferIrr({ ...deal, purchasePrice: 60000 }, A);
    expect(out.brr.moneyLeftIn).toBeLessThan(0);
    expect(out).toMatchObject({ irrInfinite: false });
    expect(out.irr).toBeGreaterThan(0.2);
  });
  it('gives a deal the same measures as everywhere else', () => {
    const r = dealReturns(deal, A);
    const b = calcBrr(deal, A);
    const y = holdYear({ monthlyRent: 925, loan: b.refiLoan, balance: b.refiLoan, rate: A.refi.rate, A });
    expect(r.netYield).toBeCloseTo((y.collected - y.opex) / b.costBase, 9);
    expect(r.cashOnCash).toBeCloseTo(y.net / b.moneyLeftIn, 9);
    expect(r.irr).toBeCloseTo(dealIrr(deal, A, 10), 9);
    expect(r.npv > 0).toBe(r.irr > A.growth.indexFund); // worth more than the index fund only when it returns more
    expect(dealReturns(deal, A, { need: r.irr }).npv).toBeCloseTo(0, 2);
    expect(dealReturns({ ...deal, purchasePrice: 60000 }, A)).toMatchObject({ allCashOut: true, cashOnCash: null });
  });

  it('forecasts a property in the terms an owned one is judged by: before tax, yield on its value', () => {
    const f = dealForecast(deal, A);
    const r = dealReturns(deal, A);
    expect(f).toMatchObject({ value: deal.arv, cashIn: r.leftIn, cost: r.cost });
    expect(f.cash).toBeGreaterThanOrEqual(r.yearly); // tax not taken off
    expect(f.netYield * deal.arv).toBeCloseTo(r.netYield * r.cost, 4);
  });
  it('models 10-year BRR offer IRR and compares against target IRR', () => {
    const res = brrOfferIrr(deal, A, { holdYears: 10 });
    expect(res.irr).toBeCloseTo(0.0923, 4); // every pound in for six months, then the refinance
    const modelled = modelOfferPoints(
      deal,
      A,
      [
        { key: 'low', label: '−20%', offerPrice: 102400 },
        { key: 'ask', label: 'Asking', offerPrice: 128000 },
      ],
      { holdYears: 10, targetIrr: 0.20 },
    );
    expect(modelled).toHaveLength(2);
    expect(modelled[0].irrPct).not.toBeNull();
    // Lower offer price yields higher (or infinite) IRR than asking
    const lowScore = modelled[0].irrInfinite ? Infinity : modelled[0].irr;
    const askScore = modelled[1].irrInfinite ? Infinity : modelled[1].irr;
    expect(lowScore).toBeGreaterThan(askScore);
    expect(typeof modelled[1].meetsTargetIrr).toBe('boolean');
  });
});

describe('hold and projection', () => {
  it('company pays corporation tax on profit after interest', () => {
    const y = holdYear({ monthlyRent: 1000, loan: 100000, balance: 100000, rate: 0.05, A });
    const profit = y.collected - y.opex - 5000;
    expect(y.tax).toBeCloseTo(profit * 0.19, 2);
    expect(y.net).toBeCloseTo(y.collected - y.opex - y.debtService - y.tax, 6);
  });
  it('index fund in tied mode starts with the money left in', () => {
    const { brr, rows } = project(deal, A, { years: 10 });
    expect(rows[0].indexFund).toBeCloseTo(Math.max(0, brr.moneyLeftIn), 6);
    expect(rows[10].indexFund).toBeCloseTo(Math.max(0, brr.moneyLeftIn) * Math.pow(1.07, 10), 4);
  });
  it('repayment mortgage reduces the balance', () => {
    const rep = mergeAssumptions(A, { refi: { repayment: 'repayment' } });
    const { rows } = project(deal, rep, { years: 5 });
    expect(rows[5].balance).toBeLessThan(rows[0].balance);
  });
});

describe('evidence', () => {
  const sales = [120, 130, 140, 150, 160, 170, 180, 192].map((k, i) => ({
    price: k * 1000,
    date: `202${i % 5 + 1}-06-01`,
    propertyType: 'semi-detached',
    postcode: 'FY5 1AB',
  }));
  it('street ceiling', () => {
    const s = streetStats(sales, { propertyType: 'semi-detached' });
    expect(s.ceiling).toBe(192000);
    expect(ceilingCheck(200000, s).status).toBe('over');
    expect(ceilingCheck(185000, s).status).toBe('near');
    expect(ceilingCheck(150000, s).status).toBe('within');
    expect(ceilingCheck(230000, s).surveyorArv).toBe(198000);
  });
  it('drops bulk transfers but keeps single company purchases', () => {
    const rows = [
      { price: 432000, date: '2019-10-25', category: 'additional', postcode: 'FY7 6HL' },
      { price: 691000, date: '2019-10-25', category: 'additional', postcode: 'FY7 6HL' },
      { price: 120000, date: '2021-03-01', category: 'additional', postcode: 'FY7 6HL' },
      { price: 125000, date: '2021-03-01', category: 'standard', postcode: 'FY7 6HL' },
    ];
    const { kept, excluded } = excludeBulk(rows);
    expect(excluded).toBe(2);
    expect(kept.map((r) => r.price)).toEqual([120000, 125000]);
  });
  it('sector ranking', () => {
    expect(postcodeSector('fy5 1ab')).toBe('FY5 1');
    const r = rankSectors(sales, { minSales: 5 });
    expect(r[0].sector).toBe('FY5 1');
    expect(r[0].spread).toBeGreaterThan(0);
  });
});

describe('listing parser', () => {
  it('pulls price, beds, postcode and signals', () => {
    const p = parseListing('Reduced! 3 bedroom semi-detached in FY51LH. For sale by auction, guide price £135,000. Requires modernisation, cash buyers only. EPC rating F');
    expect(p.askingPrice).toBe(135000);
    expect(p.beds).toBe(3);
    expect(p.postcode).toBe('FY5 1LH');
    expect(p.epc).toBe('F');
    expect(p.propertyType).toBe('semi-detached');
    expect(p.signals).toEqual(expect.arrayContaining(['price-cut', 'modernisation', 'cash-only', 'auction']));
  });
});

describe('analyseDeal direct mortgage mode', () => {
  it('preserves purchaseMode mortgage and monthsToRefi 0 in dealInputs', () => {
    const inp = dealInputs({
      purchasePrice: 99950,
      refurbCost: 5000,
      arv: 120000,
      rent: 950,
      purchaseMode: 'mortgage',
      monthsToRefi: 0,
    });
    expect(inp.purchaseMode).toBe('mortgage');
    expect(inp.monthsToRefi).toBe(0);
  });

  it('infers mortgage mode for legacy monthsToRefi 0 and respects explicit refinance with 0 months', () => {
    const legacy = dealInputs({ purchasePrice: 99950, refurbCost: 5000, arv: 120000, rent: 950, monthsToRefi: 0 });
    expect(legacy.purchaseMode).toBe('mortgage');
    expect(legacy.monthsToRefi).toBe(0);

    const refi0 = dealInputs({
      purchasePrice: 99950,
      refurbCost: 5000,
      arv: 120000,
      rent: 950,
      purchaseMode: 'refinance',
      monthsToRefi: 0,
    });
    expect(refi0.purchaseMode).toBe('refinance');
    expect(refi0.monthsToRefi).toBe(0);
  });

  it('analyses direct mortgage deals consistently without flagging monthsToRefi as missing', () => {
    const res = analyseDeal(
      {
        purchasePrice: 99950,
        refurbCost: 5000,
        arv: 120000,
        rent: 950,
        purchaseMode: 'mortgage',
        monthsToRefi: 0,
        research: true,
      },
      A,
      DEFAULT_BUY_BOX,
    );
    expect(res.brr.directMortgage).toBe(true);
    expect(res.brr.months).toBe(0);
    expect(res.brr.refiLoan).toBeCloseTo(99950 * 0.75, 4);
    expect(res.brr.equityAfterRefi).toBeCloseTo(120000 - 99950 * 0.75, 4);
    expect(res.missing).not.toContain('monthsToRefi');
    expect(res.needsAppraisal).toBe(false);
  });

  it('computes the expected non-refinance max offer under £40k SDLT threshold vs refinance at ARV', () => {
    const customA = mergeAssumptions(A, {
      purchase: { legals: 1650, survey: 400, otherFees: 0 },
      refurb: { contingencyPct: 0.03 },
      refi: { productFeePct: 0 },
    });
    const directInputs = dealInputs({
      purchasePrice: 99950,
      refurbCost: 5000,
      arv: 120000,
      rent: 950,
      purchaseMode: 'mortgage',
      monthsToRefi: 0,
    });
    const directBrr = calcBrr(directInputs, customA);
    expect(directBrr.cashIn).toBeCloseTo(37185, 0);
    expect(directBrr.moneyLeftIn).toBeCloseTo(directBrr.cashIn, 4);
    expect(maxOffer(directInputs, customA, 10000)).toBe(11000);

    const refi1mInputs = { ...directInputs, purchaseMode: 'refinance', monthsToRefi: 1 };
    expect(maxOffer(refi1mInputs, customA, 10000)).toBeGreaterThan(80000);
  });

  describe('buying with a mortgage, then remortgaging on the value after works', () => {
    const own = mergeAssumptions(A, { purchase: { legals: 1650, survey: 400, otherFees: 0 }, refurb: { contingencyPct: 0.03, holdingPerMonth: 300 }, refi: { productFeePct: 0, brokerFee: 500, valuationFee: 450, legals: 325 } });
    const base = { purchasePrice: 99950, refurbCost: 5000, arv: 150000, rent: 950, mortgageDeposit: 0.25 };
    const run = (purchaseMode, monthsToRefi, more) => calcBrr({ ...base, purchaseMode, monthsToRefi, ...more }, own);
    const max = (purchaseMode, monthsToRefi, more) => maxOffer({ ...base, purchaseMode, monthsToRefi, ...more }, own, 10000);

    it('adds up line by line', () => {
      const r = run('remortgage', 6);
      expect(r).toMatchObject({ purchaseMode: 'remortgage', directMortgage: false, months: 6, bridge: 74962.5, bridgeFees: 0, refiLoan: 112500, refiFees: 1275, holding: 1800 });
      expect(r.bridgeInterest).toBeCloseTo((74962.5 * 0.052) / 2, 6);
      expect(r.cashIn).toBeCloseTo(24987.5 + 4997.5 + 2050 + 5150 + 1800 + 1949.025, 6);
      expect(r.released).toBeCloseTo(112500 - 74962.5 - 1275, 6);
      expect(r.moneyLeftIn).toBeCloseTo(4671.525, 6);
    });
    it('gives a max offer that is right on the target, and beats a bridge because it costs less', () => {
      // 1.05p tax and price + 0.0195p interest = 10,000 + 112,500 - 1,275 - 2,050 - 5,150 - 1,800
      expect(max('remortgage', 6)).toBe(Math.floor(112225 / 1.0695 / 500) * 500);
      expect(max('refinance', 6)).toBe(101500);
      expect(max('refinance', 1)).toBe(106000);
      for (const m of [1, 6, 12]) expect(max('remortgage', m)).toBeGreaterThan(max('refinance', m));
      const at = (p) => run('remortgage', 6, { purchasePrice: p }).moneyLeftIn;
      expect(at(max('remortgage', 6))).toBeLessThanOrEqual(10000);
      expect(at(max('remortgage', 6) + 500)).toBeGreaterThan(10000);
    });
    it('counts an early repayment charge, and the fee on both mortgages', () => {
      expect(run('remortgage', 6, { earlyRepaymentPct: 0.03 }).moneyLeftIn - run('remortgage', 6).moneyLeftIn).toBeCloseTo(74962.5 * 0.03, 6);
      expect(max('remortgage', 6, { earlyRepaymentPct: 0.03 })).toBeLessThan(max('remortgage', 6));
      const fee = calcBrr({ ...base, purchaseMode: 'remortgage', monthsToRefi: 6 }, mergeAssumptions(own, { refi: { productFeePct: 0.01 } }));
      expect(fee.moneyLeftIn - run('remortgage', 6).moneyLeftIn).toBeCloseTo(749.625 + 1125, 6);
    });
    it('is kept through the whole analysis, and no max offer is given when the mortgage is kept', () => {
      const box = { ...DEFAULT_BUY_BOX, maxLeftIn: 10000 };
      const a = analyseDeal({ ...base, purchaseMode: 'remortgage', monthsToRefi: 6, earlyRepaymentPct: 0.03 }, own, box);
      expect(a.brr.purchaseMode).toBe('remortgage');
      expect(a.maxOffer).toBe(max('remortgage', 6, { earlyRepaymentPct: 0.03 }));
      expect(analyseDeal({ ...base, purchaseMode: 'remortgage', monthsToRefi: 0 }, own, box).brr.months).toBe(24);
      expect(analyseDeal({ ...base, purchaseMode: 'mortgage' }, own, box).maxOffer).toBeNull();
      expect(stressTests({ ...base, purchaseMode: 'remortgage', monthsToRefi: 6 }, own, 10000).map((s) => s.id)).toContain('time');
    });
  });
});
