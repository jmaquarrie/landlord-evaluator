# Roadmap

Five phases, each useful on its own. Work top to bottom; one PR per item where possible.
Tick items in the same PR that delivers them. Full reasoning: `docs/DESIGN.md`.
- [x] Add an owner review area for Maestro, recurring payment evidence, expanded finance reports and release-linked feedback.
- [x] January 2 updates for the shared inbox, SMS, agent outreach, Today, voice, calendar and report controls (F-837 to F-858).
- [x] Reply through Telnyx, manage contacts from calls and texts, bring messages together, and simplify property, appraisal, automation and finance navigation. Use a single Today layout with optional separate task and calendar lists.
- [x] Share record actions across properties, projects, deals, contacts, companies and tasks. Keep task creation and event shortcuts together.
- [x] Personalise menus, Today figures and suggested connections. Batch multi-entity cashflow forecasts.
- [x] Streamline sidebar, settings, Today and automation entry points. Reuse unchanged scheduled Maestro summaries and reduce dashboard reads.
- [x] Visual Finance overview with property filters, linked reports, forecast scenarios and investment headroom.
- [x] Use FreeAgent for connected rent, bank exceptions, category suggestions and optional recurring expense rules. See [Finance](FREEAGENT-FINANCE.md).
- [x] Resize reports on a 12-column grid across Today, Dashboards and Finance Overview. Drag the bottom corner or use arrow keys. Double-click or press Enter to restore automatic height.
- [x] Start portal searches near the requested postcode, explain filtered listings and allow longer retries for timed-out sites.
- [x] Shared Today profit and line items, live refresh with slower fallback, common inbox actions and signed Telnyx SMS intake.
- [x] Today counts only synced FreeAgent rent postings, net of refunds, in both layouts.
- [x] [January amendments](JANUARY-AMENDS.md) with Today priorities, rent comparisons, contact archiving, admin UAT and mobile controls.
- [x] Searchable changelog by UK merge date, automatically updated with each release.
- [x] December 31 feedback F-772–F-791. Invoice revisions, property files and messages, task links and notes, scheduled waits, finance and Today.
- [x] Today shows calendar entries without task due dates in both layouts and in the seven-day count.
- [x] Tasks without a project go into General for their owning entity. Child tasks inherit their parent project. General has no budget.
- [x] December 31 feedback F-742–F-771. Today figures and entity bars, Maestro routing, contacts and tenancies, phone and text inbox, Finance history, navigation and appearance.
- [x] v0.9.0–0.9.3 Settings overview, shared reads and guarded saves, integration checks, AI assignments, spending and outbound safety.
- [x] Today opens in Focus view with decisions, schedule and portfolio health. Expand rent by entity and property in either layout. The top-right settings menu saves Focus or Original per account.
- [x] Today flags blank rent on a live tenancy and skips vacancies. Property forecasts still require a rent figure.
- [x] [0.8.0 action menus](ui/STYLE-GUIDE.md). Shared positioning, keyboard navigation and touch targets. Removed the retired combined inbox panel, old workspace switcher and unused helpers.
- [x] [0.7.0 integration reliability](INTEGRATION-CHECKS.md). Shared Vapi checks, protected call-result recovery and background calendar delivery for viewing changes.
- [x] Opportunity search modal, saved searches and linked website templates (migration 116).
- [x] [0.5.0 financial accuracy and rent reconciliation](RENT-REVIEW.md). Review changes in Finance and on a property, verify payout differences and protect manual decisions.
- [x] [0.4.0 performance checks](STABILITY.md#040-performance-checks). Shared inbox counts, foreground-only mail updates, on-demand Today cards and scoped financial aggregates.
- [x] [0.3.0 consolidation](CONSOLIDATION.md) combines the Maestro, navigation and filter changes, centralises calculations and reduces repeated entity reads.
- [x] Full UX streamlining pass: aligned labels/breadcrumbs/shortcuts and quick-search (`RecordSearchModal`), consolidated duplicate settings cards (`GoogleDirectCard`, `UploadLinksCard`, grouped `AgentDefaultsCard`, `ApprovalRules`, `Notification centre`, live `whatsapp`/`epc` connection status), simplified record pages (consistent `Files` tabs, entity sequences, slimmed `PropertyPage`, archived `Companies`, `Project notes`), cleaned Today/Inbox flows (`BusinessBriefing` tabs, `WhatsappPage` URL sync and auto-read, `CallsInboxPage` cleanup, `ViewingsPage` mobile day times), polished Deals/Portfolio/Work/Finance (`DealInbox` path routes and status chips, folded `OutreachPage` letter and `RentsPage` estimator, Household `Add policy`, grouped `FinanceOverview`, Strategy/Capital cross-links), and refined Automations/Data (`RecipesPage` tabs and empty state, `DataAutomationPage` tabs and `All record types` filter, `TablesPage`/`ListsPage` menu cleanup).
- [x] [29 December amendments and calendar sync](DECEMBER-29-AMENDMENTS.md) (migration 114). Deployment checks cover tenant access, FreeAgent reconciliation and n8n.
- [x] [Local Property Maestro speech](MAESTRO-VOICE.md) with Kokoro, Faster Whisper, Silero and saved briefing answers.
- [x] One row for each email conversation, and one bar over Email, Calls and WhatsApp (decision 248).
- [x] [Property operations](PROPERTY-OPERATIONS.md) (migration 109). Inherited operating profiles, agent commitment tasks, property checks and history, a quieter Today view and opt-in recipes for deal stages and letting agents.

- [x] Stability review (migration 108). Reconcile shared payouts, recheck rent chases, align loan schedules and mixed-loan forecasts, protect signed files and workflow retries, bound dashboard and message reads, and show Strategy on phones. See [release checks](STABILITY.md).
- [ ] Compare historical rent exceptions on a private database copy and verify live provider receipts, unresolved calls and real-device timings.
- [x] Reserves for each home (decision 244, migration 107): a share of its value, 5% unless changed, or a set figure, in Settings > Finance > Reserves. Used by Today, Cashflow, Borrowing, Capital & growth and the strategy planner
- [x] Finance overview: Reserved by projects beside Borrowing, and estimated costs by project under the vacancy report (decision 245)
- [x] Selective licences by postcode (decisions 240 to 243, migration 106): council areas with wards, fee, years and end date, a licence check added to each home inside one, with the same alerts, chasers and calendar dates as certificates, and its fee in the forecast. Starts with Blackpool (`licences.js`, `areaRules.js`)
- [x] F-610 to F-627 (decisions 227 to 231, migration 103): readable table columns and date boxes on phones, a table of contacts to call from, deals that always remortgage, rent received that can be changed and tied to a transaction, and even project bars in Work.
- [x] The Companies House key has a box in Settings › Connections (decision 232).
- [ ] Check the date boxes on a real iPhone, and Companies House with a real key.
- [x] Simpler with nothing removed (decisions 221 to 226): unused pages wait under More, the same tab names on every record, Add note as a button, one View button on lists, one Finance overview, and Settings › Connections.
- [ ] Look at Settings › Connections with the owner's real services, and at the phone menu on a real iPhone.
- [x] One library of reports (decision 205, migration 095): `reportLibrary.js` lists every ready-made card, `ReportLibrary.jsx` shows them with your own and the templates, and dashboards hold both.
- [x] Work and Contacts are one list each (decision 206): `ContactViews.jsx` and `contactViews.js` hold the row along the top of Contacts.
- [x] One box to find, do and ask (decision 207), and Settings under six headings (decision 208, `settingsMenu.js`).
- [x] Closer to Attio (decisions 209 to 211): `ListFrame`, `ListBar` and `ListTable` for every list, plain boards, one page for every record.
- [x] AI summary at the top of each record (decision 212, migration 096): `recordSummary.js`, `RecordSummary.jsx`, prompt in Settings › AI.
- [x] One size for controls, text and boxes everywhere (decision 213), kept by `uiRules.test.js`.
- [x] Projects and Work show what can be started, the rest folded (decision 214, `waitingIds` in `taskChain.js`), with tabs on a project.
- [x] Rules sit on the settings page of what they change (decision 215, `Rules.jsx`), and the target return is in Buy box.
- [x] Fewer tabs: Borrowing and insurance, and Research (decision 216).
- [x] Record owners: every record says whose it is, new ones are yours, and Settings › People and access chooses who can change that (migration 093, decision 187).
- [x] F-598 to F-609, except F-604 (decisions 195 to 199): letting agents chosen by company, one card of a report on Today at a time, the month so far beside the greeting (migration 094), Owners under Portfolio, One-shots beside Recipes, Report Marketplace, My Properties, and a contact timeline that folds.
- [x] F-580–F-596. Press a bar, an area or a figure to see the records behind it (`Behind.jsx`, decision 188). Drag a report's corner for half or full width. Reminders for a whole project, counts on Inbox, a Data menu, an Attached tab on a property and the age of a listing. F-577 to F-579 came with F-550.
- [ ] Record owners on custom reports, dashboards, call records and invoices, which have none yet.
- [x] Negotiate price on a deal: set your limit before you ring, then see at each price whether to say yes, what it does to your cash and what would have to change. Prices from both sides are noted on the deal (`src/lib/negotiate.js`, decision 178).
- [x] Print and Save as PDF on every dashboard, custom report and Finance report (`ReportMenu.jsx`, `reportPdf.js`, `printPdf.js`, decision 176).
- [ ] Try Print on a real iPhone, a Mac and in Firefox.
- [x] Plain-language recipe and one-shot builder. When, who and what happens next are picked from menus, details show as named labels instead of `{{code}}`, and rare settings sit under More options (decision 171).
- [x] Data tables (Data › Tables, migration 087): your own columns, a row for each reply as it arrives or from an Add to a table step, and the table as a detail in an email. AI fills in the columns (`server/src/domain/dataTables.js`). See [Tables](RECIPE-MARKETPLACE.md#tables).
- [x] One recipe for many people (migration 088): For each person, Wait for everyone, Ask me to choose, Fill in a table and Find people online. An email is approved once for everyone and for later runs, a recipe can go back to an earlier step, calendar entries can remind you, and the limit is 60 steps. See [One recipe for many people](RECIPE-MARKETPLACE.md#one-recipe-for-many-people).
- [x] A call step can ring again when nobody answers. The usual gap is in Settings › Recipes (`src/lib/callRetries.js`).
- [ ] Try Find people online with the owner's research agent, and a reminder in a real Google Calendar.
- [ ] Try a table with real replies and the owner's AI model.
- [x] [Recipe Marketplace](RECIPE-MARKETPLACE.md) with inactive examples, personal copies, local report and data steps and authenticated incoming events. Migration 085 keeps the original examples off.
- [x] Update a directly linked record from the existing multi-field recipe step. Resolve the link at execution and honour dry runs.
- [x] Trigger recipes on real board transitions and new unmatched FreeAgent lines. Keep recipe outreach approval explicit.
- [x] F-550–F-579 (F-528–F-549 came in PR 121). Contacts has Smart lists and Work has Tenant projects. A recipe says what it does at the top (`recipes/summary.js`, migration 086), repeats a step for each person on a plain list, and a one-shot starts from your recipes or the marketplace. Reports have default dates and export to PDF (`reportPdf.js`). Any window can be minimised beside Ask (`dockedModals.js`). An email or call shows each step taken on its timeline (`stepsTaken.js`), a call's result goes on Today instead of an email, New writes a blank email, and Call rings someone from the browser or the phone (`directCalls.js`, `browserPhone.js`). Dotted handles need a one second hold on a phone (`holdToDrag.js`). [Setting up browser calls](AUTOMATIONS.md#22-calls-you-make-yourself).
- [ ] Try a real browser call with the owner's Telnyx account, recorded and not recorded.
- [x] F-457–F-470. Opportunities has its own menu item and count, and Deals counts open deals. Today shows opportunities to review and this month's profit, and a decision from a run links to the run and its record. Auction listings carry a tag. Deals gain a rent estimate from homes nearby (also in Evidence) and a score that explains itself. Contact fields keep a history with restore. Project reports hide one by one. A run page follows its run, duplicating offers the same contact again, and a failed search keeps a step by step log (`researchLog.js`). The EPC key is entered in Settings › Property data, and archiving the open email moves to the next.
- [x] F-471–F-488. Today's items come back next week, month or year, or are ignored until there is more to them. Dashboards: Finance by month, and Sales months that open to their deals. Deals: a sideways scroll bar always in view, a remortgage after 24 months by default (up to 60), and the money to leave in set from any deal. Tasks say what blocks them, and moving a due date offers to move the tasks behind it (`taskChain.js`). Portfolio shows year bought, rent, profit this month and equity. Recipes have one Actions menu, and one-shots a quick delete. F-474, F-475 and F-479 were already in from F-446 and F-447.
- [x] F-511–F-527. A Back button on every page. Every menu has icons and ends with Ignore, Activity, then Delete (`menuIcons.js`, `menuOrder.js`). Drafts can be archived and restored (migration 078). A task can be for Me, a letting agent, a tradesperson or a broker, and late rows are soft red. Lender pack bank statements say which months they cover and need the latest three full ones; tax papers say their tax year (`packPeriods.js`). Local rents on a property come from the ONS file for its own bedrooms. Photos in lists use a small copy. One box of guidance goes to every AI call. Show on Today is a link in the report's top bar. A search above the Settings menu looks through every page's wording and marks it (`scripts/settings-index.mjs`, `settingsSearch.js`). Forms open only from a button, never from going to a page. Switches are back to their earlier look with a light tint.
- [x] F-494–F-510 and Domain. Settings › Domain holds the app's address, and every link, callback and sign-in uses it (`publicUrl.js`, `appUrls.js`). A property's Money page shows the owner's FreeAgent lines that name no property, to tie by hand (`lineProperty.js`, migration 077). Local rents count part postcodes and say which were left out and why. A recipe attached to a record fills in what the record knows (`recordInputs.js`). A deal has Emails and Calls tabs, Email agent, and asks why when it is dropped (`dealContact.js`). New opens the form as well as the page (`useNewLink`). Several recipes or one-shots can be deleted together. Finance periods are Year, Quarter or Month, then which one.
- [x] F-489–F-493. A deal shows price per square foot in place of the score box (`floorArea.js`). Properties found by one search run share a notification, which opens Opportunities on that run (`found_run`). The page colour fades over the top of background pictures. Email has Sync, which makes n8n check the inboxes (`n8nMail.js`, API key in Settings › Workflows), and every expanded email has its own actions and files.
- [x] [Read-only access for outside AI agents](MCP.md) on its own port, with a key for each agent (`server/src/mcp`, migration 066).
- [x] Call recordings play in Calls: NectarOS fetches them from Vapi with its key (F-389, `recipes/recordings.js`). Recipe calls and texts convert 07 numbers to +44 (`phone.js`), and calls with no saved assistant send a model. Archive sits beside Actions on a computer (F-390).
- [x] Vapi calls work without a public address: NectarOS fetches each result itself (`collectFinishedCalls`).
- [ ] Put that port online through a tunnel, and check nothing else is reachable. Script ready: `deploy/setup-mcp-tunnel.sh`.
- [x] Approving a call rings the contact (`callRequests.js`), from Ask, Today, the bell or Telegram. History › Logs shows the last 24 hours of app, server, background and outside activity (`logs.js`, migration 065). On phones, page buttons sit under the tabs.
- [x] F-271–F-282. Floor plan bulldozer, right-click door swing, scroll zoom and maintenance that survives removals; service charge reports, a main property photo and created dates on maintenance; project buttons in one row; Ask 🤖 bubble; decisions on Today open their record. [Checks for the owner](DEC21-UAT.md#f-271f-282).
- [x] Show sent and received email together on a newest-first dotted timeline. Expand or collapse each message and keep replies linked across sending inboxes.
- [x] Link emails to portfolio properties, pipeline opportunities or inbox prospects. Show Check with Hermes only without configured email accounts. Group tags beside Actions with the property selector below, pick a reply account, write in a 15-row editor and collapse extra blank lines in displayed messages.
- [x] Explain pending decisions on Today, expand supporting details, and snooze individual decisions until a UK date and time with early restore.
- [x] Save booked viewing checklists, saved notes and checklist photos on lost signal. Reconnect in the same account to sync. Open the viewing before going offline. Photos require IndexedDB.
- [x] [Data automation](DATA-AUTOMATION.md). Owner smart lists, entry and exit runs, playbooks, calculated fields, explainable scores, working hours, goals, optional corrections, duplicate review and activity by record. Migration 083.
- [x] Draw [property floor plans](FLOOR-PLANS.md) on a metre grid, label rooms, record finishes and track project tasks and dated repairs by wall or square.
- [x] F-248–F-270. One section bar on every list page (title, its pages, related settings), linked breadcrumbs, full-width pages, parent menu items open their first page, Recipes under Deliver and Workflows under Assistant, household selector at the bottom of the menu, one Actions dropdown style and header bubbles as tall as buttons, Edit project, move a task to another project, attach emails and contacts to a task, past Area finder searches, Contacts column picker. [Checks for the owner](DEC21-UAT.md#f-248f-270).
- [x] F-193–F-225. Simplify Today and record actions, add calendar filters and shortcuts, improve task and Gantt editing on phones, capture business contacts and add recipe routing and live action countdowns. [Checks for the owner](DEC21-UAT.md).
- [x] [Record activity](AI-RECORDS.md#activity-calls-and-recipe-history). Link notes, changes, calls, one-shot and reusable recipe outcomes to the relevant records.
- [x] [Cross-screen Hermes changes](AI-RECORDS.md). Look up supported records and custom fields, review changes on Today and apply approved edits through the existing domain rules.
- [x] NectarOS 0.1.1 (F-132 through F-166). Add UAT, record-bound one-shots, contact email, project controls, 14-day file cleanup for lost and dropped deals and dashboards. Automate patch releases after merges.
- [x] F-167. Provide an opt-in n8n cookie override for isolated local HTTP testing.
- [ ] Verify the external n8n host uses HTTPS and test editor access in Safari.
- [x] Follow conversations across senders using mailbox-scoped delivery receipts and reply headers. Flag automatic responses and delivery failures, suggest links to open maintenance jobs and keep sent-folder monitoring optional.
- [x] Instant inbox. Screen new IMAP arrivals in the existing n8n intake, follow contacts and domains, check phrases and an optional alias, and update the open inbox without AI.
- [x] Connect call outcomes, reply-aware sequences, property activity, date registers, approved bookings and maintenance proposals. See [setup and verification](AUTOMATIONS.md#17-instant-property-inbox).
- [ ] Verify actual call outcomes, mail delivery receipts and calendar updates with production credentials. Add inspection evidence review, arrears escalation and broker packs to the existing workflows.
- [x] Record sequences. Owners can build and enrol from incoming emails, contacts, companies, deals, properties, projects and entities. A single prompt drafts an editable timeline of emails, waits and AI calls. Calls and emails require approval. Review recent runs from Add recipe.
- [x] Search pages and records by keyboard, browse large contact lists on phones, simplify inbox filters, restore run history navigation and reduce repeated dashboard lookups.
- [x] Notification Center: top-right bell and expandable right panel showing attention items most recent first, hide-only dismissals, inline per-item actions, and Settings › Notifications to toggle any item type.
- [x] Project task views and Gantt chart: List, Kanban, Calendar, and ClickUp-style Gantt chart inside projects and tasks views with bar drag/resize, drag-to-link dependencies, critical path highlighting, configurable left columns, full-screen mode, and popup task editor.

Status key: `[x]` done · `[~]` partly done · `[ ]` not started.

---

## Phase 0: Foundation (database, API, sync, configuration)
- [x] Scope Today work to relevant dates and fetch detailed reports on demand.

**Done when:** the owner can run the server on the LXC, import the browser backup, and see the
same deals on phone and laptop; every record type can carry custom fields and attachments; every
change is in the audit log; a nightly backup is restored successfully once.

- [x] Postgres schema for people, entities, dated shares, properties, ownership history, deals,
      contacts, record links, projects, tasks, loans, insurance, compliance, ledger, attachments
      (`server/migrations/001_init.sql`)
- [x] Configuration tables and seed: custom fields, pipelines, versioned templates, lists,
      effective-dated settings, automation rules (`002_seed_config.sql`)
- [x] Node API (Fastify): generic CRUD with filters, search, sort, custom-field validation,
      audit log (`X-Actor`), optional bearer token
- [x] Ownership rules: rows tied to a property must match the entity that owned it on the date;
      property transfer between entities keeps history (`POST /api/properties/:id/transfer`)
- [x] Ownership maths: shares on a date, 100% check, look-through, income tax split
      (married couple 50/50 unless Form 17), penny-exact splitting (`domain/ownership.js`)
- [x] Config API: templates (new version on save), lists, settings with `?at=`, export/import
- [x] Attachments on any record: upload, list, download, delete (local disk)
- [x] Projects from a template version with dated, dependent tasks
- [x] Tasks workspace with blank projects, nested subtasks, list, board and calendar views
- [x] Browser app sync: `GET/PUT /api/state`, backup import `POST /api/import`,
      Assumptions > Server sync (browser-only mode unchanged)
- [x] Direct installation on Debian on Proxmox, example systemd unit and production database check.
      Native backup and restore preserve explicit destinations and refuse non-empty targets.
- [x] Optional Docker Compose (Postgres + server serving the built app), `.env.example`
- [x] Handoff docs and UI design in the repo
- [x] Include the shared sync module in the Docker runtime and verify server imports during the image build.
- [x] Money in and out entered by hand per property, profit by property per tax year (Finance)
- [x] Sign-in for several people (owner, spouse, accountant, broker) with per-entity view or
      edit access; automation token for n8n/Hermes (`003_auth.sql`, `domain/access.js`)
- [x] Sign-in links by email (n8n sends them; off by default, Settings › People and access). Passkeys not done
- [x] Nightly backup script (database + documents, `age` encryption, `rclone` off-site) and
      restore script, round-trip tested; see `docs/OPERATIONS.md`
- [ ] Owner to set up the cron job and do one restore test on the real server
- [x] Attachments copied to Google Drive (`drive.file` scope, Settings › Server and data › File storage), optional local copy, photo thumbnails in every documents list
- [x] Historical import from CSV with preview: money lines (bank or FreeAgent export, deduped), certificates, tenancies (Settings > Import)
- [x] Settings screens: custom fields, lists, project templates (editor, versions), compliance
      rules and thresholds (effective dates), automations, people and access, settings file
- [x] Settings: edit deal pipeline stages (Settings › Rules › Deal stages; Lead and Dropped are fixed, kept in the synced Deal Finder settings)
- [x] App shell from the design: dark sidebar, entity switcher (Household / each entity), Today
      page with what's coming up, live projects and the deal pipeline

## Phase 1: Portfolio and compliance

**Done when:** every owned property is in the app under the right entity with its loans, policy
and certificates; the Today page lists what's due in the next 60 days; a missing certificate
triggers a drafted email to the letting agent for approval.

- [x] Entities and people screens; ownership shares editor with dated history, the 100% check,
      Form 17 dates, economic vs income tax split on any date
- [x] Property page with tabs: overview and ownership history (with transfer), compliance, loans,
      insurance, money, documents
- [x] Tenancy summary on the property page: tenants, rent and frequency, fixed term, deposit,
      scheme and protection dates; flags for unprotected deposits and fixed terms ending; rent
      on each agent statement checked against it
- [x] Compliance register driven by `settings.compliance_rules`, per nation; next due date worked
      out from the interval; "add the standard checks" per property; due items on Today
- [x] Reminder emails to the letting agent: certificate chasers drafted into the approval queue,
      sent by n8n once approved, certificates then marked requested (`POST /api/chasers/run`,
      wording in Settings > Assistant, timings in setting `chasers`)
- [x] Letting agent PDF statement parser: extract per-property rent, fees, repairs; check totals
      add up to the lump sum paid; post to `ledger_lines` per entity; flag repairs over the
      approval limit. Free built-in reader with wording rules in Settings, optional AI reader
      (any OpenAI-compatible endpoint), review screen in Finance > Agent statements, n8n email
      recipe in docs/AUTOMATIONS.md
- [x] Statement follow-ups: over-limit repairs on posted statements become a drafted query to the
      agent in the approval queue; rent expected vs received is checked on each statement
- [x] Learn new statement wording from corrections (categories and property names; used after accept or two same fixes; Settings > Rules)
- [x] Agent scorecard (Finance > Letting agents): rent collected vs expected, months with no rent,
      fees vs agreed, repairs and over-limit repairs, certificates overdue or missing, statement
      timing, chasers sent; 0-100 score with reasons. Days to fix repairs needs repair jobs logged
- [x] Loans with fixed-rate end alerts (Finance and Today), ERC, personal guarantees
- [x] LTV from valuations (property Value tab, Finance > Reports > Balance sheet)
- [x] Insurance register: renewal dates, sum insured vs rebuild cost flag
- [x] Personal guarantees: recorded on each loan; Finance > Guarantees totals what each person
      has guaranteed across every entity
- [x] Company admin dates: accounts and confirmation statement due, from Companies House
      (free key, pasted in Settings › Connections) or typed in; shown on the entity page and Today
- [x] Contacts table, HubSpot style: choose columns (custom fields included), sort, saved views
      (stored per browser), core-team star, trade filter chips, bulk actions, CSV export
- [x] Contact page: details, linked properties/projects/deals/entities, documents, change history
- [x] Project board and project page from templates: stage progress, tasks with due dates,
      behind-plan warning, owners from contacts, photos and evidence
- [x] Budget vs actual on projects: budget lines per category, spend = ledger lines tagged with
      the project (added on the project, in Finance, or from an agent statement line), overspend
      and contingency warnings (setting `project_budget`)

## Phase 2: Money (FreeAgent, P&L, MTD)
- [x] Share budget responses and use consistent project checks and duplicate handling for call and email tasks.

**Done when:** each entity's P&L per property for a tax year matches FreeAgent, the person view
shows each person's share for Self Assessment, and the MTD quarterly figures are produced.

- [x] FreeAgent OAuth (free API; one connection per FreeAgent account/entity, tokens encrypted
      with APP_SECRET); import bank accounts and transactions; match each entity's share of the
      agent's lump sum to posted statements (auto when unambiguous, manual otherwise); Finance >
      Bank; Today alert when a payment is not in the bank (built against a fake FreeAgent in
      tests; first real connection still to do)
- [x] FreeAgent categories and explanations: chart of accounts per entity, mapping with suggestions
      (Settings › FreeAgent), matched agent payments split by category and explained in FreeAgent
      after approval (executor `app`); payments out explained from Finance › Bank
- [ ] Note: FreeAgent's Properties endpoint only works for UK unincorporated landlord accounts;
      for companies tag by project or keep the property link in this app
- [x] P&L per property, per entity, per person (income tax split; company profit shown by
      shareholding), household; finance costs separate (Section 24 credit for individuals);
      Finance > Profit and loss, CSV export
- [x] Capital vs revenue on every cost (field on every ledger, statement and budget line);
      capital gains base cost per property done (purchase price + buying costs + capital spend);
      suggestions and a review list (Finance > Capital or revenue, setting `capital_revenue`)
- [x] Cashflow forecast and stress test per entity: 12 months from tenancies, agent fee,
      allowances, loans (revert rate after a fix; interest-only or repayment) and insurance;
      adjustable rate rise, voids, rent drop and big repair; reserve target check (Finance > Cashflow)
- [x] MTD for income tax pack per person: cumulative quarterly figures and the qualifying-income
      check (thresholds in setting `mtd_thresholds`; property income only, add self-employment)
- [x] Valuations over time, equity, net worth per property, entity and person
- [x] Lender packs (portfolio schedule, assets and liabilities, rental cover, guarantees) as a
      printable page (`#/lender-pack`, from Finance > Capital planner)
- [x] Capital allocation planner: cash above reserve plus equity release per property at a target
      LTV, capped by the lender's rental cover test; what-if inputs (setting `capital_planner`)

## Phase 3: Prospecting and CRM
- [x] Keep planned works in viewing offers and distinguish extra, included and replacement costs.

**Done when:** listings arrive in a morning digest scored against the buy box, the owner can
move a lead to an offer in two taps, and every agent conversation is on the contact.

- [x] [Hermes postcode searches](RESEARCH.md) with per-site reports, independent agents,
      schedules and missing-data choices. Review matches in Deals › Deal inbox, shortlist
      or dismiss them and convert to a Lead on an owner click.
- [x] Deals map with stage icons, hover and keyboard previews, shared postcode groups,
      stage filters and a list of deals still missing a location
- [x] Listing intake from portal alert emails (Rightmove/Zoopla/OnTheMarket alerts) via n8n:
      built-in reader, new Lead deals, duplicates matched, price drops recorded; browser sync no
      longer deletes deals the server made after the browser's last read
- [x] Chrome extension (`extension/`): save the Rightmove, Zoopla, OnTheMarket or agent listing you're
      looking at as a Lead deal, fields checked in a popup first; says if it's already saved
- [x] Chrome extension in Gmail: pick a person in the open email, read their signature (phone, job
      title, company, website, address), push them to Contacts and Companies (blank fields only),
      no company for personal domains (Settings > Rules > Contacts from email), optionally save the email
- [x] Rent comparables from to-let alert emails; rent estimate per sector and beds (Deals > Rents)
- [x] Free data: EPC register (key in Settings › Property data, or `EPC_API_KEY`), planning constraints, ONS rents (CSV import) on the
      property Area tab and the deal Evidence tab; Land Registry already in the deal finder
- [x] Morning digest with buy-box score (Today > New listings; `/api/digest.txt` for n8n to email)
- [x] "Which entity should buy?" comparison in the deal page (tab "Which entity buys")
- [x] Contact page with timeline, follow-up cadences (per contact or per type), follow-ups on Today
- [x] Log emails to the timeline automatically (`POST /api/intake/email`, n8n recipe) and AI reader
      fallback for alert emails the built-in reader misses
- [x] Viewing checklist with photos (deal tab Viewing; questions editable in Settings › Rules); refurb estimator learns from past projects' money lines (£/m², overrun, price per item)
- [x] Vendor outreach letters (Deals › Outreach: paste addresses or pick deals, print, follow-ups, reply → deal + vendor contact); licensing and Article 4 checks; deal post-mortems (project page Review)

## Phase 4: Agent operations (Hermes)
 - [x] Handle Vapi reports after imports, batch history reads and show verified delivery.

**Done when:** Hermes drafts the routine work overnight and the owner approves it from the Today
page or Home Assistant, with token spend under the monthly cap.

- [x] Approval queue table and API; Today page "Waiting for your approval"; history in
      Settings > Assistant; the automation token can't approve its own proposals
- [x] Token log per job and monthly cap (`ai_usage`, setting `ai_budget`, model price table);
      in-app AI calls logged and stopped at the cap; `/api/ai/allowance` and `/api/ai/usage`
      for Hermes and n8n
- [x] Hermes connector: MCP server in `connectors/hermes-mcp/` (reads the API, proposes, logs tokens;
      can't approve)
- [x] Chat with Hermes in the app (Chat page and "Ask Hermes" on every page; agents picked in
      Settings › Hermes chat from each Hermes API server; page context; history saved)
- [x] Approvals announced by webhook to n8n (`APPROVAL_WEBHOOK_URL`) for phone buttons; Home
      Assistant optional
- [x] Home Assistant notifications with approve/reject (optional; HA_* env, YAML in AUTOMATIONS.md)
- [x] Ask your documents: text from PDFs and text files indexed on upload, full-text search,
      optional AI answer with sources (Ask page)
- [x] OCR for photos and scanned PDFs so they become searchable (Tesseract when installed; Docker image has it)
- [~] Google Calendar sync (done: subscribe-by-link ICS feed, Settings › Calendar); goals and pace (done: Finance › Goals, Today card); sell vs hold (done: property tab); incorporation check (done: Finance › Incorporation)

## Requested 2026-12-14 (batch 2)

- [x] Contacts: starred custom fields on the left panel (same for every user); "Edit custom fields" shows every field and adds new ones
- [x] Invoices in FreeAgent: create (Finance › Invoices and the property's Invoices tab), refresh, mark sent, open in FreeAgent
- [x] Profit and loss shows the selected entity's FreeAgent figures beside the app's
- [x] Maintenance project type; emails that read like maintenance offer "Create maintenance task"
- [x] Email shows which of your addresses received it (set them in Settings › Email › Email accounts)
- [x] Letting agent on the property (Overview › Edit) with all emails recorded from that agent
- [x] Today's approval list drops emails once they're done, ignored or answered
- [ ] Next: email an invoice from FreeAgent through the approval queue; contact table columns for starred fields

## Requested 2026-12-15 (batch 3)

- [x] Finance mirrors FreeAgent: each fetch reads bank lines and their explanations (category, property/project)
      into the books (`ledger_lines.source = 'freeagent'`); no manual money entry; Finance › Overview and
      Transactions, property Money tab and every report read the books (DECISIONS #61)
- [x] Link each property to its FreeAgent property (landlord accounts) or project (companies): Settings › FreeAgent
- [x] Contacts: delete from the table, the right-click menu and the contact's Actions menu; deleted contacts
      go to an archive (Contacts › Archive), restore or delete for good; purged after 90 days (`archive.contactDays`)
- [x] HubSpot-style UI: grouped left rail, top search bar (contacts, properties, deals), flatter cards,
      three-column contact record with quick actions
- [x] Deals as a Kanban board (Board/Map/Table toggle), drag between stages, add/rename/reorder/remove stages on the board
- [x] Dashboards in the left menu: books KPIs, money in/out by month, FreeAgent P&L per account, rental cashflow
      forecast, profit by property, biggest costs; tiles chosen with Customise (now on Finance › Overview, `dashboards.hidden`)
- [x] Google Drive: own Settings page; attach files already in Drive with Google's picker (`GDRIVE_API_KEY`, `GDRIVE_APP_ID`)
- [ ] Next: open the exact FreeAgent bank line from Transactions (needs FreeAgent's web URL pattern); saved
      dashboard layouts per user; drag to reorder dashboard tiles
- [x] Feedback tab on the right edge of every page: notes saved per page on the server (migration 025), edited or
      deleted from a one-line list; Settings > Enhancements downloads them all (Markdown grouped by page, or JSON)
      to paste to an AI agent as the next to-do list

## Later

- [x] New strategies: HMO, serviced accommodation, commercial — `properties.strategy`, compliance
      rules limited by `strategies`, project templates "HMO conversion" and "Serviced accommodation setup"
- [x] HMO room-by-room rents and SA nightly income in the deal calculator (deal tab Strategy; `src/lib/finance/strategy.js`)

---

## Open decisions for the owner

Decided: FreeAgent is one account per entity (each company has its own). Hermes is the AI
interface and n8n runs workflows; Home Assistant is not used.


- MTD start date for each person
- Which automations may send without approval, and the monthly token cap
- Whether a Form 17 is filed for the jointly held property (the app assumes 50/50 for income tax
  until a signed date is recorded on the shares)

## Connected investment workspace

- [x] Start a purchase from a deal with an appraisal snapshot, task assignments and a works budget.
- [x] Keep purchase links across syncs, reject conflicting edits and test ownership and rollback at completion.
- [x] Carry the team and project into the portfolio and show dated property activity.
- [x] Allocate mirrored payments to projects and separate project commitments from available cash.
- [x] Show follow-ups, rent shortfalls, project progress and possible releases. Model multiple purchases per buyer.
- [x] Stage purchases, save scenarios and compare cash above reserve across Deals, Finance and Capital & growth.
- [x] Give Hermes appraisal, scenario, project, property and approval tools. Offer cited document findings and a weekly review.
- [x] Review the selected purchase scenario in Hermes with sharing controls, check document sources and edit proposed tasks on Today. Verify the journey with a simulated provider.
- [x] Show an incomplete research lead as a missing appraisal in Today, the briefing and Hermes. Flush pending deal edits before loading reports.
- [x] Open the next ready project task from property activity. Keep outstanding pre-completion checks visible.
- [x] Link email follow-ups to the conversation and property. Add an optional sent-folder instruction, a delay and owner-reviewed drafts.
- [ ] Operational rollout and verification with the owner's FreeAgent mapping, mail intake and installed Hermes connector.

See [Investor workspace](INVESTOR.md) for assumptions and rollout notes.

## Owner requests from 18 December 2026

- [x] F-2 · Confirm completion of all open enhancements. Keep dropped and newly added notes unchanged.
- [x] F-3 · Give Buy box its own Deals tab and move the pipeline up.
- [x] F-9, F-10, F-17 · Put the household, entity and property selector and the account menu in the top bar. Remember collapsed navigation groups in this browser.
- [x] F-11 · Open the existing n8n editor in Workflows and set its address in Settings.
- [x] F-1 · Repair Google Picker settings in the app and attach existing shared files through Drive when the Picker is unavailable.
- [x] F-14, F-15 · Browse recent files by record type in Ask Docs, expand a group and filter by name, record or tag.
- [x] F-22 · Track each site independently, use Hermes background runs when available, configure time limits and retry failed sites.
- [x] F-12, F-23 · Create named agents from connected profiles and provider models, switch them in chat and research, approve page changes and publish to Hermes or n8n. See [Agent Workshop](WORKSHOP.md).
- [x] F-13 · Request a manual Hermes mailbox check in Email and report actual arrivals.
- [x] F-19 · Schedule contact workflows from Engagement with editable drafts, AI assistance, removable templates and owner approvals.

## Owner requests from 21 December 2026

- [x] F-292–F-310. Recipes: call hours come live from Settings (they were copied into every recipe and run, so changing them did nothing) and can be switched off; a held call shows when it will run, runs by itself then, and has Run now. One shots can be run again, retried from a failed step, or continued with steps added at the end; Clone on recipes and one shots; Show on Today step (`today_notices`, migration 052); Refine with AI on a call brief; safety score and guards in the run popup; tags named after the record (`contact.name`, `company.name`). Tasks: drag to order the list, click an empty day on the Gantt to add a one-day task. Contact page files finished recipes under Complete recipes. [Checks for the owner](DEC21-UAT.md#f-292f-310).
- [x] F-283–F-290. Email attachments: Word, Excel, PDF, text and scans are read, "Read with AI" lists the key facts of a file (kept in `attachments.details`, migration 051) and an invoice can be saved from there. Inbox filter on Email and a default property per inbox in Settings › Email. Tags sit at the bottom of an email. Gantt bars pass under the table and rows show where they will land. Project stages can be dragged and the task's stage box offers the existing ones. Even gaps on AI and Hermes. Fixed: Chat agent and Hermes server changes were saved under the wrong setting name since PR 45. [Checks for the owner](DEC21-UAT.md#f-283f-290).
- [x] Simplify Settings: grouped menu (You, Connections, Workspace, Automation, Admin). Hermes chat and Assistant merged into AI and Hermes; Import moved into Server, data and import. Old links still open the right page.
- [x] One Email settings page: a single list of email accounts (import every email, track sent mail, last email seen), one card for what counts as property mail, replies, the optional Hermes job and the contact lists that were in Rules. The n8n setup guide moved here from the Email page.
- [x] AI triage for n8n importing every email: rules first, then the email agent decides property-related and urgent; skipped mail listed for review (migration 047, `domain/emailTriage.js`).
- [x] Optimisation: Settings sections and the Drive picker load on demand (Settings chunk 155 kB to 86 kB, first load 326 kB to 306 kB); removed unused screens and duplicate email settings code.
- [x] Speed pass: API replies are gzip/brotli compressed (@fastify/compress), the build writes .br/.gz copies that the server sends as they are, hashed files under assets/ are cached for a year (index.html is checked every visit), sign-in check is one query, identical GETs in flight share one request (`src/os/api.js`), Today no longer downloads the Projects, Property, Growth pages or the chart library before it shows (`src/os/summaries.js`), and long task lists skip off-screen layout. First visit on a 20 Mbit/s link: 1.6 s to 0.5 s; data sent across all screens 9.9 MB to 1.2 MB.
- [x] Full UI pass: one bar per page, explanations behind (i) hints, matching chips, figures, dates and tables, folding settings with a search. Rules in [docs/ui](ui/README.md).
- [x] Email: opening an email keeps the tab and filters; tick boxes with shift-select; Archive and Remind me later for one or many, with Undo; "Always ignore?" after Ignore, list in Settings › Email (migration 048).
- [x] Received email never adds anyone to Contacts. Add Contact on an email does, and brings the person's earlier emails and files with it; people already in Contacts show their initials beside the subject and in the email list.

## Owner requests from 22 December 2026

- [x] F-311–F-314, F-325–F-326. Floor guides, draggable labels, property tabs and books, mortgage deposit percentage.
- [x] F-315–F-316, F-329–F-331. Linked decisions, extracted lines, per-entity cash, unread inboxes and open feedback.
- [x] F-317–F-319, F-327–F-328, F-332. Mobile dialogs, Drive close, task visibility, mailbox settings and bottom navigation.
- [x] F-320–F-324. Shared finance periods, monthly and quarterly profit breakdowns, FreeAgent comparison and invoice source files.
- [x] F-321, F-325, F-345, F-349–F-351, F-357, F-358. Money: FreeAgent's own direction on each entry, a check table, occupancy, and statements from email or upload (migration 067).
- [x] F-334, F-340, F-344, F-348, F-352–F-356, F-359. Map, storage, one files box everywhere (upload, photo, Drive, link), one-shots list, names and sizes.
- [x] F-333, F-335–F-338, F-346. Projects and repairs: click a value to edit it, Undo, budget and review switches, one line per maintenance job.
- [x] F-339, F-341–F-343, F-347, F-360. Calendar under Inbox, Sent mail, every Today box folds, and records linked to the email they came from.
- [x] F-361, F-362. Settings › Appearance: colours, font, text size, menus and a moving background (`src/lib/appearance.js`).
- [x] Seven more background patterns in Settings › Appearance: Skyline, Blueprint, Aurora, Contours, Hexagons, Street map and Paper grain (`backgroundScenes.js`).
- [x] The daily call limit for each contact applies to automated recipes only.

- [x] F-363–F-376. An Action window for every waiting decision (`decisionForms.js`, migration 069), names in AI summaries become links, Work › Maintenance, one Projects & tasks page, folds and views remembered, and phone fixes for tasks, projects and the top bar.
- [x] F-377–F-388, F-391–F-393. Ask keeps one conversation on every page and loads older messages 20 at a time. Approved emails can be collected by n8n (`outbox.js`, migration 071, workflow in `connectors/hermes-workshop/n8n-email-send.json`) and one nobody collects is flagged. Bank lines are edited in place and saved in FreeAgent (`freeagentEdit.js`), with a date range; the ledger is read from the company's first accounting period. Today lists the last five recipe runs. Properties show tenancy status, home details, projects and service charges (migration 072). Page backgrounds in Settings › Appearance.
- [x] Recipe emails and their replies. Only the sender chosen in Settings › Email is offered an approved email, a recipe's account is matched by its name in Settings, and a reply to an email sent by n8n continues the recipe. The step says whether it waits for approval or for sending.
- [x] Send approved emails with a Gmail account already signed in to n8n (`connectors/hermes-workshop/n8n-gmail-send.json`), as well as SMTP.
- [x] Choose which email account sends: on a recipe's email step (`SendFrom.jsx`), in the approval window, and a default in Settings › Email.
- [ ] Try the n8n sending workflow and a FreeAgent bank line change with the real accounts.
- [x] Dark mode: Settings › Appearance, Light, Dark or Match device (`themeColours.js`), and a button beside Settings in the side menu.
- [x] New logo (a honeycomb building on plum) for the app, phone, browser tab and extension, and a Plum colour scheme in Settings › Appearance (`appearance.js`).
- [x] The logo's door, skylight and windows now spell n, O and S.
- [x] F-394–F-408. Today: hide, move and add reports (`todayCards.js`, `TodayGrid.jsx`; `OnToday.jsx` puts Show on Today on any report). An HTML signature for each email account (`emailSignature.js`). Dashboards back in the Finance menu. A saved floor plan opens to look at, with Edit. A contact's Activity shows five and links to History for that contact. Pages of Settings are in the side menu (`settingsMenu.js`), with Back.
- [x] F-410–F-435. Contact timeline of cards with replies threaded, hide, remove, view and add task (`contactTimeline.js`, migration 073). Calendar by day and week, and a Google calendar for each owner brought in by n8n (`googleCalendars.js`, `CalendarDays.jsx`). Borrowing and Insurance apart; letting agents grouped by agency (`agencies.js`). Urgent mail by domain. The last advanced search is kept on the record it opened (`lastSearch.js`). Recipes: duplicate for other records (`DuplicateRecipe.jsx`), a simpler safety check, Skip step on the step itself. Workflows opens n8n in a new tab. One gap between boxes on every page, checked by a test.
- [x] F-436–F-456. Today: figure boxes to add (`todayBoxes.js`), a pencil on every report for its own date range and owner (`reportFilters.js`), the version beside the greeting on phones. Calls: an Action menu, a one-off AI call (`AiCallModal.jsx`, also on emails), follow-ups under the transcript, tasks and events filled in from the call (`callDetails.js`). Recipes: a wait placed after a call no longer waits for a call that has already finished, Skip on every active step, and a call routine for all AI calls (`recipes/callRoutine.js`). Contacts: timeline filters, ten at a time. Email: follow-ups are addressed for you. Portfolio: your own columns, photos and a map (`PropertyMap.jsx`). Google Drive on iPhones and iPads uses NectarOS's own list (`drivePicker.js`).
- [ ] Try on real accounts: Google Drive on an iPhone, and the hang-up tool (`endCall`) on a live Vapi call.
- [ ] Import the Google calendar workflow with the real Google account and pick a calendar for each owner. Tried in n8n 1.123 with a stand-in for Google.
- [ ] Remove the n8n proxy on the server (`/api/hermes/n8n-proxy`), no longer used by the app.
- [ ] Import the n8n sending workflows again so HTML signatures are sent, and check one in a real inbox.
- [x] Outside agents (MCP) can read what needs attention and recipe logs, and a key's access can be changed.
- [x] An outside agent can add and change the kinds of record chosen for its key (`server/src/mcp/edit.js`, migration 070).
- [x] An outside agent can build recipes, saved off and with no messages in them, and skip waiting steps (`server/src/mcp/recipes.js`, migration 074).
- [x] An outside agent can see every recipe step and setting, build one shots, and with its own choice on the key put emails, texts, calls and waits for a reply in a recipe. Each message has an approval before it.
- [x] Second security check: every route tried as a person with one owner's records (`server/test/securityAccess.test.js`).
- [x] Security check of sign-in, approvals, files, webhooks and outgoing requests (`server/test/security.test.js`).

[Owner checks for F-311–F-393](DEC22-UAT.md)

### Audit of 22 December: 0.2.0

- [x] Missing changes recovered, and the version workflow no longer needs marketplace actions. The workflow has not yet run on GitHub.
- [x] Vapi: automations run whichever way a call arrives, the assistant's own words never set do-not-call, imports are batched, and Settings shows whether the webhook is being delivered. Still to do: a check with the live account.
- [x] One attention engine behind Today, the bell and the weekly review. Today makes one summary request.
- [x] Custom reports count FreeAgent lines once.
- [x] Five main places, orange as the key colour, settings folded.
- [x] Repairs followed from the agent's email to the paid invoice (`server/src/domain/maintenance.js`).
- [x] One set of headings, buttons and menus, with a [style guide](ui/STYLE-GUIDE.md) checked by a test.
- [x] The same for fields, tables, boxes, text sizes, icons and pop-ups; no browser pop-ups left.
- [x] Email: one row of buttons, with property, tags and status below (one short line with Edit on a phone). A whole conversation can be archived, with Undo.
- [x] Tasks page: load long lists in pages.
- [x] Side panels: open a record beside its list.

[Owner checks for this audit](AUDIT-UAT.md)

### Hands-off management (agreed 25 December)

New reports, themes and menus wait until the first two are done. Nothing is sent without the owner's approval.

- [x] Alerts to trust: one record counts for each certificate (`certificates.js`), a suggested property for costs with none (`UntiedLines.jsx`), outside agents see the books only, warnings for late backups and a stopped server (`serverWatch.js`, migration 079), and every test run on each pull request (`tests.yml`).
- [x] Recipes, first part: enrol many records at once (`recipes/enrol.js`), start when something happens, wait for a result (`recipes/results.js`), and steps that add tasks, change a detail, save files or add the record to another recipe (`recipes/recordSteps.js`). The lists are in `src/lib/recipeStarts.js`.
- [x] Protection against intruders: two-step sign-in (`twoStep.js`, migration 081), saved keys encrypted once `APP_SECRET` is set, no readable backup leaves the server, and Settings › Server says what is and isn't protected (`protection.js`).
- [ ] Recipes, second part: choose people by role, such as this property's tenant or your usual plumber, and attach documents to recipe emails.
- [ ] Three jobs followed from start to finish: a missing certificate, a remortgage and a new let.
- [ ] Standing rules the owner switches on one at a time, a weekly summary and one off switch.
- [x] Manager accounts: an owner switches on the areas a person can open in Settings › People and access. The server refuses the rest, and menus, search, Today and alerts leave it out (`areas.js`, `areaRules.js`, migration 090).
- [ ] Managers for chosen properties only, or able to look but not change.

### Route to v1 (from 27 December): no new features until then

- [x] Stage 1, small fixes: a skip link, dialogs that hold the keyboard, 24px targets, readable colours in both modes, one size of page title, one word for each thing, friendly pages for records that are gone, and custom reports with right totals and readable labels.
- [x] Stage 2, the owner's answers of 27 December: n8n and Agents are in Settings, what a page is for sits above its closed rows, and an email is urgent by what it says, with who sent it counting too (`weighSender()`, migration 092). Ask stays out of the phone's bottom bar.
- [x] Browser tests: `npm run test:e2e` opens every screen on a computer and a phone, light and dark, and fails on faults, sideways scrolling or barriers to use.
- [x] How the portfolio is doing (the owner's exception to the pause): Finance › Reports opens with one return, a verdict and four questions, with the accountant's reports under them (`performance.js`, `returns.js`, `PerformancePage.jsx`, migration 091). Month-end figures are kept from now on for the trend.
- [x] The same returns on Portfolio (columns, weakest first), Property › Money › Returns, and a row under a deal's answer (`dealReturns`), using the same sums.
- [x] The rest of the reports (decisions 191 to 194): one Finance page, one balance sheet, pressing the Cashflow, Balance sheet and equity charts, a property's returns against its deal, and custom reports made by finishing a sentence.
- [x] Every popup rebuilt on one layout (`FormModal.jsx`, decisions 200 and 201): only the boxes most people need, the rest in closed rows, what is still missing said beside Save, and the owner in the top bar (F-604). A task opens its project (F-597). `e2e/popups.e2e.js` checks them.
- [x] The whole app redesigned (from 27 December, the owner's go-ahead), stage 1: plain colours, ten menu items with Pinned, one page bar, a Menu button on the phone, and property and deal pages led by six figures (decisions 202 to 204, `RecordPage.jsx`, `pinned.js`).
- [ ] Redesign, next stages: one library of reports, one list for projects and one for contacts, one box to search, act and ask, settings in about six groups, then a check of every feature against the drawings.
- [ ] Next: one ranked list of what to do, and honest messages when something can't be reached.

### Joining things up (agreed 22 December)

One pull request each, in this order. Each one makes something the app already knows lead to an action.

- [x] Scans: photograph or upload a document, or let a certificate arrive by email. It is read, matched to a property and shown as an exact update to check (`server/src/domain/captures.js`, migration 057).
- [x] Rental rules for England: register deadlines and fees, rent increases, pet requests, tenant papers and possession dates, each linked to GOV.UK (`src/lib/rentalLaw.js`, migration 058). Wales, Scotland and Northern Ireland still to do.
- [x] Letting agent watchdog: short rent, fees, double charges, repairs over the limit, slow repairs, low rents and missing statements, with one drafted email for each agent (`server/src/domain/agentWatch.js`, migration 059).
- [x] Ask does the work: adds and edits records, budget lines, reports and recipes with Undo, drafts emails to check, and explains each recipe step by step. It has no way to send, call or text (`server/src/domain/assistant.js`, migration 060).
- [x] Files in Ask: add, paste or drop a file; it is read, answered from, and saved to the page, a named record or one just created. Certificates, policies and similar go through the Scans rules (`assistantFiles.js`, migration 061).
- [x] What to do with a property: keep, refinance, sell, raise the rent or move to a company. One answer from real costs in the books, the figures behind it, and what would change it. Property › What to do, Portfolio › What to do, and in Ask (`holding.js`, `advice.js`, migration 062).
- [x] Simpler menus: six tabs at most on any page, the rest as sections that open in place (`src/lib/pageSections.js`). Old links still work.
- [x] Lender pack with documents and a list of gaps: one owner at a time, found by fixed rules, downloaded as one zip (`lenderPack.js`, `lenderPdf.js`, `zip.js`, migration 063). A fixed rate that is ending leads to it. Nothing is sent.
- [x] Daily brief and phone alerts: up to five things first on Today, ranked by fixed rules, each with why and one button. “Not useful” ranks that kind lower; legal deadlines can only wait. The brief and anything urgent can go to your phone, switched on per device in Settings › Notifications (`brief.js`, `push.js`, `public/sw.js`, migration 064).
- [x] Photos and repair costs on viewings: a photo on each checklist item (camera on a phone, upload on a computer), a 1 to 3 size for anything that needs work, your own costs in Settings › Rules, then the estimated renovation cost and the max offer after it (`viewing.js`, `ViewingChecklist.jsx`, `ViewingCosts.jsx`).
- [x] Visits to empty properties: Today and the bell ask for a condition visit every two weeks while an owned property has no active tenancy. Record visits under Property › Tenancy (`attention.js`, migration 068).
- [x] Reply to the agent from a viewing: make an offer, decline, say you are thinking it over or ask to view again. Edit it yourself or have AI reword it, then approve and send (`agentReply.js`, `AgentReply.jsx`, `viewingReply.js`).
- [x] Answer incoming calls in the browser before they go to Vapi: every open browser rings, with Record, notes and missed calls kept in Calls (`incomingCalls.js`, `IncomingCalls.jsx`, migration 089). Not yet tried with a real Telnyx number.

- [x] Recipes easy to manage: a run says where it is, what went wrong and how to fix it, in plain words (`runWords.js`, `RecipeRunPage.jsx`). Lists of runs filter by Needs you, Went wrong, Still going and Finished. "Dry run" is now Test it.
- [x] WhatsApp logging and reply approvals: verified webhook intake (n8n or Meta Cloud API), UK/E.164 phone matching to contacts and properties, dedicated Inbox › WhatsApp screen and Contact card, and approval-gated outbound replies via n8n or Meta Cloud API (`whatsapp.js`, `WhatsappPage.jsx`, migration 097).
- [x] Shell polish, record steppers, quick notes and list migrations: collapsible desktop sidebar (`[`) and `Toggle sidebar` in `⌘K`, Prev/Next record stepper (`Alt+ArrowUp`/`Alt+ArrowDown`, `recordSequence.js`) and collapsible `Details` rail (`]`) on `RecordPage`, inline `QuickNoteBar` across Contact, Company, Property, Project and Deal pages, `RecordSummary` extended to `project` and `entity`, and `Tables`, `Statements`, `Transactions`, `Loans`, `Invoices` and `Recipe runs` migrated to `ListFrame` + `ListBar` + `ListTable`.
- [x] The Chrome extension signs in with an authenticator code, and works on your own domain behind Cloudflare Access (`extension/settings.js`).
- [x] A simpler logo, a shaded building with a door on black, for the app, phone, browser tab, loading outline and extension.
- [x] Rent ledger and reconciliation: monthly expected rent from tenancies (including pro-rata start/end), reconciled against agent statements, bank payouts and direct rent lines, with short-paid/missing-payout/deduction flags, manual waive/notes, and approval-gated arrears chasing (`rentLedger.js`, `RentLedgerPanel.jsx`, migration 098).
- [x] Live mortgage amortisation and UK HPI valuation tracking: shared repayment/interest-only schedule and ERC break-even engine, non-breaking estimated amortised balances in `netWorth`, free HM Land Registry UK HPI caching with offline fallback and Estimate badges, Loan schedule modal, and Property UK HPI card (`amortisation.js`, `hpi.js`, `LoanScheduleModal.jsx`, `HpiValuationCard.jsx`, migration 099).
- [x] Built-in e-signature signing links and revocable broker/JV pack links: zero external services, SHA-256 hashed opaque tokens, optional salted passcode protection, typed/drawn signature capture with `pdf-lib` Audit Certificate PDF attached to the owning record, approval-gated invite emails, and single-entity share links (`signing.js`, `shareLinks.js`, `PublicSignPage.jsx`, `PublicSharePage.jsx`, `SigningPanel.jsx`, `ShareLinksPanel.jsx`, migration 100).
- [x] Grid polish, inline details editing and bulk action bar: frozen first column, drag-to-resize and reorderable columns, keyboard navigation (`j`/`k`/arrows/`Enter`/`Space`/`c`/`f`), bottom quick-add rows, floating `BulkBar` across Contacts, Portfolio and Deals, `InlineCell` on Deals, and `InlineRow` inside `RecordPage` Details rails (`src/lib/gridKeys.js`, `BulkBar.jsx`, `ListTable.jsx`, `RecordPage.jsx`).
- [x] Saved views, operator filter builder and Group by: server-synced `saved_views` across Contacts, Properties, Deals and Tasks (migration 101, `savedViews.js`), `All`/`Any` operator rules with removable chips (`filterEngine.js`, `FilterBuilder.jsx`), and `Group by` dropdown in `ListBar.jsx` (browser-only fallback preserved for Deals).
- [x] Strategy planner, full screen and on a computer only: cash, money added and what you own become a plan of what to buy, where and when, four routes compared, a roadmap you can drag, every house editable, areas you can add or change, a grid of the best kind of house, homes and live deals ranked, scenarios saved to your account, and Ask (`planner.js`, `strategyPlan.js`, `src/os/strategy/`, `strategy.js`, migration 102, decision 219). Not yet tried with a real AI.
- [x] One row along the top, a page for each Finance report with its own filters, and a filter on every report on a dashboard (`FinanceReports.jsx`, `ReportFilter.jsx`, decision 220).
- [x] Invoice generator: invoices from an owner or a person, each with its own numbers and details, an editor beside a live preview, a stored PDF, email with it attached, and FreeAgent on or off for each sender (`salesInvoices.js`, `invoicePdf.js`, `InvoicePage.jsx`, migration 104, decisions 233 to 237). Not yet tried with a live FreeAgent account.
- [x] Capital gains on a home you used to live in: add the dates under Property › Value and the gain splits into exempt and taxable, for each owner, in Sell or hold, the company check and the strategy planner too (`capitalGains.js`, migration 113, decision 247).
- [x] Message approval: one Ask me first switch for every way of sending, checked at the moment a message leaves, WhatsApp sent straight from its page, and a quiet override on one recipe or one-shot (`sendGate.js`, `SendingSettings.jsx`, `SendOverride.jsx`, migration 110, decision 246). Recipes have no WhatsApp step yet; its switch is ready.
- [x] [Maestro Talk](MAESTRO-VOICE.md) shows the saved voice in the dark popup, prepares the next sentence during playback and answers common counts from the saved briefing.

### Public release simplification

- Settings keeps searchable child routes and redirects. Administrators have 12 entry points. Personal settings remain available to members.
- Automations groups scheduled actions, reusable recipes, one-time runs, agents, Marketplace and data tools. Scheduled delivery, approval checks and recipe execution retain their existing permissions.
- Keep saved Today and Finance views until their custom reports and offline accounting workflows have equivalents. Preserve routes for previously saved links.
- Maestro refreshes facts on every scheduled check. An unchanged same-day brief from the same configured agent and model can reuse its last successful synthesis. Manual refresh still requests a new response when AI is enabled.
