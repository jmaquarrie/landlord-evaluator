# Architecture

```
Browser (React PWA, src/)  ──HTTP JSON──▶  API server (Fastify, server/src)  ──SQL──▶  Postgres 16
   │ localStorage cache                         │ audit_log on every write
   │ works offline / without a server           │ attachments on disk (ATTACHMENTS_DIR)
                                                ▲
              n8n workflows, Hermes agent ──────┘  (same API, X-Actor header, approval queue in Phase 4)
              FreeAgent, EPC, Companies House, Land Registry (integrations, Phase 1–3)
```

## Folders

| Path | What |
| --- | --- |
| `src/` | The browser app (BRR Deal Finder today). `src/lib/finance` is the pure BRR/tax engine |
| `src/state/store.jsx` | App state; saves to localStorage and, if a server is set, syncs to `/api/state` |
| `src/state/sync.js` | Server address and session token (Settings > Server, or `VITE_API_URL`) and the Deal Finder sync helper |
| `src/App.jsx` | Shell: dark sidebar, routes (`#/`, `#/deals`, `#/tasks`, `#/maintenance`, `#/portfolio`, `#/property/:id/:tab`, `#/entity/:id`, `#/contacts`, `#/contact/:id`, `#/finance/:tab`, `#/statement/:id`, `#/settings/:section`) |
| `src/os/` | NectarOS screens that talk to the server: `api.js` (fetch + `useLoad`), `session.jsx` (sign-in, entities, entity switcher state), `components.jsx` (page header, switcher, tables, custom-field inputs, attachments, connect/sign-in panel), `records.jsx` (generic list + form for any record type), `fields.js` (form field lists), `format.js`, `pages/*` |
| `scripts/` | `backup.sh`, `restore.sh` (see docs/OPERATIONS.md) |
| `server/migrations/` | SQL migrations, applied in order once each (`schema_migrations` table) |
| `server/src/db.js` | Postgres (`pg`) and PGlite adapters with the same `query`/`exec` interface; `migrate()` |
| `server/src/app.js` | `buildApp({ db, attachmentsDir, apiToken, staticDir })`: plugins, auth, errors, routes |
| `server/src/index.js` | Starts the server from env vars |
| `server/src/domain/` | Logic with no HTTP: `records.js` (CRUD + ownership + access + audit), `resources.js` (registry), `access.js` (who sees what), `auth.js` (passwords, sessions), `ownership.js`, `customFields.js`, `projects.js`, `settings.js`, `state.js`, `audit.js`, `statementParser.js` + `statements.js` (agent statements), `tenancies.js` (rent maths and checks), `companiesHouse.js`, `budgets.js`, `freeagent.js` (OAuth, import, matching), `secrets.js`, `reports.js` (P&L, MTD), `cashflow.js`, `networth.js`, `lending.js` (lender pack, capital planner), `listings.js` (alert email reader, intake, rent comps), `prospecting.js` (digest score, follow-ups, which entity buys), `approvals.js`, `ai.js` (AI calls, token log, cap), `documents.js` (text extraction, search, ask), `chasers.js`, `scorecard.js` |
| `server/src/routes/` | HTTP routes: `auth.js`, `records.js`, `config.js`, `attachments.js`, `state.js`, `statements.js`, `freeagent.js` |
| `server/test/` | vitest: `ownership.test.js` (pure), `api.test.js`, `auth.test.js`, `statements.test.js`, `tenancies.test.js`, `budgets.test.js`, `freeagent.test.js` (fake FreeAgent) `reports.test.js`, `cashflow.test.js`, `networth.test.js`, `lending.test.js`, `prospecting.test.js` and `agent.test.js` (end to end on PGlite; statements use a PDF made with pdf-lib) |
| `docs/` | Design, roadmap, decisions, this file, UI design (`docs/ui/`) |

## Data model (Phase 0)

All ids are text (UUIDs, or ids carried over from the browser). Most tables have `created_at`,
`updated_at` and `custom jsonb` for user-defined fields.

| Table | Purpose | Key columns |
| --- | --- | --- |
| `people` | Owners and shareholders | name |
| `entities` | Owning entities | kind (`sole`, `joint`, `ltd_company`, `llp`, `partnership`, `trust`, `other`), married_couple, company_number, freeagent_account, color |
| `entity_shares` | Dated shares | entity_id, person_id, share (0–1), kind (`beneficial`/`shareholding`), effective_from/to, form17_signed_on |
| `properties` | Owned properties | entity_id (current owner), nation, acquired_on, letting_agent_id |
| `property_ownership` | Ownership history | property_id, entity_id, owned_from, owned_to |
| `deals` | Pipeline deals | stage, data (browser deal object), entity_id, property_id |
| `contacts` | CRM | kind, trades[], tags[], core_team |
| `record_links` | A contact's role on any record | contact_id, record_type, record_id, role |
| `projects`, `tasks` | Purchase-to-let projects | template_id (a specific version), depends_on[], due_on, done_at |
| `loans` | Mortgages and bridging | balance, rate, fixed_until, erc, personal_guarantee_by[] |
| `insurance_policies` | Policies | renews_on, sum_insured, rebuild_cost |
| `compliance_items` | Certificates and checks | rule_key, last_done, next_due, status |
| `ledger_lines` | Money in and out | entity_id (required), property_id, date, amount, category, capital_or_revenue, source, external_ref |
| `statements`, `statement_lines` | Letting agent statements and the lines read from them (migration 004) | status draft/posted/rejected, stated_payout, raw_text, problems; lines: property_id, amount, category, skip, ledger_line_id |
| `tenancies` | Tenancy summary per property (migration 005) | tenants[], status, start_on, fixed_term_end, rent, rent_frequency, deposit, deposit_scheme, deposit_protected_on, prescribed_info_on, how_to_rent_on, agent_contact_id |
| `project_budget_lines` | Planned spend per category for a project (migration 006); `ledger_lines.project_id` and `statement_lines.project_id` tag actual spend | project_id, category, description, amount, capital_or_revenue |
| `valuations` | Value over time per property (migration 010); properties also carry `purchase_price`, `purchase_costs` | property_id, valued_on, amount, source |
| `lived_in_periods` | When an owner lived in a property, for the part of the gain that is exempt (migration 113, `src/lib/finance/capitalGains.js`) | property_id, person_id (empty: every owner), moved_in, moved_out |
| `freeagent_connections`, `freeagent_oauth_states` | One FreeAgent connection per entity (migration 007); tokens sealed with `APP_SECRET` (`domain/secrets.js`) | entity_id, environment, access_token, refresh_token, expires_at, company_name, last_sync_at, last_error |
| `bank_accounts`, `bank_transactions` | Imported from FreeAgent; transactions matched to statements | external_url (unique), dated_on, amount, statement_id, match_status unmatched/matched/ignored |
| `attachments` | Files on any record | record_type, record_id, storage, storage_key, tags[] |
| `field_definitions` | Custom fields | record_type, key, type, options, required |
| `pipelines` | Stage lists | record_type, stages |
| `templates` | Versioned templates | kind, name, version, body |
| `lists` | Editable lists | key, items (trades, contact kinds, cost categories...) |
| `settings` | Settings and rate tables | key, effective_from, value |
| `outreach_campaigns`, `outreach_targets` | Vendor letters (owner only) | name, letter; address, postcode, owner_name, status, sends, follow_up_on, deal_id, contact_id |
| `learned_wording` | Statement wording learned from corrections | kind (category/property), phrase, category, property_id, times, status |
| `app_secrets` | Keys typed into Settings (Hermes keys, Google refresh token), sealed with APP_SECRET | name, value |
| `chat_conversations`, `chat_messages` | Hermes chats | agent (`connection::model`); role, content, context, tokens |
| `freeagent_categories` | Each entity's FreeAgent chart of accounts | entity_id, url, nominal_code, description, kind |
| `area_lookups`, `area_rents` | Cached EPC/planning/postcode lookups; ONS rents | key, source, data; area, month, bedrooms, rent |
| `sign_in_links` | One-time sign-in links (hash only) | token_hash, user_id, expires_at, used_at |
| `feedback` | Owner's notes per screen (owner only, migration 025): `F-<number>`, page (route with `:id`), page_title, route, context, body, status open/done/dropped | page, body, status |
| `goals` | Goals and pace (owner only) | label, metric, target, start_value, start_on, target_on, entity_id |
| `automation_rules` | Automations | trigger, conditions, action, needs_approval, enabled |
| `app_state` | Browser app non-deal state | key (`assumptions`, `buyBox`, `settings`, `areaRents`) |
| `audit_log` | Every change | actor, action, record_type, record_id, before, after |
| `users` | People who sign in | email, name, role (`owner`/`manager`/`member`), areas (what a manager may open, `src/lib/areas.js`), password_hash (scrypt), disabled |
| `user_entity_access` | What a member sees | user_id, entity_id, level (`read`/`write`) |
| `sessions` | Sign-in sessions (30 days) | token_hash (sha256), user_id, expires_at |

## API

All under `/api`. JSON in and out. Errors: `{ error, details? }` with 400/401/403/404/409/429.

### Who is calling

Every request carries `Authorization: Bearer <token>`, where the token is either:
- a **session token** from `POST /api/auth/login` (people). The audit actor is their email.
- the **automation token** `API_TOKEN` (n8n, Hermes): owner rights; the actor is the `X-Actor`
  header (default `automation`).

With no users and no `API_TOKEN`, the server is open and acts as the owner (first run, tests).

Access (`server/src/domain/access.js`): owners see everything. Members see only entities in
`user_entity_access`; each resource declares a `scope` in `resources.js` that maps its rows to an
entity (directly, itself, or via a parent such as tasks → projects, compliance → properties).
Contacts and record links are shared (members with any write access can edit them). People,
configuration and templates are readable by all and writable by owners. The Deal Finder state,
audit log, users, config export/import and property transfers are owner-only. Attachments follow
their record.

| Method | Path | What |
| --- | --- | --- |
| GET | `/api/auth/status` | `{ usersExist, signedIn }` (no auth) |
| POST | `/api/auth/setup` | `{ name, email, password }`: first owner, only while no users exist |
| POST | `/api/auth/login` | `{ email, password, code? }` → `{ token, user }` (10 failures per 15 min per email). 401 with `details.twoStep` means a code is needed |
| GET, POST | `/api/auth/two-step`, `/begin`, `/confirm`, `/off` | Two-step sign-in for your own account. `/begin` and `/off` need the password |
| DELETE | `/api/users/:id/two-step` | Turn it off for someone who lost their phone (owner, in person, not yourself) |
| GET | `/api/protection` | What is and isn't protected (owner, in person) |
| POST | `/api/auth/logout` | Ends this session |
| GET | `/api/auth/me` | `{ user, actor, isOwner, read[], write[] }` |
| POST | `/api/auth/password` | `{ current, next }` |
| GET/POST | `/api/users` | Owners: list, or create `{ email, name, password, role, access: [{ entity_id, level }] }` |
| GET/PATCH/DELETE | `/api/users/:id` | Owners: `access` replaces the list; disabling or a new password ends their sessions |

### Generic records

Types (`<type>`): `people`, `entities`, `entity-shares`, `properties`, `property-ownership`,
`deals`, `contacts`, `record-links`, `projects`, `tasks`, `loans`, `insurance`, `compliance`,
`ledger`, `tenancies`, `project-budget`, `valuations`, `lived-in-periods`, `field-definitions`, `pipelines`, `automation-rules`. Entities also carry `accounts_due`, `confirmation_due`, `company_status` (migration 005) and `cash_balance`, `cash_balance_on`; loans `repayment_type`, `monthly_payment`, `revert_rate` (migration 009).

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/<type>` | Filters: any column `?col=value` (array columns match if they contain the value; `true`/`false`/`null` understood), `?custom.<key>=value`, `?q=` text search, `?sort=col` or `?sort=custom.<key>`, `?dir=desc`, `?limit=` (max 5000), `?offset=` |
| GET | `/api/<type>/:id` | |
| POST | `/api/<type>` | Unknown fields rejected; required fields checked; `custom` validated against field definitions; entity filled in or checked from property ownership |
| PATCH | `/api/<type>/:id` | Partial; `custom` is merged with the stored values |
| DELETE | `/api/<type>/:id` | |

### Special routes

| Method | Path | What |
| --- | --- | --- |
| GET | `/api/health` | No auth |
| GET | `/api/connections?check=1` | Owner. Every outside service with `state` (working, ready, problem, off) and `detail`; `check` asks Hermes, n8n, Vapi and Companies House |
| GET | `/api/pages-in-use` | Which pages that start empty have ever held anything |
| GET, POST | `/api/properties/:id/log` | Owner. What happened at a property; POST `{ text }` adds a note |
| GET | `/api/entities/:id/ownership?at=YYYY-MM-DD` | Shares in force, problems (not 100%), look-through and income tax split |
| POST | `/api/properties/:id/transfer` | `{ entity_id, date }`: move a property to another entity from a date, keeping history |
| POST | `/api/projects/from-template` | `{ template_id, name, start_on, entity_id?, property_id?, deal_id? }`: creates the project and dated tasks |
| GET | `/api/audit?record_type=&record_id=&limit=` | Newest first |
| GET | `/api/reports/pnl?tax_year=2026` or `?from=&to=` `&entity_id=` | Per entity and property: income, expenses, financeCosts, profitBeforeFinance, profit, capital, byCategory; persons (owner only) |
| GET | `/api/reports/pnl.csv?...` | One row per property plus entity totals |
| GET | `/api/reports/cashflow?entity_id=&months=12&rateRisePoints=&voidMonthsPerProperty=&rentDropPercent=&bigRepairGbp=&stressFixed=` | Per entity: base and stressed monthly rows, totals, lowest cash, first month below reserve / negative, missing inputs |
| GET | `/api/reports/project-costs?entity_id=` | Open projects: estimate (buying, works, holding), spent, still needed. Without Work access, totals only |
| GET | `/api/reports/net-worth?at=&entity_id=` | Per property value (latest valuation or purchase price), debt, equity, LTV, base cost, gain; per entity incl. cash; per person look-through (owner only) |
| GET | `/api/reports/lender-pack?at=&entity_id=` | Portfolio schedule per entity: property, purchase, value and source, loans, rent, payment, rental cover; assets and liabilities; personal guarantees. Printable page `#/lender-pack?entity=` |
| GET | `/api/lender-pack?entity_id=&property_id=&at=` | Owner only. Lender pack checklist for one owner: figures, documents asked for (setting `lender_pack`) with the files found, and gaps (`lenderPack.js`) |
| POST | `/api/lender-pack/files` | Owner only. Use a saved file for a document on the list, or stop using it (`remove`). Stored as a tag, audited |
| POST | `/api/lender-pack/download` | Owner only. One zip: schedule as PDF and CSV, ticked documents, gap list. Audited |
| GET | `/api/reports/capital-plan?at=&entity_id=&targetLtvPercent=&stressRatePercent=&refinanceCostGbp=&dealCashNeededGbp=…` | Owner only. Cash above reserve + equity release per property (target LTV, capped by rental cover at the stress rate), what-if overrides of setting `capital_planner` |
| GET | `/api/reports/mtd?tax_year=2026` | Owner. Cumulative quarters per person and qualifying-income check |
| GET | `/api/freeagent/status` | Owner. `{ configured, environment, connections }` |
| POST | `/api/freeagent/connect` | `{ entity_id }` -> `{ url }` (FreeAgent approval page) |
| GET | `/api/freeagent/callback` | Public; FreeAgent returns here; checked by one-time `state`; redirects to `#/settings/freeagent` |
| POST | `/api/freeagent/:entityId/sync` | `{ from_date? }`: import bank accounts and transactions, then auto-match |
| POST | `/api/freeagent/sync-all` | For a daily n8n job |
| DELETE | `/api/freeagent/:entityId` | Forget tokens |
| GET | `/api/freeagent/transactions?entity_id=&status=&direction=in` | Imported transactions |
| PATCH | `/api/freeagent/transactions/:id` | `{ statement_id }` to match, or `{ match_status: ignored\|unmatched }` |
| GET | `/api/freeagent/reconciliation?entity_id=` | Each posted statement's share per entity, with its bank line and status paid/waiting/missing |
| GET | `/api/projects/:id/budget` | `{ budget, ledger, rows: [{ category, budget, actual, remaining, over, unbudgeted, usedPercent }], totals }` |
| POST | `/api/entities/:id/companies-house` | Fill `accounts_due`, `confirmation_due`, `company_status` from Companies House, with the key from Settings › Connections or `COMPANIES_HOUSE_API_KEY` |
| POST | `/api/companies-house/refresh` | Owner: refresh every company, for a weekly n8n schedule |
| GET | `/api/companies-house/config` | `{ available }` |
| GET, PUT | `/api/companies-house/key` | Owner. `{ configured, source }`, never the key. PUT `{ key }` saves it sealed in `app_secrets`, and an empty one removes it (signed in only). `POST …/key/check` tries it |
| GET, PATCH | `/api/rent-ledger`, `/api/rent-ledger/:id` | Rent expected and received for each month. PATCH takes `received_amount`, `ledger_line_id` (money in the books, which gives the amount), `status` or `notes`. `GET …/:id/lines` lists the transactions it could be |
| GET/PUT | `/api/state` | Browser app state; GET includes `serverTime`. PUT replaces (deals missing from the body are deleted), except deals created on the server after `?pulledAt=` (the browser's last read): those are kept and returned in `newDeals`, and the browser adds them |
| POST | `/api/import` | Browser backup file. Adds and updates; never deletes |
| GET | `/api/config/templates?kind=&all=true` | Latest version of each (or all versions) |
| GET | `/api/config/templates/:id` | |
| POST | `/api/config/templates` | `{ kind, name, body }`: saves a new version |
| GET | `/api/config/lists` | `{ key: items }` |
| PUT | `/api/config/lists/:key` | `{ items: [...] }` |
| GET | `/api/config/settings?at=` or `?history=true` | Values in force on a date |
| PUT | `/api/config/settings/:key` | `{ value, effective_from? }` |
| GET | `/api/config/export` | Whole configuration as one JSON file |
| POST | `/api/config/import` | Upserts a config export; deletes nothing |
| GET | `/api/attachments/:recordType/:recordId` | List files on a record |
| POST | `/api/attachments/:recordType/:recordId?tags=a,b` | Multipart upload, one or more files |
| GET | `/api/attachments/file/:id` | Download |
| DELETE | `/api/attachments/file/:id` | |

### Letting agent statements (owner only)

A statement is read into lines (`statement_lines`), checked, reviewed, then posted to `ledger_lines`
in the entity that owned each property on the line's date. Code: `server/src/domain/statementParser.js`
(PDF text, built-in and AI readers), `server/src/domain/statements.js` (checks, split, posting),
`server/src/routes/statements.js`. Wording rules: setting `statement_rules`.

| Method | Path | What |
| --- | --- | --- |
| GET | `/api/statements/config` | `{ aiAvailable, aiModel }` |
| GET | `/api/statements?status=` | List with line count, net total and checks |
| POST | `/api/statements?agent_contact_id=&parser=rules\|ai` | Multipart PDF(s) in field `file`, or JSON `{ text, filename?, agent_contact_id?, parser? }`. Returns the detail (an array for several PDFs) |
| GET | `/api/statements/:id` | `{ statement, lines, total, split }`. `statement.problems`: `[{ level: error\|warning\|info, code, message, line_id? }]`; codes `total_mismatch`, `no_payout`, `no_property`, `over_limit`, `duplicate`, `no_lines`, `rent_short`, `rent_missing` (vs tenancies), `reader_note` |
| GET | `/api/statements/:id/file` | The original PDF |
| PATCH | `/api/statements/:id` | `period_start`, `period_end`, `received_on`, `stated_payout`, `agent_contact_id`, `status` (`draft`/`rejected`) |
| POST | `/api/statements/:id/lines` | Add a line |
| PATCH/DELETE | `/api/statements/:id/lines/:lineId` | `property_id`, `date`, `description`, `category`, `amount`, `capital_or_revenue`, `skip` |
| POST | `/api/statements/:id/reparse` | `{ parser }`: read the stored text again (line edits are lost) |
| POST | `/api/statements/:id/post` | `{ force? }`: errors block posting; `force` overrides only `total_mismatch`. Idempotent per line (`external_ref = statement:<id>:<line>`); a posted statement is locked |
| DELETE | `/api/statements/:id` | Drafts and rejected only; removes the stored PDF |

### Prospecting and CRM (`domain/listings.js`, `domain/prospecting.js`; owner only unless noted)

| Method | Path | What it does |
|---|---|---|
| POST | `/api/intake/listings` | `{ email: { subject, text, html } }` (built-in reader finds Rightmove, Zoopla and OnTheMarket links and the price, beds, type, address and signals near each) or `{ listings: [{ portal, listingId, url, address, postcode, price, beds, propertyType, signals, description, listedOn, reduced }] }`. New listing = Lead deal (`deals.listing_key = portal:id`); seen again with a new price = `priceHistory` entry and `price-cut` signal. Optional `via: 'extension'` (browser extension) and per listing `tenure`, `leaseYears`, `floorArea`, `epc`, `nation`, `agent`, `notes` (replaces the default note). `deals[]` lists every listing, including `change: 'unchanged'` |
| GET | `/api/intake/listings/match?portal=&listingId=&url=&address=&postcode=` | `{ deal: { id, stage, address, askingPrice } \| null }`: the deal a listing already became (owner or automation token). Used by the Chrome extension (`extension/`) |
| POST | `/api/intake/rents` | Same shapes (`rents: [{ …, rentMonthly }]`); pcm and pw read; upserts `rent_comparables` by listing |
| GET | `/api/rent-estimate?postcode=&beds=` | Median asking rent in the postcode sector over `listing_intake.rentCompMonths`; null under `minRentComps` |
| GET | `/api/digest?since=&all=true` / `/api/digest.txt?base=` | New and reduced listings since `since` (default the last `digest.hours`), scored 0-100 against the buy box with reasons; text version for n8n to email |
| GET | `/api/follow-ups?within=7` | Any signed-in user. Contacts due: `next_follow_up_on`, else last timeline entry + `follow_up_days`, else the cadence for the contact type (setting `follow_up_cadences`) |
| GET | `/api/deals/:id/which-entity`, POST `/api/which-entity { deal }` | The deal run through each owning entity: company vs personal tax with each owner's share and `people.other_income`, stamp duty, money left in, cash after tax, free cash (capital planner) |
| CRUD | `/api/rent-comparables`, `/api/contact-activities` | Generic resources (rent comps owner only; timeline shared like contacts) |

### Agent operations (`routes/agent.js`, `domain/approvals.js`, `domain/ai.js`, `domain/documents.js`; owner only unless noted)

| Method | Path | What it does |
|---|---|---|
| POST | `/api/approvals` | Propose `{ kind: email\|message\|ledger\|freeagent\|task\|payment\|other, title, summary, payload, record_type, record_id, entity_id, executor, expiresInDays }`; notifies Home Assistant when set up |
| GET | `/api/approvals?status=&executor=` | List (expired items are marked on read) |
| POST | `/api/approvals/:id/decide` | `{ decision: approve\|reject, note, payload? }`. Not with the automation token alone; HA adds `X-Approval-Token` |
| POST | `/api/approvals/:id/complete` | Executor reports `{ ok, result }` → done/failed |
| POST | `/api/chasers/run` | `{ dryRun? }` draft certificate and over-limit repair emails to letting agents into the queue (`domain/chasers.js`, settings `chasers`, `chaser_templates`); deduped by `approvals.dedupe_key` |
| GET | `/api/reports/agent-scorecard?months=12` | Per letting agent: rent collected vs expected, fees, repairs, certificates, statement timing, score with reasons (`domain/scorecard.js`) |
| GET | `/api/ai/budget`, `/api/ai/allowance?estimateGbp=` | Month's spend by job and model vs cap; may a paid job run |
| POST | `/api/ai/usage` | Log a call `{ job, model, promptTokens, completionTokens, costGbp? }` |
| GET | `/api/documents/search?q=` | Any user; members only see files on records they can read |
| POST | `/api/documents/ask` | `{ question, useAi? }` → `{ answer, mode: ai\|search, sources[{ filename, record_type, record_id, passages, used }] }` |
| POST | `/api/documents/reindex` | `{ all? }` read text from attachments not yet read |
| GET | `/api/agent/config`, `/api/documents/config` | What is set up (no secrets) |

`domain/ai.js` `chatJson()` is the one way the server calls an AI model: it checks the cap and logs
tokens. Use it for any new AI feature.

### Planning (`routes/planning.js`, `domain/planning.js`, `domain/calendar.js`)

| Method | Path | What it does |
|---|---|---|
| GET | `/api/feedback/export?format=md\|json&status=` | Owner. All feedback for an AI agent: Markdown grouped by page (Settings > Enhancements). CRUD is the generic `/api/feedback` |
| GET | `/api/goals/progress` | Owner. Each goal with current, expected (straight line), progress %, onPace, projected date. Goals are a generic resource (`/api/goals`) |
| GET | `/api/metrics?entity_id=` | Owner. Properties, equity, portfolio value, rent, cashflow, debt, LTV, cash |
| GET | `/api/properties/:id/sell-vs-hold?years=` | Owner. Sell now (costs, ERC, CGT per owner by share and other income, or corporation tax) vs hold N years then sell |
| GET | `/api/reports/performance?entity_id=` | Finance area. The whole portfolio for the next 12 months: totals, verdict, checks, each property's returns, what would help most, what is missing and the monthly trend |
| GET | `/api/properties/:id/advice?years=&newRate=` | Owner. One recommendation (keep, rent, refinance, sell, company), each option's gain after tax, what would change it, and what to check (`advice.js`, settings `property_advice`) |
| GET | `/api/advice?entity_id=` | Owner. The same in a line for each property, most to gain first |
| GET | `/api/area-flags?postcode=` | Any user. Licensing and Article 4 rules matching a postcode and its ward, `unsure` when the ward isn't known (`src/lib/areaRules.js`, setting `area_rules`). Licence checks are added by `server/src/domain/licences.js` |
| GET | `/api/calendar/link`, POST `/api/calendar/rotate` | Owner. The secret feed address (token in `app_state.calendar_token`); rotate replaces it |
| GET | `/api/calendar/feed/:token.ics` | Public; the token is the secret. All-day events: certificates, fixed rates ending, insurance renewals, company filings, fixed terms ending, open tasks, follow-ups |

### Review and outreach (`routes/review.js`, `domain/review.js`, `domain/incorporation.js`, `domain/outreach.js`)

| Method | Path | What it does |
|---|---|---|
| GET | `/api/review/record-summary?type=&id=` | Owner, not managers. A property, deal, contact or company in a few sentences by AI (`recordSummary.js`, table `record_summaries`, setting `record_summary`). `writing: true` means ask again shortly. POST `/again` forgets them all, after the prompt changed |
| GET | `/api/refurb/history` | Owner. Per project refurb spend (setting `refurb_history` leaves out categories), £/m², overrun vs plan, median price per line item (`src/lib/refurb.js`) |
| GET | `/api/projects/:id/review` | Planned (linked deal) vs actual: purchase, refurb, value, rent, months to refinance (`projects.data.review`), money left in, budget overruns |
| GET | `/api/reports/incorporation` | Owner. Personal (Section 24) vs company per personally held property, one-off moving costs, payback (setting `incorporation`) |
| GET | `/api/outreach/summary` | Owner. Campaigns with counts, letters due, reply rate |
| POST | `/api/outreach/:id/targets` | `{ text }` one address per line (`; owner`), or `{ dealIds }`; skips duplicates and do-not-contact |
| GET | `/api/outreach/:id/letters` | Letters due, filled in (setting `outreach` for sender and follow-up days) |
| POST | `/api/outreach/:id/sent` | `{ targetIds }` marks posted, sets next letter date, logs on linked contacts |
| POST | `/api/outreach/targets/:id/deal` | Makes a Lead deal and a Vendor contact, linked |

Generic resources `outreach-campaigns` and `outreach-targets` (owner only).

### Imports, learning, email (`routes/imports.js`, `domain/imports.js`, `domain/learning.js`, `domain/emails.js`, `domain/ocr.js`; owner only)

| Method | Path | What it does |
|---|---|---|
| GET/PATCH | `/api/statements/learned[/:id]` | Wording learned from statement corrections (`learned_wording`); `{ status: accepted\|rejected }` |
| POST | `/api/intake/email` | `{ messageId, from, to, cc, subject, text, date }` logged on matching contacts (`contact_activities.external_ref` dedupes) |
| POST | `/api/import/:kind` | `ledger`, `compliance`, `tenancies`: `{ csv, mapping?, entity_id?, property_id?, source?, dryRun (default true) }` |
| GET | `/api/ledger/to-classify` | Money out with no capital/revenue choice, each with a suggestion (`src/lib/capitalRevenue.js`) |
| POST | `/api/ledger/classify` | `{ items: [{ id, value }] }` |

Intake of alert emails falls back to `parseAlertWithAi` (`domain/listings.js`) when the built-in reader finds nothing.
OCR: `indexAttachment` reads images and text-less PDFs with Tesseract (`ocr_pending` then `ocr`).
`properties.strategy` (single_let, hmo, sa, commercial, other) with `compliance_rules[].strategies`.
MCP server for assistants: `connectors/hermes-mcp/`.

### Hermes chat (`routes/hermes.js`, `domain/hermes.js`; owner only)

| Method | Path | What it does |
|---|---|---|
| GET | `/api/hermes/config` | Connections (from setting `hermes_chat` plus `HERMES_URL`), chosen agent; never keys |
| PUT | `/api/hermes/connections/:id/key` | `{ key }` stored in `app_secrets` (sealed with APP_SECRET); empty clears |
| POST | `/api/hermes/connections/:id/test` | GET `/health` on that Hermes |
| GET | `/api/hermes/agents` | Each connection's `/v1/models`; agent id is `connection::model` |
| GET | `/api/hermes/setup` | `.env` and `config.yaml` lines for Hermes |
| GET/PATCH/DELETE | `/api/hermes/conversations[/:id]` | Saved chats (`chat_conversations`, `chat_messages`) |
| POST | `/api/hermes/chat` | `{ conversationId?, message, context?, agent? }`, answers as Server-Sent Events: `start`, `delta`, `step`, `card`, `done`, `error`. A signed-in owner's message can change records over several rounds (`domain/assistant.js`) |
| POST | `/api/attachments/chat/pending` | Upload files for the next message, then send their IDs as `files` in `/api/hermes/chat` |
| POST | `/api/hermes/conversations/:id/stop` | Stop working on an answer (a person only) |
| POST | `/api/hermes/actions/:id/undo` | Put back one change the assistant made; 409 if the record has moved on (a person only) |
| PUT | `/api/hermes/emails/:id` | `{ to, subject, body, mailbox }` edit a drafted email; sending is `/api/approvals/:id/decide` (a person only) |

### FreeAgent books (`domain/freeagentBooks.js`, `domain/executors.js`)

`POST /api/freeagent/:entityId/categories` reads the chart of accounts into `freeagent_categories`;
`GET /api/freeagent/categories` gives the mapping (setting `freeagent_categories.map[entityId][appCategory] = nominal code`) with suggestions;
`PUT /api/freeagent/categories/map`. `POST /api/freeagent/transactions/:id/explain` puts an explanation in the approval
queue (`kind: freeagent`, `executor: app`); approving runs it at once (`runAppExecutor`) and sets
`bank_transactions.explanation_status`. Sync proposes matched agent payments automatically (`proposeMatched`).

### FreeAgent mirror, books and dashboards (migration 022; `domain/freeagentMirror.js`, `domain/books.js`)

FreeAgent is the source of truth for money (DECISIONS #61-62). `syncEntity()` reads bank accounts and bank
transactions (`bank_transactions.unexplained_amount`, `category`, `fa_explained`), then `mirrorExplanations()` reads
`/v2/bank_transaction_explanations` for the same window and upserts `ledger_lines` with `source = 'freeagent'`,
`external_ref` = explanation url, `external_target` = its FreeAgent property/project url. Lines no longer in FreeAgent
for that window are deleted. First fetch: from 6 April of last tax year; later fetches: last 60 days; "Fetch from…"
sends `from_date`. Categories are read automatically on the first fetch.
`properties.freeagent_ref` links a property to its FreeAgent property/project: `GET /api/freeagent/:entityId/targets`
(with name-match suggestions), `PUT /api/freeagent/properties/:propertyId {freeagent_ref}` (re-tags lines via `retagProperties`).
`booksLines()` keeps only FreeAgent lines for connected entities; used by `profitAndLoss()`, `netWorth()` capital spend
and `booksReport()`. Routes (members see their entities): `GET /api/reports/books?tax_year=|from=&to=[&entity_id=]`
(totals, months, categories, properties, bank balances, unexplained count) and
`GET /api/reports/bank-lines?from=&to=&q=&status=explained|unexplained[&entity_id=]`.
UI: `src/os/pages/Books.jsx` (SyncBar, Transactions, PropertyLinks, chart colours), Finance tabs
Overview and Transactions (`#/finance/ledger` redirects), property Money tab (read-only), `src/os/pages/DashboardsPage.jsx`
(`#/dashboards`: Sales and custom dashboards). Finance uses `src/os/components/FinanceVisual.jsx` with account preferences in `financeVisual`. Shared reports pinned to Today use `FinanceReport`. Custom reports are written as a sentence:
`src/lib/reportSentence.js`, `ReportSentence.jsx`.

### Contacts archive (migration 022)

`resources.contacts.softDelete`: `DELETE /api/contacts/:id` sets `deleted_at`; `GET /api/contacts?archived=true` lists the
archive; `POST /api/contacts/:id/restore`; `DELETE /api/contacts/:id?permanent=true` only for archived rows (clears
`record_links`, task owners and `properties.letting_agent_id` first); `POST /api/contacts/purge-archived` (owner) and a
12-hourly timer in `server/src/index.js` call `purgeArchived()` (setting `archive.contactDays`, default 90). Follow-ups,
calendar and email matching skip archived contacts. UI: right-click menu (`useContextMenu` in `src/os/components.jsx`),
bulk Delete, Contacts › Archive, contact Actions menu (`ActionsMenu`).

### Deals board (browser)

`src/components/DealBoard.jsx`: Kanban columns from `dealStages(settings)`; HTML5 drag-and-drop calls `updateDeal(id, {stage})`;
column menu renames (moves its deals), reorders and removes (moves deals to the previous stage) middle stages via
`setSettings({ stages })`. Board/Table choice in localStorage `nectaros:deals-layout`.

### Invoices and FreeAgent P&L (`domain/invoices.js`, routes in `routes/freeagent.js`; owner only)

Migration 021. `invoices` keeps a copy of each FreeAgent invoice with the property and contact link
FreeAgent lacks. `GET /api/freeagent/contacts?entity_id=`, `GET /api/freeagent/invoices?entity_id=|property_id=|contact_id=`
(adds `web_url` from `freeagent_connections.subdomain`), `POST /api/freeagent/invoices` (Draft; entity comes from the
property's owner on `dated_on`; an app contact is matched by email or added to FreeAgent; needs a person, not the
automation token), `POST /api/freeagent/:entityId/invoices/sync`, `POST /api/freeagent/invoices/:id/mark-sent`,
`PATCH /api/freeagent/invoices/:id {property_id}`, `GET /api/freeagent/pnl?entity_id=&from=&to=` (FreeAgent's
profit and loss summary, 12 months at most). UI: `src/os/pages/Invoices.jsx` (property tab Invoices, Finance › Invoices,
FreeAgent card on Finance › Profit and loss).

### Invoices you send (`domain/salesInvoices.js`, routes in `routes/invoicing.js`; owner only)

Migration 104. `invoice_senders` (an owner or a person: details, bank account, prefix, next number, FreeAgent account or none)
and `sales_invoices` (draft, issued, paid, void). `issue()` takes the next number, keeps the sender's details with the invoice,
stores the PDF (`invoicePdf.js`) as an attachment and can add a draft to FreeAgent, which makes a row in `invoices` linked by
`freeagent_invoice_id`. If FreeAgent fails the invoice is still issued and `freeagent_error` says why, to try again. Every
FreeAgent sync reads invoices back (`syncInvoicesToo`): payments, write-offs, deletions (`removed_at`) and edits, which are only a
warning. `undoInFreeagent()` takes a void one out again. Words, sums and numbers are in `src/lib/invoiceDoc.js`, shared with the preview.
UI: `InvoicePage.jsx` (`#/invoice/new`, `#/invoice/:id`), `InvoicePaper.jsx`, `InvoiceSender.jsx` (Settings › Finance and FreeAgent).

### Contacts, maintenance and email additions (migration 021)

- `field_definitions.starred`: starred fields show on the contact's left panel for every user. "Edit custom fields"
  (`src/os/pages/ContactFields.jsx`) lists every field, edits values, stars fields and adds new ones (`src/os/fieldDefs.jsx`).
- Project template `tpl-maintenance-v1` (`body.type = "maintenance"`; `templateOfType()` in `domain/projects.js`).
  `projectFromTemplate()` is the shared code behind `POST /api/projects/from-template`.
- Email: `received_by` (own address in To/Cc from `email.accounts` (older: `email.ownAddresses`) + `email_logging.ownAddresses`, else `mailbox`),
  `maintenance` flag from list `maintenance_words`; `GET /api/email` also filters by `contact_id`, `domain`, `property_id`;
  `POST /api/email/:id/maintenance {property_id?, name?}` starts a Maintenance project linked to the email (`data.emailId`).
  `GET /api/email` and `/:id` give `counterpart` (who the email is with) and `known_contact` (`{id,name}` from Contacts, by
  address, or null). `POST /api/email/:id/contact {name?, kind?, company?, phone?}` adds that person (a signed-in owner only)
  and `linkContactEmails()` links their earlier emails, files and timeline; so does saving a contact's email in Contacts.
  `GET /api/email/capture-contact?email=` returns `{ email, domain, freeDomain, contact, company }` (what NectarOS has for
  that address; `freeDomain` from setting `contact_capture.freeEmailDomains`). `POST /api/email/capture-contact
  { contact: { name, email, phone, jobTitle, otherPhone, linkedin, notes }, company?: { name, website, phone, address } }`
  adds or completes the contact and company (matched by website/email domain, then exact name; never by a personal
  domain), links them and fills blank fields only. Used by the Chrome extension in Gmail (`extension/signature.js` reads
  the signature). `POST /api/email/clip` no longer files a personal domain as the contact's company.
- `approvals.status` can be `withdrawn` (`withdrawForEmail()` in `domain/email.js`).
- Property Overview: letting agent field (`properties.letting_agent_id`) and an agent card listing emails from the
  agent's domain (or the contact only, for personal mail domains).

### Area data (`routes/area.js`, `domain/areaData.js`)

`GET /api/area?postcode=&address=&beds=`, `POST /api/properties/:id/area-data` (kept in `properties.area_data`),
`POST /api/properties/:id/epc-compliance`, `GET /api/area/rents`, `POST /api/area/rents/import`. `GET /api/area/rent-analysis?postcode=&beds=&type=` (owner) works out a rent from saved adverts and your own tenancies, never from a guess.
`GET/PUT /api/area/epc-key` and `POST /api/area/epc-key/check` (owner; changing it needs a signed-in person) keep the EPC key in `app_secrets`, ahead of `EPC_API_KEY`. The key is never returned.
`GET /api/contacts/:id/field-history?field=` reads one field's past values from `audit_log`; `POST …/field-history/restore` `{ field, entry }` puts one back as an ordinary edit.
`GET /api/research/runs/:id/log` (owner) is the step by step log of one property search run. Lookups cached in `area_lookups`;
ONS rents in `area_rents`.

### Storage, sign-in links, approvals webhook

`domain/storage.js` (`createStorage`): local disk always, Google Drive copy when setting `storage.mode = gdrive`
(`attachments.drive_file_id`, `local_copy`); `/api/storage/status`, `/api/storage/gdrive/connect|callback|push`.
Attach from Drive: `GET /api/storage/gdrive/picker` (owner; short-lived token + `GDRIVE_API_KEY`/`GDRIVE_APP_ID` for
Google's picker, loaded in `AttachmentsPanel`), `POST /api/attachments/:type/:id/drive {files:[{id}], tags?}` saves
`storage = 'gdrive-link'` rows (text indexed once; `remove()` never deletes the Drive file). Settings › Google Drive.
`/api/auth/link` and `/api/auth/link/redeem` (`sign_in_links`, setting `sign_in`, `SIGN_IN_WEBHOOK_URL`).
`webhookNotifier` in `domain/approvals.js` posts new approvals to `APPROVAL_WEBHOOK_URL`.

### Deal strategies (browser)

`src/lib/finance/strategy.js`: `hmoIncome`, `saIncome`, `applyStrategy` turn `deal.strategy` (`single`, `hmo`, `sa`) with
`deal.hmo` / `deal.sa` into the engine's rent, a lender rent (`refiRent` in `calcBrr`) and operating-cost overrides.

`people.other_income` is an owner-only column (`ownerOnlyColumns` in `resources.js`): members never see or filter on it.

### Strategy planner (`routes/strategy.js`, `domain/strategy.js`; finance area, not managers)

`GET /api/strategy` gives the records a plan starts from (homes, loans, cash, live deals, Buy box, rules, `strategy_areas`),
the plan on screen and the saved ones. `PUT /api/strategy/current` keeps the one on screen, `POST`, `PUT` and `DELETE
/api/strategy/plans` the named ones, and `POST /api/strategy/ask` has the agent chosen for Strategy planner in Settings › AI
suggest changes, which the browser checks and works out. A plan holds only what was changed. The month-by-month sums are
`src/lib/finance/planner.js` (no app words or records in it) and `src/lib/strategyPlan.js` joins them to the records.

## Attention (0.2.0)

`domain/attention.js` decides what needs someone, once. `GET /api/today` (one summary request), the
notification bell and the weekly review all read it, so their counts agree. Windows such as "renewal
due within" are the `attention_windows` setting.

## Maintenance jobs (0.2.0)

`domain/maintenance.js` follows a repair. The project's tasks are the plan; `maintenance_jobs.state`
holds the evidence read so far (quote, go-ahead, completion, invoice, payment).

| Evidence | What happens |
| --- | --- |
| Project started from an email or call | Drafts a quote request |
| A price in the agent's reply | Ticks Quote and drafts the go-ahead, saying if it is over `approval_limits.repairGbp` |
| The go-ahead is sent | Ticks Approved. The price is the one on the approved message |
| "Booked", then "completed" with photos | Ticks Booked and Finished. No photos: drafts a request |
| An invoice attached | Compares it with the agreed price. Higher: drafts a query |
| One matching cost in the books at that property | Links it, ticks Paid, closes the job, writes the property log |
| Nothing heard for `maintenance.chaseAfterDays` | Drafts a chaser, once per silence |

Every message is an approval. Reading uses word lists (Settings › Lists), not AI. If a price is
unclear or an invoice differs, the job asks the owner, on Today and the bell. It runs when mail
arrives, when an approval is decided or sent, and hourly.

- `GET /api/maintenance/:projectId` where it is. Members don't see the emails behind it.
- `POST /api/maintenance/:projectId` follow a project started by hand (owner).
- `PATCH /api/maintenance/:projectId` `{ quote, plusVat, invoice, acceptInvoice, paused }` (owner, signed in; not automation).
- `POST /api/maintenance/run` check every open job now.

## Environment

See `.env.example`: `DATABASE_URL`, `API_TOKEN`, `PORT`, `HOST`, `ATTACHMENTS_DIR`,
`MAX_UPLOAD_MB`, `STATIC_DIR` (defaults to `dist/`), `STATEMENT_AI_URL`/`_KEY`/`_MODEL` and
`STATEMENT_PARSER` (optional AI statement reader, see docs/AUTOMATIONS.md), `COMPANIES_HOUSE_API_KEY`, `FREEAGENT_CLIENT_ID`/`_SECRET`/`_REDIRECT_URI`/`FREEAGENT_ENV`, `APP_SECRET`, `ASK_AI_URL`/`_KEY`/`_MODEL`, `HA_URL`/`HA_TOKEN`/`HA_NOTIFY_SERVICE`, `APPROVAL_TOKEN`, `APPROVAL_WEBHOOK_URL`/`_SECRET`, `HERMES_URL`/`HERMES_KEY`, `EPC_API_KEY` (or `EPC_LEGACY_EMAIL`/`_KEY`), `GDRIVE_CLIENT_ID`/`_SECRET`/`_REDIRECT_URI`/`GDRIVE_API_KEY`/`GDRIVE_APP_ID`, `SIGN_IN_WEBHOOK_URL`/`_SECRET`, `PUBLIC_URL`, and build-time `VITE_API_URL`.

## Known limits (Phase 0)

- Passwords (scrypt) or sign-in links by email. No passkeys yet.
- Saved contact views are stored in the browser (localStorage), not on the server.
- A few small prompts use the browser's own dialogs (`window.prompt`/`confirm`).
- Compliance `next_due` is filled from the rule interval on write (`beforeWrite` hook in
  `resources.js`); other derived values should use the same hook.
- Writes aren't wrapped in transactions yet (a property and its first ownership row are two
  statements). Add a `transaction()` helper to `db.js` before heavy automation.
- Browser sync sends the whole state on each change (debounced 0.8 s). Fine for hundreds of deals;
  switch to per-deal PATCH when the deal screens move to the API.
- Live data sources (Land Registry, postcodes.io, planning.data.gov.uk) are called from the
  browser; they're not reachable from some sandboxes, so test them on a normal network.

## Scans

`domain/captures.js` turns a photo or file into a suggested record change. `captures.reading` is what was read;
`planFor()` works out the change with fixed rules, never AI. Kinds and their fields are in `src/lib/captures.js`, shared by
the reader and the form.

| Kind | Changes |
| --- | --- |
| Certificate | That check on the property: last done, next due, OK |
| Insurance, mortgage, tenancy, valuation | The matching record, or a new one under the property's owner |
| Meter reading | A line in the property log |
| Bill, letter, anything else | Files the document only. Any scan can add a calendar reminder |

- `POST /api/captures` multipart `files` + `note`; `POST /api/captures/email` `{ emailId, fileId }`. Reading runs after the reply.
- `GET /api/captures?status=open|done`, `GET /api/captures/:id` (with its plan), `POST /api/captures/:id/plan` `{ reading }`, `POST /api/captures/:id/read`.
- `POST /api/captures/:id/apply` `{ reading, key, fileOnly, reminder: { text, on } }` and `POST /api/captures/:id/dismiss` (owner, signed in; not automation). `key` is the plan that was shown: 409 if the record has changed since.

## Letting agent watchdog

`domain/agentWatch.js` works out questions for each letting agent (`findQuestions`) and keeps them in `agent_findings`. `key` says what a
question is about, so your decision on it is remembered. A question whose cause is put right becomes `gone`, and opens again if it returns.
It runs every three hours, when a statement is posted and when the page opens. Whether one was asked comes from its approval, not a copy.
Over-limit repairs share a key with `domain/chasers.js`, so only one of them asks. `agent_terms` holds the fee agreed with an agent, else
`letting_agent_fee`. Other limits are in the `agent_watch` setting. Owner only, because statements cover every entity.

## Rental rules (England)

`src/lib/rentalLaw.js` has the date and fee rules, shared by server and pages. `domain/rentalLaw.js` reads and saves the records.
The numbers are settings, so a change in the law needs no code: `rental_law` (days, months, fee), `rental_register` (each region's
dates, the sources and `checkedOn`) and `possession_grounds`. When you change one, read the source again and update `checkedOn`.

- **Register:** `property_registrations`, and `landlord_registrations` for the number and shared renewal date of each owner. The region
  comes from the postcode (postcodes.io, cached a year), or is picked by hand. Serviced accommodation, commercial lets and sold properties are left out.
- **Rent and pets:** `tenancy_requests`. A rent increase changes `tenancies.rent` only after it has started and someone presses Update the rent.
- **Papers:** `tenancies.terms_given_on`.
- **Today and the bell:** type `rental_rule`, from `rentalAttention()`. Properties with the same owner and deadline are one item.
- **Fixed terms** are ignored for England from 1 May 2026 (`fixedTermsApply`).

Routes are listed at the top of `routes/rentalLaw.js`. Members see and change only their own entities; drafting an email is for owners.

## Daily brief and phone alerts

`domain/brief.js` takes everything that needs attention (`attention.js`, urgent calls, the best gain from `advice.js`, details not recorded),
gives each a score from `daily_brief.points` and returns the top few. Certificates at one property are one item. At most two of a kind show while
something else is waiting, except legal ones. `brief_feedback` holds each person's reminder dates, “Ignore” and “Not useful”. An ignored item keeps what it was made of in `parts`, and shows again when it has a part that isn't there.

`domain/push.js` sends to `push_devices`. `runAlerts()` runs every minute (`ALERT_WORKER=off` stops it): the brief from `briefAt` for four hours,
then urgent things and decisions outside quiet hours, all in UK time. `push_sent` records each thing before it is sent, so two servers or a restart
can't send it twice; if every device fails it is released and tried again. A device that answers 404 or 410 is marked stopped. The device's address
and this server's key pair (`app_secrets`, `push:vapid`) are encrypted with `APP_SECRET`: if it changes, people switch alerts on again.
Only the push services of Apple, Google, Mozilla and Microsoft are allowed as addresses, as the server posts to what a browser gives it.

`public/sw.js` shows the alert and opens the page. It caches nothing. Signing out switches alerts off on that device.
Routes are listed at the top of `routes/brief.js`. Members get only their own entities. Automations can read the brief but can't answer it or touch devices.
