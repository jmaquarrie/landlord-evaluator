# Property operations

Migration 109 adds an empty owner setting and indexes for tasks and their projects. It leaves existing recipes and agent monitoring choices alone.

## Set up a property

Open the property overview and choose **Operating profile**. An owner can set account defaults, save one entity’s exceptions and then override a single home. Save each level separately. Clear a field to inherit it. Zero is a real limit. A contact on the property takes priority over the default agent.

- Rent, due day and gross yield targets flag differences. Gross yield uses monthly rent and purchase price. Signed tenancy terms remain authoritative. A fee on a tenancy takes priority over the profile fee in the rent schedule. A statement supplies actual deductions.
- The repair reserve is a planning target. Settings → Finance → Reserves continues to control cash held back in forecasts.
- Repair ceilings can only restrict existing Autopilot permission. The two-quote threshold requires an owner to review evidence. The software cannot certify that two independent quotes were obtained.
- The overview uses the last twelve due rent entries, current certificate rules, open maintenance jobs and commitments. Open a row for detail. Activity searches the most recent 150 events, including WhatsApp, rent and commitments. An empty ledger needs reconciliation before the overview can show rent received.

## Track promises

Turn on **Track agent promises** for the appropriate level. Daily Autopilot reads up to 300 recent linked items per property from the preceding week and today. It checks incoming email and WhatsApp, non-mock call summaries and meeting notes on the agent contact. It relies on the exact contact and property links. No external AI request is made by the scanner.

The first explicit promise in each source creates a task in Agent commitments. The scanner recognises phrases such as “We will send the report by Friday”. It recognises UK and ISO dates, today, tomorrow and named weekdays, otherwise it uses the follow-up interval. Check the evidence and adjust the task if the wording is ambiguous. A reply does not establish completion. Mark the task done when satisfied. The project follows normal sharing rules and the message excerpt stays on the owner’s property overview.

Install and enable **Follow up an agent promise** and **Escalate overdue agent promises** for Today notices when due and still open one follow-up interval later. Changing the due date starts a new reminder cycle. Turning off tracking leaves existing tasks in place.

## Choose recipes

Marketplace examples remain inactive. Install a copy, check the steps, try a dry run and enable the copy. AI steps use the configured provider and may incur charges.

- Under **Deal stages → Stage recipes**, choose a saved stage and select reusable manual recipes. The same choices are in **Deals → Stage options → Column settings**. A new deal or a move into the stage starts enabled copies. Backup merges are excluded. A running copy on that deal prevents a parallel start. A recipe with its own event, schedule, fixed record or unanswered required questions uses its existing start method.
- Start with prospect screening, viewing preparation, offer review, conveyancing, completion, refurbishment or refinance. The examples provide checks and recommendations. They do not place offers.
- For letting agents, combine the existing statement audit, arrears, repair lifecycle and quarterly performance recipes with partial payment, rent anniversary, certificate and month-end checks. Shortfalls use current and preceding month ledger previews, respect manual payments and waivers, and wait for the connected FreeAgent books to refresh. Review dates are reminders based on the tenancy start, not legal authority to raise rent.

Today keeps headline figures, approvals, attention items, tasks and calendar. **Show all reports and runs** restores the fuller dashboard without changing saved preferences.
