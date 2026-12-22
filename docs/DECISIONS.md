# Decisions

Settled with the owner in December 2026. Change them only if the owner asks.

| # | Decision | Why |
| --- | --- | --- |
| 1 | Extend this repo (BRR Deal Finder) into the system of record rather than buy a property platform | The deal engine already exists and is tested; off-the-shelf tools don't handle mixed ownership or BRR well |
| 2 | Bookkeeping stays in **FreeAgent**; integrate with its free OAuth API | Already in use; bank feeds and MTD submission stay there |
| 3 | **No new service over £5 a month** for now; prefer free, self-hosted or pay-per-token | Owner's budget |
| 4 | Run NectarOS and PostgreSQL directly on Debian on Proxmox. Keep self-hosted integrations separate | The owner runs a native Debian installation and keeps data locally |
| 5 | AI via **Hermes** (owner's agent) with free models for routine work, Claude or OpenAI for judgement work; approval queue before anything is sent | Cost control and safety |
| 6 | All properties are **managed by a letting agent**, who emails monthly **PDF statements**. The system oversees the agent (statement parsing, reconciliation, compliance chasing, scorecard). Tenant-facing tools are out of scope for now | Matches how the portfolio is run |
| 7 | **Ownership model:** people hold dated shares in owning entities; each property, loan, policy and ledger line belongs to exactly one entity; views by entity, by person (look-through) and household | Properties are held in different structures (e.g. a joint holding with unequal shares, a Ltd company owned 50/50) and must never be mixed |
| 8 | Married couple joint holdings are split 50/50 for income tax unless a Form 17 is recorded | HMRC rule; Form 17 must reach HMRC within 60 days and can't be backdated |
| 9 | **Everything configurable** in Settings: stages, templates (versioned), custom fields, lists, rules, thresholds, rate tables | Owner requirement |
| 10 | CRM is a HubSpot-style table with addable columns, sort and saved views; contacts can be starred as core team and tagged by trade | Owner requirement |
| 11 | Attachments (documents and photos) on any record | Owner requirement |
| 12 | Server written in **plain JavaScript (ESM) with JSDoc**, not TypeScript | Matches the existing front end; one less build step. The design doc says TypeScript: this supersedes it |
| 13 | Fastify + `pg`; tests on PGlite (in-memory Postgres) | Fast tests with no database to install; same SQL as production |
| 14 | Browser-only mode keeps working; server sync is opt-in (Assumptions > Server sync) | Nothing breaks for current use |
| 15 | Deals keep the browser's deal object in `deals.data` (jsonb) | The BRR engine reads it unchanged; columns can be promoted later |
| 16 | Keep handoff docs and the UI design in the repo | So another AI tool (e.g. OpenAI Codex) can continue if Claude credits run out |
| 17 | PropertyData (paid market data) is optional, later only | Over budget; free government data first |
| 18 | Agent statements: free rule-based reader by default; AI reader optional via any OpenAI-compatible endpoint | Costs nothing and keeps statement text local unless the owner turns AI on; Hermes free models fit the same interface |
| 19 | Statements are drafts until a person posts them; errors (total mismatch, unmatched property) block posting | Money in the books should always be checked by a person; the agent's lump sum must reconcile |
| 20 | FreeAgent is read-only for now: import bank lines and match; nothing written back | Books stay as the accountant sees them until write-back is reviewed and approved |
| 21 | FreeAgent tokens encrypted at rest with APP_SECRET (AES-256-GCM) | Tokens give access to the books; a database backup alone should not expose them |
| 22 | Capital planner uses the lender's rental cover (ICR) test as well as LTV: 125% at the stress rate for companies, 145% for personal names (editable) | Most UK buy-to-let lenders cap the loan by rent as well as value; LTV alone overstates what can be released |
| 23 | Listing intake creates deals on the server; browser sync keeps deals created after the browser's last read and hands them back | The browser was the only writer of deals; without this a phone or n8n could add a deal that the laptop then deleted |
| 24 | Digest score is a simple, explained points score until ARV and rent are known, then the full BRR score | Alert emails only give price, beds and words; a transparent score is easier to tune than a guess at ARV |
| 25 | A person's other income is visible to owners only | Needed for the company vs personal comparison, but private to the household |
| 26 | The app never carries out approved actions; an executor (n8n) polls approved items and reports back | One place sends email (n8n with its own Gmail credential); the app stays free of mail credentials and every outbound action has a person's yes on record |
| 27 | The automation token cannot approve; a signed-in person or Home Assistant with a separate APPROVAL_TOKEN can | An assistant must not be able to approve its own drafts |
| 28 | One AI call helper (`chatJson`) with a token log and a monthly £ cap; free models never blocked | Owner's budget: pay-per-token only, with a hard stop |
| 29 | Document search uses Postgres full-text search, not embeddings | Free, no extra service, works offline; embeddings can be added later if recall is poor |
| 30 | Calendar is a read-only ICS feed behind a secret link, not Google Calendar OAuth | Works with Google, Apple and Outlook, no sign-in or Google app to register; the link can be replaced to cut off old copies |
| 31 | Licensing and Article 4 areas are a hand-kept list (setting `area_rules`), matched by postcode prefix | There is no free national register; councils publish their own maps and lists |
| 32 | Sell vs hold is a simple yearly model (interest-only at today's rate, growth and CGT from setting `sell_vs_hold`); companies use corporation tax | Clear enough to check by hand; a guide for a conversation with the accountant, not tax advice |
| 33 | Deal stages live in the Deal Finder's synced settings (`settings.stages`), Lead and Dropped fixed | Deals are still browser-first; intake and the screens rely on Lead and Dropped existing |
| 34 | Viewing checklist answers live on the deal (`deal.viewing`), the questions in the Deal Finder settings (`viewingChecklist`) | Works on a phone without the server; photos need the server (attachments on the deal) |
| 35 | Refurb history matches money lines to line items by words in the description | Cost categories are broad ("Refurbishment"); keyword matching needs no extra tagging and is shown as "yours" so it can be checked |
| 36 | Incorporation check works each property out on its own and leaves the profit in the company by default | Matches how most portfolio landlords use a company (reinvest); extraction % is a setting. CGT shown before incorporation relief, which needs advice |
| 37 | Outreach letters are printed and posted by you; the app only tracks them | No paid mailing service (budget), and nothing leaves the app without a person |
| 38 | Learned statement wording is used only after a person accepts it or makes the same fix twice | One odd correction shouldn't change how every statement is read; rejected phrases are never used |
| 39 | Emails are logged only when a saved contact is on them, as subject plus first lines | Keeps the timeline useful without storing private mail; no attachments |
| 40 | CSV imports always preview first and dedupe money lines by a fingerprint of date, amount and description | Re-importing a statement or a bank export must be safe |
| 41 | Capital vs revenue is suggested, and set automatically only when the category decides it | The repair vs improvement line needs the invoice; a wrong automatic choice would change tax |
| 42 | OCR uses the Tesseract command line when present, in the background after upload | Free and local (no document leaves the server); uploads stay fast |
| 43 | Hermes connects through an MCP server that calls the HTTP API with the automation token | Works with Hermes, Claude Desktop and other MCP clients; the token can't approve, so the assistant only proposes |
| 44 | FreeAgent is one account per owning entity; category mapping is kept per entity | Owner's set-up (a Ltd company has its own books); nominal codes and URLs differ between accounts |
| 45 | Writing to FreeAgent (explanations) only happens when a person approves; the app carries those items out itself (executor `app`) | The one write the app can do safely without mail credentials; the approval is the audit trail. Supersedes the "read-only" part of #20 |
| 46 | Hermes chat goes through the app server to Hermes's OpenAI-compatible API server, never from the browser | Keys stay on the server, works when Hermes is only on the home network, chats and token counts are kept |
| 47 | Approvals are announced by a webhook to n8n; Home Assistant is optional | The owner uses Hermes and n8n, not Home Assistant; n8n can reach Telegram, email or Hermes |
| 48 | Area data uses free sources only (EPC register, planning.data.gov.uk, postcodes.io, ONS rents by CSV) and says which ones weren't checked | Budget; and "none found" from planning data means "none recorded", not "none" |
| 49 | Google Drive uses the `drive.file` scope and copies files; the server keeps the working copy unless told not to | Narrowest Google permission (only files the app made); text reading and OCR need a local file |
| 50 | Sign-in links are off by default and sent by n8n; the answer never says whether an email has an account | No mail credentials in the app; avoids revealing who has an account |
| 51 | HMO and SA income feed the same BRR engine as rent, with their costs as a management % and fixed yearly costs; SA can refinance on a different lender rent | One engine for every strategy, so the cashflow, long-term and stress tabs all work unchanged |
| 52 | Email is read by Hermes (or n8n), not by the app; the app only stores mail from listed domains | No mailbox passwords in the app, and private mail never reaches it |
| 53 | Every email action is an approval: filing documents, posting statements, money lines and sending replies. Pressing Send is the owner's approval | Nothing leaves or changes the books without the owner |
| 54 | Drafts learn from the owner's last sent replies (and their edits to the AI's text) and rejection reasons, per sender type, in the prompt | Improves without fine-tuning or paid services |
| 55 | Deals from the "inactive from" stage (default Accepted) and Dropped are hidden from Deals by default | The pipeline shows only live prospects; the stage is configurable |
| 56 | Invoices are created in FreeAgent straight from the owner's click, as Drafts; the automation token can't create them or mark them sent; nothing is emailed from the app | The owner's click is the approval (like Send on an email); a Draft changes nothing until it is sent from FreeAgent |
| 57 | An invoice (and FreeAgent P&L) always uses the FreeAgent account of the entity that owned the property on the invoice date | Hard rule 1; each entity has its own books (#44) |
| 58 | Custom field stars live on the field definition, so they are the same for every user | Owner's request: starred contact fields show on every contact's left panel for everyone |
| 59 | Maintenance is a project template (`body.type = "maintenance"`), and email is flagged by a word list (Settings › Lists › Maintenance words), not AI | Free, instant and editable; the owner decides with one click |
| 60 | Pending approvals for an email are withdrawn (status `withdrawn`) when it is ignored (all) or done/answered (replies only) | Today's approval list showed emails already dealt with; document and statement proposals keep their value after a reply |
| 61 | FreeAgent is the source of truth for money. Each fetch mirrors bank transaction explanations into `ledger_lines` (`source = 'freeagent'`, keyed by the explanation url); lines deleted in FreeAgent are removed here. For an entity connected to FreeAgent, reports use only those lines; statement and hand-made lines count only for entities not yet connected. No manual money entry in the UI | Owner's request: "I will enter all my financials within FreeAgent"; avoids double counting with posted agent statements |
| 62 | Transfers between accounts, money paid to/from a user and other balance-sheet (general) categories are not profit or loss and are not mirrored; capital asset purchases are marked capital | Keeps P&L the same as FreeAgent's |
| 63 | Deleting a contact archives it (`contacts.deleted_at`); only an archived contact can be deleted for good; archived contacts are purged after `settings.archive.contactDays` (90) by the server twice a day | Owner's request; mistakes can be undone |
| 64 | Files attached from Google Drive stay in the owner's Drive (`attachments.storage = 'gdrive-link'`); removing the attachment never deletes the Drive file; the picker uses the same narrow `drive.file` scope | Drive is the owner's filing system, not the app's |
| 65 | "Always ignore" (`settings.email.ignoreSenders`) still stores the email, as ignored with no proposals, unlike `ignoreDomains`, which never imports | The sender stays out of To do, but nothing is lost and it can be undone |
| 66 | "Remind me later" sets `emails.remind_at`; the email leaves To do and returns when that time passes. The time of day is `settings.email.remindAt` (09:00) | No scheduled job needed, and it works if the server was off |
| 67 | Received email never creates a contact; the owner presses Add Contact. Files from unknown senders stay on the email (`attachments.record_type = 'email'`, owner only) and move to the contact when one is added. `settings.email.addContacts` and the per-domain switch are no longer read | Owner's request; Contacts holds only people the owner chose, so the initials circle on an email means something |
| 68 | Call hours are read from Settings each time a call is due, never copied into a recipe or run. A recipe has hours only if the owner sets them there, and both must then allow the call. `recipe_limits.callAnyTime` switches the Settings hours off | Copies made at save time meant a change in Settings never reached existing recipes, so calls stayed held |
| 69 | Run now, Retry step, Continue, running a one shot again and `callAnyTime` need a signed-in owner; the automation token is refused. Run now skips the call hours and the countdown only, no other limit | These send real calls and messages, some outside the usual hours |
| 70 | A repair moves on evidence (an email, photo, invoice or books line), never on a timer or a guess. Approving the go-ahead message is accepting the price | The owner makes one decision, and the job shows what proved each step |
| 71 | Quotes, "booked" and "completed" are read with editable word lists. Several prices with no total, a question or a "not" count as unclear and go to the owner | Free, checkable, and wrong guesses cost money |
| 72 | A payment closes a repair only when exactly one unclaimed cost at the same property and entity matches | Hard rule 1; two equal bills must not be mixed up |
| 73 | Headings, buttons, menus, fields, tables, boxes, text sizes and icons follow docs/ui/STYLE-GUIDE.md, checked by `src/lib/uiRules.test.js`. Approve stays before Reject, against the usual "main button last" | One look across screens; a familiar order prevents a wrong decision |
| 74 | AI reads a scan; fixed rules decide what would change, and the owner presses the button. The plan is worked out again on saving and refused if the record moved. An older certificate never replaces a newer one | A misread date must be seen before it counts, and never overwrite a better one |
| 75 | Bills added as a scan are only filed. They are not paid or booked | FreeAgent stays the source of truth for money (#61) |
| 76 | Rental law is fixed rules with a GOV.UK or legislation.gov.uk source and the date it was checked. AI is never asked for a legal date | A wrong deadline can cost thousands; a source can be checked |
| 77 | Where the Act (52 or 53 weeks) and GOV.UK (a year) differ on rent increases, use the later date, and start on a rent day | A rent increase that starts too early is not valid |
| 78 | Possession is dates and checks only. The app does not draft notices to leave | It needs legal advice, and a wrong notice can bring a fine |
| 79 | The watchdog asks questions, it doesn't accuse. Fixed rules find them from posted statements, and the owner picks which go in one email | The tenancy or agreed fee in the app may be the thing that is wrong |
| 80 | Short rent is a running total since the agent's first statement, not month by month. A month with a draft statement is not judged | A tenant who pays late and catches up is not a problem |
| 81 | Rents are compared only with real adverts for the same bedrooms and postcode sector, never area averages, and not when the law would not allow an increase soon | An average is not evidence for one home |
