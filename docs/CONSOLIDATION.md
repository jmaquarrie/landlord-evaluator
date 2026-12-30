# NectarOS 0.3.0 consolidation

## What belongs where

| Decision | Authoritative source | How to extend it |
| --- | --- | --- |
| Who can see a record | Server access, area rules and resource scope | Check the dated property owner on writes. Use scoped record queries even when the page already filters by entity. |
| Who owns an entity on a date | Dated entity shares in PostgreSQL | Use `src/lib/ownership.js` for beneficial interests, validation and income splits. The Owners list reads current shares in batches. The single-entity endpoint keeps historical and tax detail. |
| Which money counts | FreeAgent for connected entities, local ledger otherwise | Use `server/src/domain/ledgerPolicy.js` for SQL and in-memory filtering. The mirror handles ingestion. A provider outage must never silently change the source. |
| What a mortgage costs | Loan terms, dated fixes and lender payment overrides | Keep the raw annuity in `src/lib/finance/payments.js`. Deal rates are fractions per year. Schedule and forecast rates are percentages per year. Convert at the boundary and round at the existing reporting step. |
| What a deal returns | Deal assumptions and dated flows | Use `src/lib/finance/returns.js` for net present value and yields. Keep tax, invoice and signed refunds on their own rounding rules. |
| Comparable rents | Listing evidence and portfolio data | Use `src/lib/statistics.js` for median and range. Keep sample eligibility and minimum counts in the relevant data source. No evidence means an unknown estimate. |
| Dates and history | Stored timestamps and dated records | Use `src/lib/ukDate.js` for date-only values and calendar months. Use the London formatter for London appointment times. Preserve the viewer’s local time for activity display. |
| Messages and actions | Provider receipts, approvals, recipe runs and audit records | Route communications through the send gate. Recipe safety enforcement lives on the server. `recipeLockedRules.js` supplies explanations only. |
| Voice and briefing | Saved Maestro settings and dated snapshots | Verify the selected voice against the server. Use the private worker for local audio. A saved briefing is a snapshot, not proof of a new sync. |
| Browser data | Current session and scoped API reads | Reuse session entities. Share in-flight reads only within the same credentials, server and query. Cancelled requests keep their own signal. Writes invalidate shared reads. |

## Release verification

The 0.3 branch combines the controls and filter work from #193 and #195 with the Maestro work from #194. The latter was merged to a feature branch after #190 reached main. A merged PR badge alone does not establish what was deployed.

1. Check the PR base, head and latest main. Verify the final diff and run the full tests on the combined code. Confirm the version agrees in both manifests. The existing release workflow skips a second increment when the PR already changes the version.
2. Check Owners with a restricted account, a dated share transfer and an empty entity. Check that switching entity cannot display another entity’s data.
3. Compare a fixed, interest-only and repayment loan across deals and forecasts. Check the FreeAgent exclusion rule for one connected entity and one manual entity. Follow the private reconciliation checks in [STABILITY.md](STABILITY.md).
4. Open Recipes, edit a draft, open a one-shot and cancel without sending. Open Maestro on desktop and phone. Select a voice, reopen and confirm playback with the installed worker using [MAESTRO-VOICE.md](MAESTRO-VOICE.md).
5. Before deployment follow the backup and recovery steps in [OPERATIONS.md](OPERATIONS.md). Verify the running revision and version after deployment. The release adds no migration and requires no replay of automation jobs.

## Audit boundaries

The source scan found references to every direct runtime dependency. No package was removed on the strength of a text match alone. The consolidation removes unused imports and repeated implementations. It preserves separate phone provider formats, deliberate differences in accounting precision and the browser-only appraisal path. Live service receipts, real-device timings, backup recovery and historical balances require checks on the installation.
