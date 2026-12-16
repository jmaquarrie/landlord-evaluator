# Investor workspace

## From viewing to letting

On the viewing tab, attach photos or audio from a supported phone. Log an offer in Notes and offers. Marking it accepted sets the proposed purchase price for an unlinked deal. Set the stage after offer acceptance in Settings → Rules independently of which deals are hidden. Moving into it on a deal opens the purchase form. Moves on the board appear on Today. A buyer and template must be confirmed before commitments are recorded.

Choose the people doing the work in Assign the purchase team. Starting the purchase saves a project, its scheduled tasks and a snapshot of the figures. The initial Works line is the total estimate. Replace or reduce it when itemising the budget. Historical reviews without a snapshot continue to read the live deal. Estimates on those projects may change when the deal changes.

Use Record completion on the project or deal. The agreed buyer carries through. Enter the actual date and paid price or link an existing property for that buyer. Future purchases stay in Projects. If an old deal already has a property and an unlinked project, use Link to project on the deal. On the project, allocate synced payments and refunds to the work. Use FreeAgent to change the amount or category. Allocations are local to NectarOS and clear if the mapped property changes. Avoid allocating unrelated income. The project shows links to certificates, tenancy, lender pack and loans. The default completion and refinance tasks advance the deal when checked by the owner. Project and purchase links, appraisal inputs and the original deal are protected in shared views. Reopening a task does not reverse a recorded stage.

## Saving changes

The connected app saves changed fields. A listing price change and an edit to local notes can both survive. If two edits change the same field, copy your local edits and reload to compare before saving. The browser-only workspace stays separate from signed-in records. Existing browser backups remain readable. Deploy the frontend and API together to use the new sync endpoint.

## Funding decisions

Capital & growth uses each buyer independently. The starting balance is the existing forecast balance, which may be a saved balance if FreeAgent is absent. Confirm its freshness. Open projects reserve the higher of the works estimate including contingency and the budget, less payments allocated. Until the property is linked the model also reserves estimated purchase and holding costs. A missing budget or early property link can understate costs. Unallocated payments can overstate outstanding costs. Review the list before relying on the estimate.

Each selected purchase starts immediately. The scenario reserves upfront cash, adds estimated proceeds at the end of the refinance month and models first-year monthly net thereafter. The void control delays letting and includes empty property costs. The rate shock applies to new refinance borrowing. Existing portfolio stress is a separate option. Potential releases on existing holdings are displayed separately. The model does not optimise purchase dates or transfer cash between entities. Goal pace uses rent less loan payments, matching the existing metric. The extra monthly net tile also includes operating costs and estimated taxes.

## AI and operations

Deploy the frontend and API together and restart the Hermes MCP process with the updated connector. No new database migration or paid service is required. The existing ASK_AI or statement model powers optional report and document reviews. Each uses the existing JSON client and usage log. Hermes chat continues to use the selected Hermes connection. External actions use the existing approval and delivery setup.

Today recalculates the briefing when opened. Possible follow-ups are outgoing messages with no newer message in the same mailbox and thread. This requires outbound intake with stable thread IDs. Mark finished conversations done. Document review reads the first 18,000 indexed characters and only displays findings with a matching quotation. Check context in the original document. A quote supports the extract, not necessarily the interpretation.

For an existing Hermes or n8n schedule, use investment_brief and today for the daily summary. Use property_activity and project_review before proposing a task with propose_project_task. Use appraisal and model_purchases to compare shortlisted leads with available capital. Weekly AI summaries can be requested with authenticated POST /api/investor/insights and an optional entity_id. No schedule is installed or mail sent by updating the code.
