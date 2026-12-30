# Reviewing rent in NectarOS 0.5.0

Open Finance → Transactions → Rent ledger, or open the rent ledger on a property. Choose **Review & reconcile**. The first review covers the current month and five preceding months. Change either month to review up to ten years at a time. The selected entity or property applies throughout. The ledger’s status chips only filter the table.

Expand a change to compare rent, fees, deductions, net figures, dates and payment status. A shared payout is an estimated allocation. Check the original statement and bank record if the split is unclear. The comparison uses existing evidence in NectarOS. It does not fetch new records from a bank or bookkeeping service.

- **Add** creates a scheduled rent period.
- **Update** replaces calculated fields while retaining notes and manual receipts.
- **Remove** clears an unused period outside the schedule. A manual amount, waiver, note, recorded receipt or linked payment protects a period from automatic removal.
- **Apply changes** applies the entire reviewed set. If the proposed changes differ when recalculated under lock, refresh the review before trying again. Closing the review writes nothing. Existing scheduled jobs and the integration sync endpoint continue to run independently.

## What the checks mean

The rent due is compared with gross receipts. A tenant can be paid up even when the agent has transferred too little. A matched payout is checked separately against the signed statement balance after fees and deductions. An overpayment or payout difference is a reason to check the original evidence. Neither creates an automatic rent chase. Under Discrepancies, expand deductions to see the agent fee, other deductions and recorded net amount.

Adjust the rent tolerance, grace period, default fee and deduction threshold under Finance rules in Settings. Check changes against a known tenancy before widening the period. These settings apply when recalculating, including older months. FreeAgent remains authoritative for connected entities. Reconciliation does not send messages or post to FreeAgent.

## Release checks

Run the rent ledger and authorisation tests, plus the browser test in `e2e/rent-review.e2e.js`. Verify a private sample of real statements and receipts using [the stability checks](STABILITY.md). No database migration is required.
