# Investor workspace

## From viewing to letting

On the viewing tab, attach photos or audio from a supported phone. Log an offer in Notes and offers. Marking it accepted sets the proposed purchase price for an unlinked deal. Set the stage after offer acceptance in Settings → Rules independently of which deals are hidden. Moving into it on a deal opens the purchase form when the appraisal is ready. A new [research lead](RESEARCH.md) can be short of figures. In that case Today opens the remaining appraisal fields and Hermes receives a list of missing inputs. No score, return or offer limit is reported until the required figures are present. Moves on the board appear on Today. A buyer and template must be confirmed before commitments are recorded.

Choose the people doing the work in Assign the purchase team. Starting the purchase saves a project, its scheduled tasks and a snapshot of the figures. The initial Works line is the total estimate. Replace or reduce it when itemising the budget. Historical reviews without a snapshot continue to read the live deal. Estimates on those projects may change when the deal changes.

Use Record completion on the project or deal. The agreed buyer carries through. Enter the actual date and paid price or link an existing property for that buyer. Future purchases stay in Projects. If an old deal already has a property and an unlinked project, use Link to project on the deal. On the project, allocate synced payments and refunds to the work. Use FreeAgent to change the amount or category. Allocations are local to NectarOS and clear if the mapped property changes. Avoid allocating unrelated income. The project shows links to certificates, tenancy, lender pack and loans. The default completion and refinance tasks advance the deal when checked by the owner. Project and purchase links, appraisal inputs and the original deal are protected in shared views. Reopening a task does not reverse a recorded stage.

The Activity tab on a property links to the individual project task that is ready to start and names the assignee when one is recorded. After the completion task is recorded, open **Earlier purchase checks still open** to see any unfinished steps before completion in the original project template. Review these individually. Recording completion leaves them untouched.

## Saving changes

The connected app saves changed fields. Opening Today or the business briefing waits for pending deal edits to save. A listing price change and an edit to local notes can both survive. If two edits change the same field, copy your local edits and reload to compare before saving. The browser-only workspace stays separate from signed-in records. Existing browser backups remain readable. Deploy the frontend and API together to use the new sync endpoint.

## Funding decisions

Capital & growth, the deal comparison and Finance share the same calculation per buyer. Opening cash comes from the FreeAgent bank balances or the saved balance of an unconnected buyer. Check its date. A failed sync, unknown balance, currency other than confirmed GBP or unpriced active project prevents a firm available cash figure. Cashflow can still show movements from zero. The household figures are sums. A purchase must fit one buyer.

The planner deducts the reserve and outstanding project costs. Works reserve the higher of budget and original works including contingency, less allocated payments net of refunds. Until a purchase has a linked property and an actual date it also reserves the estimated acquisition and holding costs. For an open purchase after completion it retains remaining planned holding costs through the original refinance period, including estimated bridge interest only where no current loan is recorded on that property. Confirm which loans and payments are on file. Unallocated payments may overstate costs and missing liabilities may understate them.

Start a proposal now or at a future month end. All costs for a deal are reserved at its start. The estimate assumes net refinance proceeds, including any repayment shortfall, arrive before a purchase at that same month end. The chart shows pre-tax cash above reserve. It includes portfolio cashflow and first-year operating estimates for the new purchases after refinance. The void control allows for empty property costs. The rate shock applies to new refinance borrowing. Trigger the saved portfolio stress separately to test existing holdings. The net income tile includes estimated tax. Goal pace follows the existing rent less debt metric.

The earliest date tries each start with other selections fixed, keeps the lowest projected headroom at or above zero and requires this deal's refinance within the 12-month window. It makes no allowance for intra-month payment timing. The optional scheduled project releases use original appraisals and dated tasks. They are excluded by default and do not model new loan payments, changes to valuations or fees on those projects. Potential releases from other properties stay outside the forecast. Check lender terms and timing before deciding.

Save a named plan to revisit the selections and stress settings. Reopening recalculates with the current balances and deal assumptions. Start offsets are relative to today. The saved low and monthly figures remain visible. Missing or already purchased deals are flagged. Selecting a plan has no effect on the books or the pipeline.

## Waiting for a reply

In **Settings › Email**, add your email accounts (turn on Track sent mail) and followed domains. Choose the delay in whole days. Zero shows possible follow-ups straight away. To include sent mail in a Hermes job, enable the optional setting and update your existing job with the instruction shown on that page. This shares the message text and recipients with NectarOS. Saving the setting does not install a job. An existing service that already submits outbound messages can continue doing so.

The new instruction uses `email_settings` on each run. Submit a sent copy with `sent_copy: true`, a stable message ID and thread ID, its sending address, the mailbox address and its original date. Both addresses must appear under **My addresses**. Skip messages to outside domains, including copies, and omit attachments, suggested replies and financial entries. Include the same mailbox and thread ID on incoming replies.

Open **Waiting on others** on Today to review the oldest outstanding conversations. A newer message in the same mailbox and thread supersedes the reminder. Check your actual inbox if intake may be incomplete. Open the email to visit its property, mark it done, write a follow-up or request an editable draft. Only a single external To address is prefilled. Choose a recipient yourself for group messages. The app excludes your addresses and copied contacts from the default. Delivery still requires approval.

## AI and operations

Deploy the frontend and API together and restart the Hermes MCP process with the updated connector. See the [Debian upgrade guide](OPERATIONS.md) for migrations and service checks. The existing ASK_AI or statement model powers optional report and document reviews. Each uses the existing JSON client and usage log. Hermes chat continues to use the selected Hermes connection. External actions use the existing approval and delivery setup.

Today recalculates the briefing when opened. Document review reads the first 18,000 indexed characters and only displays findings with a matching quotation. Check context in the original document. A quote supports the extract, not necessarily the interpretation.

For an existing Hermes or n8n schedule, use investment_brief and today for the daily summary. Use property_activity and project_review before proposing a task with propose_project_task. Use appraisal and model_purchases to compare shortlisted leads with available capital. Weekly AI summaries can be requested with authenticated POST /api/investor/insights and an optional entity_id. No schedule is installed or mail sent by updating the code.

### Reviewing a plan or a suggestion

- In Capital & growth, choose **Ask about plan**. Inspect or edit the question and use the two sharing controls before sending. With plan sharing on, the server rebuilds the scenario from saved deals and balances. The model receives the buyer, selected deal IDs, timing, stress settings and forecast. Turning off page context in Settings › Hermes chat also disables plan sharing. The chat panel starts fresh when changing records. Previous conversations remain on the Chat page.
- **Generate weekly AI briefing** sends up to 100 record summaries for the selected scope. It prioritises project overruns, overdue work and compliance issues. Links and supporting figures come from NectarOS. Document review shares the first 18,000 indexed characters, relevant project budget lines and completed-job comparisons from the same owner. Both actions are optional. Without a model the recorded totals remain available.
- Choose **Propose task** on a project finding. Review the proposed title and date, queue it and follow **Review on Today**. The source stays on the approval. The owner can edit or reject it. Approval creates one project task and links back to it. Members with project access can see its name and date. Private document extracts stay off the shared task. Duplicate open tasks and pending proposals with the same project, name and due date are blocked.
- Set the model prices and spending cap in Settings › Assistant and AI. Hermes chat and reviews check the cap before paid calls. This depends on configured prices and reported token usage. A call already in progress may take the total over the limit.
