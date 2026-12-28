// Routes for mortgage amortisation schedules, ERC break-even checks, and UK HPI valuation estimates.
import { accessOf, actorOf } from './records.js';
import { forbidden } from '../domain/access.js';
import { notFound } from '../domain/errors.js';
import { today } from '../domain/ids.js';
import { propertyHpiEstimate, saveHpiValuation } from '../domain/hpi.js';
import {
  amortisationSchedule,
  calculateMonthlyPayment,
  currentEstimatedBalance,
  ercBreakEven,
} from '../../../src/lib/finance/amortisation.js';

export default async function amortisationHpiRoutes(app, { db, fetchImpl = fetch }) {
  app.get('/api/loans/:id/schedule', async (req) => {
    const loan = (await db.query('SELECT * FROM loans WHERE id = $1', [req.params.id])).rows[0];
    if (!loan) throw notFound('Loan not found');
    const access = accessOf(req);
    if (!access.isOwner && !access.read.has(loan.entity_id)) throw forbidden();

    const q = req.query || {};
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(q.asOf || '') ? q.asOf : today();
    const months = Math.min(Math.max(Number(q.months) || 60, 1), 360);
    const current = currentEstimatedBalance(loan, asOf);
    const effectiveLoan = {
      ...loan,
      balance: current.balance,
      balance_as_of: asOf,
    };
    const schedule = amortisationSchedule(effectiveLoan, { asOf, months });
    const monthlyPayment = Number(loan.monthly_payment) > 0
      ? Number(loan.monthly_payment)
      : calculateMonthlyPayment(current.balance, loan.rate, loan.term_months || 300, loan.repayment_type || 'interest_only');

    const totalInterest = Math.round(schedule.reduce((s, r) => s + r.interest, 0) * 100) / 100;
    const totalPrincipal = Math.round(schedule.reduce((s, r) => s + r.principal, 0) * 100) / 100;

    let breakEven = null;
    if (q.newRate !== undefined && q.newRate !== '') {
      breakEven = ercBreakEven({
        balance: current.balance,
        currentRatePct: loan.rate,
        newRatePct: Number(q.newRate),
        ercPercent: q.ercPercent !== undefined && q.ercPercent !== '' ? Number(q.ercPercent) : (Number(loan.erc_percent) || 0),
        refinanceFeeGbp: Number(q.fee) || 0,
        monthsLeftOnFix: Number(q.monthsLeft) || 12,
      });
    }

    return {
      loan_id: loan.id,
      lender: loan.lender,
      repayment_type: loan.repayment_type || 'interest_only',
      recordedBalance: Number(loan.balance) || 0,
      balanceAsOf: loan.balance_as_of || null,
      estimatedBalance: current.balance,
      balanceIsEstimate: current.isEstimate,
      principalPaidSinceAnchor: current.principalPaidSinceAnchor,
      monthlyPayment,
      totalInterest,
      totalPrincipal,
      ercPercent: loan.erc_percent != null ? Number(loan.erc_percent) : null,
      ercUntil: loan.erc_until || null,
      schedule,
      breakEven,
    };
  });

  app.get('/api/properties/:id/hpi-estimate', async (req) => {
    const q = req.query || {};
    return propertyHpiEstimate(db, req.params.id, {
      region: q.region || null,
      refresh: q.refresh === '1' || q.refresh === 'true',
      fetchImpl,
      access: accessOf(req),
    });
  });

  app.post('/api/properties/:id/hpi-estimate/save', async (req, reply) => {
    const row = await saveHpiValuation(db, req.params.id, {
      region: req.body?.region || null,
      fetchImpl,
      actor: actorOf(req),
      access: accessOf(req),
    });
    reply.code(201);
    return row;
  });
}
