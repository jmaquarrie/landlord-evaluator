# Stability release checks

Migration 108 adds operational tables, indexes and draft revisions. Take the usual database and uploads backup before updating. The migration does not recalculate existing rent or send anything. Keep approvals enabled during verification.

## Financial checks

1. Use a private, migrated copy of the installation with no workers or outbound connections. Point `DATABASE_URL` at that copy and run `node scripts/review-rent.mjs`. The script uses a read-only transaction. Output contains internal IDs and money amounts. Keep it private.
2. The comparison covers months with ledger rows on eligible properties. It reports changed fields and untouched entries outside the schedule. New entries, sold homes and manually retained rows outside the schedule need separate review. Compare the bank reference, statement and due date before reconciling. Check unmatched payments directly with the agent.
3. On Finance → Rent ledger, Sync & reconcile covers the latest six months by default. Check older periods separately. A refresh updates NectarOS evidence only. FreeAgent entries are unchanged. Pending chases from older versions without a snapshot need rejecting and recreating.
4. Verify a mixed mortgage against lender statements. Strategy uses individual loan components until refinancing. Explicit whole-property debt or rate overrides model a combined loan. Phone Strategy shows estimates from the current plan. Editing remains on desktop.

Agent statement rent uses the line date with the statement period as a fallback. A bank payout is apportioned by positive net amounts per property and month across the whole statement, then by rent due across tenancies. Shares are estimates. Negative or zero weights receive no allocation. An unallocatable payment, separate payments for different owners, retained balances or a statement with unapportioned fees need manual verification. Multiple matches can contribute to the amount even if a single reference cannot represent them. Statement rent takes precedence over direct lines. For a linked entity only FreeAgent lines supply the automatic direct fallback. Explicit manual amounts remain authoritative.

## Automation checks

- Scheduled start keys and the queued run commit together. Check the next due slot after downtime. There is no replay of missed historical cron slots.
- Vapi recovery checks up to 20 queued calls in rotation, with three concurrent lookups and a 24-hour window. Reconcile older calls against Vapi before considering any repeat call.
- The WhatsApp webhook must return a provider message ID as `wa_message_id` or `message_id`. An uncertain result needs checking in the provider before retrying. Only the targeted incoming message is marked answered. Relinking applies to the latest message.
- Settings → Assistant shows pending reservations. For priced JSON jobs, the app reserves an estimate for up to 30 minutes. Standard completions use the requested output limit or a 4,096-token default. Image inputs can produce high estimates. Check rates for unknown model names. Provider pricing, model changes, long Hermes runs and separate streaming clients can still differ from estimates. Set a provider-side limit as well.
- The lost-deal sweep keeps signing-linked files and retries failed physical removals. Check both original and certificate downloads. A missing certificate needs investigating before treating the request as complete.

## Measuring the change

Run `node scripts/benchmark-rent.mjs` for an isolated in-memory benchmark at 10, 100 and 1,000 synthetic tenancies. It creates six periods each and repeats the unchanged sync. It reports query counts and elapsed milliseconds. It does not use production credentials.

Run `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/reliability-report.sql` against a migrated database. It reuses the existing 24-hour History logs for request counts, errors, median and 95th percentile latency. It also returns unresolved call, certificate, removal and reservation counts. Compare similar workloads before and after an update. Server times exclude client rendering and network latency.
