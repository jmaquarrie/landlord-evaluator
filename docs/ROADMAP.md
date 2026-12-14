# Roadmap

Five phases, each useful on its own. Work top to bottom; one PR per item where possible.
Tick items in the same PR that delivers them. Full reasoning: `docs/DESIGN.md`.

Status key: `[x]` done · `[~]` partly done · `[ ]` not started.

---

## Phase 0: Foundation (database, API, sync, configuration)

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
- [x] Browser app sync: `GET/PUT /api/state`, backup import `POST /api/import`,
      Assumptions > Server sync (browser-only mode unchanged)
- [x] Docker Compose (Postgres + server serving the built app), `.env.example`
- [x] Handoff docs and UI design in the repo
- [ ] Login for more than one person (owner, spouse, accountant, broker) with per-entity read or
      write access. Today there is one shared API token. Suggested: magic-link email or passkeys,
      `users` + `user_entity_access` tables, check access in `records.js`.
- [ ] Nightly `pg_dump` + attachments to off-site storage (e.g. encrypted with `age` to Google
      Drive or Backblaze B2 free tier), plus a documented, tested restore
- [ ] Attachments to Google Drive (`storage = 'gdrive'`) as an option, with thumbnails for photos
- [ ] Historical import: FreeAgent transactions (CSV first), past agent statements, certificates
- [ ] Settings screens in the app: Fields, Pipelines, Templates (editor with version history),
      Lists, Rules and thresholds, Automations (see `docs/ui/screens/Settings.png`)
- [ ] App shell from the design: dark sidebar, entity switcher (Household / each entity), Today page
      (see `docs/ui/screens/Main.png`)

## Phase 1: Portfolio and compliance

**Done when:** every owned property is in the app under the right entity with its loans, policy
and certificates; the Today page lists what's due in the next 60 days; a missing certificate
triggers a drafted email to the letting agent for approval.

- [ ] Entities and people screens; ownership shares editor with dated history and the 100% check
- [ ] Property page with tabs (overview, ownership, tenancy summary, compliance, money, documents)
      — `docs/ui/screens/Property.png`
- [ ] Compliance register driven by `settings.compliance_rules` (gas 12 months, EICR 5 years, EPC
      10 years, alarms, deposit, landlord database), per nation; due dates and status
- [ ] Letting agent PDF statement parser: extract per-property rent, fees, repairs; check totals
      add up to the lump sum paid; post to `ledger_lines` per entity; flag repairs over the
      approval limit (n8n workflow or server job; free models first)
- [ ] Agent scorecard: rent arrears, days to fix repairs, certificate lateness
- [ ] Loans: fixed-rate end alerts at 6/4/2 months, ERC, LTV — `docs/ui/screens/Finance.png`
- [ ] Insurance register: renewal dates, sum insured vs rebuild cost
- [ ] Personal guarantees register
- [ ] Company admin dates: accounts, confirmation statement (Companies House free API)
- [ ] Contacts table view, HubSpot style: choose columns (including custom fields), sort, saved
      views, core-team star, trade chips, bulk actions — `docs/ui/screens/Contacts.png`
- [ ] Project board and project page from templates — `docs/ui/screens/Project.png`

## Phase 2: Money (FreeAgent, P&L, MTD)

**Done when:** each entity's P&L per property for a tax year matches FreeAgent, the person view
shows each person's share for Self Assessment, and the MTD quarterly figures are produced.

- [ ] FreeAgent OAuth (free API; one connection per FreeAgent account/entity); sync bank
      transactions and categories; reconcile agent lump sums against parsed statements
- [ ] Note: FreeAgent's Properties endpoint only works for UK unincorporated landlord accounts;
      for companies tag by project or keep the property link in this app
- [ ] P&L per property, per entity, per person (look-through and income tax split), household
- [ ] Capital vs revenue on every cost; capital gains base cost per property
- [ ] Cashflow forecast and stress test (rates +2%, void, big repair) per entity
- [ ] MTD for income tax pack per person (thresholds: £50k from April 2026, £30k from April 2027,
      £20k from April 2028, counting each person's own share)
- [ ] Valuations over time, equity, net worth; lender packs (portfolio schedule, A&L)
- [ ] Capital allocation planner

## Phase 3: Prospecting and CRM

**Done when:** listings arrive in a morning digest scored against the buy box, the owner can
move a lead to an offer in two taps, and every agent conversation is on the contact.

- [ ] Listing intake from portal alert emails (Rightmove/Zoopla/OnTheMarket alerts) via n8n
- [ ] Rent comparables from to-let alert emails
- [ ] Free data: EPC register, Land Registry (already in the app), planning, ONS rents
- [ ] Morning digest with buy-box score — `docs/ui/screens/Main.png`
- [ ] "Which entity should buy?" comparison in the deal page — `docs/ui/screens/Deals.png`
- [ ] Contact page with timeline, follow-up cadences — `docs/ui/screens/Contact.png`
- [ ] Viewing app with checklist and photos; refurb estimator from past actuals
- [ ] Vendor outreach lists; licensing and Article 4 checks; deal post-mortems

## Phase 4: Agent operations (Hermes)

**Done when:** Hermes drafts the routine work overnight and the owner approves it from the Today
page or Home Assistant, with token spend under the monthly cap.

- [ ] Approval queue table and API; Today page "Waiting for your approval"
- [ ] Hermes connector: reads the API, writes with `X-Actor: hermes`, free models for routine
      jobs, Claude/OpenAI for judgement jobs; token log per job and monthly cap
- [ ] Home Assistant notifications with approve/reject
- [ ] Ask your documents (search over attachments)
- [ ] Google Calendar sync; goals and pace; sell vs hold and incorporation analysis

## Later

- [ ] New strategies: HMO, serviced accommodation, commercial — as property types with their
      own compliance rules and templates

---

## Open decisions for the owner

- Self-host on the LXC (recommended) or a small cloud VM
- FreeAgent: one account per entity, or one account with projects
- MTD start date for each person
- Which automations may send without approval, and the monthly token cap
- Whether a Form 17 is filed for the jointly held property (the app assumes 50/50 for income tax
  until a signed date is recorded on the shares)
