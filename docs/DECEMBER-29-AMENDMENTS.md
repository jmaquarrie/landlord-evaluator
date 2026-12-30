# 29 December acceptance checks

Use sample data for the checks. Migration 114 adds WhatsApp thread labels and backfills recipe selections from the existing record. Current unrestricted reusable recipes stay unrestricted.

| Item | How to check |
| --- | --- |
| F-670 | Reply to a message, archive the conversation, then import the sent copy. Only a new incoming message should return it to To do. |
| F-671 | Expand a report on Finance or a dashboard. Try a filter, close it, then repeat and save. Use the pencil for saved settings or the custom report builder. |
| F-672 | On a grouped chart choose a metric for the right axis. Switch between bars, a line and a running total. Check the net overlay on monthly cash flow and forecast. |
| F-673 | Open Project → Messages. Check email, calls and WhatsApp linked to the project and its tasks. Choose a recipient and prepare a draft through the usual approval flow. |
| F-674 | Open an email with an existing maintenance task. Follow the link to the job and check that there is no duplicate creation prompt. |
| F-675 | Search from To do for archived mail. Check that the first search covers All. |
| F-676 | Select WhatsApp threads, add and remove labels, filter and reopen. |
| F-677 | Start a contact from email, calls and WhatsApp. Check the available name, number and known email domain before saving. |
| F-678 | Check the portrait beside Property manager and the hover colour. F-681 supersedes the request to box the duplicate activity list. |
| F-679 | Check the Maestro portrait in chat. |
| F-680 | Open the tenant repair link in a signed-out browser and submit a sample repair on a test property. See deployment notes. |
| F-681 | Check that Overview has one Activity section. |
| F-682 | Check the section icons in Property manager. |
| F-683 | Check that Condition visits follows Rent ledger on Tenancy. |
| F-684 | Open a property with more than 20 emails and calls. Each list should add ten rows at a time and hide Show more at the end. |
| F-685 | Check a long letting agent name at phone width and inspect the full name. |
| F-686 | Enable two-step sign-in on one account. Confirm that any remaining warning names only unprotected accounts. |
| F-687 | Watch a complete slow portrait cycle during a voice session. Reduced motion keeps a still image. |
| F-688 | Select several records at recipe start. Enable restricted enrolment in More options. Try enrolling an outsider directly and in a batch and check the explanation. |
| F-689 | Refresh a FreeAgent period older than 60 days. Compare the reloaded ledger with the same entity and dates in FreeAgent. Review any remaining difference before making accounting changes. |
| F-690 | Check the coloured menu icons on desktop and phone. |
| F-691 | Open Borrowing and Insurance separately. Switch Borrowing reports using tabs. |
| F-692 | Open voice in the light theme. Check the dark panel and talk control below the waveform. |

## Calendar sync

Manual requests get a short-lived receipt. The browser retries status reads only. Concurrent manual requests for the same operation share the running job. Status is available to owners on the same server process for two minutes after completion. After a restart or lost receipt, check the n8n execution and calendar before retrying. A webhook acknowledgement can precede the Google import.

Check both directions with a delayed test webhook and a failed execution. Compare execution times with gateway logs if a 502 remains. No live workflow changes are required for the receipt mechanism.

## Repair link deployment

The public origin must route GET /portal/:token and POST /portal/:token/submit to NectarOS without an interactive proxy sign-in. Keep the application and API protected. If a separate public origin serves these routes, set PORTAL_PUBLIC_URL to its HTTPS origin. Check from outside the private network. A browser cannot verify a separate origin using the same signed-out check.
