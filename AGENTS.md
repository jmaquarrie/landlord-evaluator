# Handoff guide for AI coding agents

This file is for any AI agent continuing this project: Claude Code, OpenAI Codex, or another tool.
Read it first, then `docs/ROADMAP.md` for what to build next.

## What this project is

**NectarOS** (formerly Property OS): a property investor's operating system, grown from the existing **BRR Deal Finder** app.
The owner is a UK buy-refurbish-refinance (BRR) investor and landlord. The goal is one system of
record for prospecting, CRM, deal evaluation, purchase-to-let projects, property management
(overseeing a letting agent) and yearly finances per property and per owning entity, with
roughly 90% of routine work automated and approved with one tap.

- Full design and reasoning: `docs/DESIGN.md`
- Decisions already made (don't relitigate them): `docs/DECISIONS.md`
- Code layout, schema and API: `docs/ARCHITECTURE.md`
- Phases, checklists and done-when gates: `docs/ROADMAP.md`
- The owner runs NectarOS directly on Debian on Proxmox. Use native Node.js, PostgreSQL and
  the existing service manager for releases. Keep the database, uploads and secrets in place.
  Use `docs/OPERATIONS.md` and `deploy/nectaros.service` for setup, updates, backup and restore.
- n8n recipes, automation token, AI readers, approval queue, phone approvals (n8n webhook; Home Assistant optional), Hermes chat and token cap: `docs/AUTOMATIONS.md`
- Hermes: the MCP tools and the in-app chat are set up as in `connectors/hermes-mcp/README.md`
- FreeAgent is the source of truth for money: never add manual money entry; read the books via `/api/reports/books` (DECISIONS #61)
- FreeAgent writes: explanations go through approvals; invoices are created as Drafts by the owner's own click (DECISIONS #56-57), always in the property owner's entity account
- Any new AI feature must call `chatJson()` in `server/src/domain/ai.js` (cap check and token log), and anything that sends or changes money outside the app must go through `POST /api/approvals`
- UI style guide (colour, headings, buttons, menus, words): `docs/ui/STYLE-GUIDE.md`
- Brand guidelines & UX style (logo, status tokens, AI/Maestro contract, UX decision matrix): `docs/ui/BRAND-GUIDE.md`
- Original mock-ups (8 screens, PNG): `docs/ui/README.md`
- Chrome extension that saves listings as deals: `extension/README.md` (scraper notes for each portal are there)

- Owner feedback: the owner leaves notes on screens with the Feedback tab and may paste the
  Settings > Enhancements export (`/api/feedback/export`) as your task list. Each item has an id
  (`F-12`) and a page route; say which ids a PR covers so the owner can mark them done

## Hard rules

1. **Ownership is never mixed up.** Every property, deal, loan, policy and ledger line belongs to
   exactly one owning entity (a joint personal holding, a sole holding, a Ltd company...). People
   hold dated shares in entities. A row that names a property must sit in the entity that owned
   that property on the row's date: the API enforces this (`server/src/domain/records.js`,
   `checkOwnership`). Never bypass it.
2. **Everything is configurable.** Stages, templates, custom fields, lists, rules, thresholds and
   rate tables live in the database (`field_definitions`, `pipelines`, `templates`, `lists`,
   `settings`, `automation_rules`) and are edited in Settings. Don't hard-code a list, threshold
   or rate in a component. Templates are versioned: saving creates a new version and running
   projects keep theirs.
3. **Every write is audited.** Use `createRecord` / `updateRecord` / `deleteRecord` or call
   `audit()` yourself. Set the `X-Actor` header for automated writes (e.g. `hermes`, `n8n`).
4. **Automations propose, the owner approves.** Anything that sends a message, spends money or
   changes an external system goes to the approval queue. A message to another person is always an approval row
   with a `way` from `src/lib/messageApproval.js`, and a live sender only sends with a clearance from
   `server/src/domain/sendGate.js`. Never send round it (decision 246).
5. **Budget: £0 to £5 a month of new services.** Prefer free APIs, self-hosting on the owner's
   LXC, and pay-per-token AI. Bookkeeping stays in FreeAgent (integrate with its free API; do
   not introduce Xero/QuickBooks). PropertyData (£30+/month) is optional and later only.
6. **No invented numbers.** When a data source is unreachable, say so in the UI. Mark estimates.
7. **Keep it working browser-only.** With no server set, the existing app must keep working
   from localStorage exactly as before.
8. **Access control.** Members only see the entities they were given. Every new resource needs a
   `scope` in `resources.js`, and every new route must check `req.access` (see
   `server/src/domain/access.js`). A manager only gets the areas an owner switched on: every new route
   needs a line in `server/src/domain/areaRules.js` and every new menu page a place in
   `src/lib/areas.js`, or it stays shut to them. Add a test in `server/test/auth.test.js` for anything new.
9. **Privacy.** This repository is public. Never commit real names, addresses, account numbers,
   statements, certificates or `.env`. Use sample data like "12 Sample Street".

## Stack and conventions

- Front end: React 18, Vite 5, Tailwind 3, Recharts. Plain JavaScript (ES modules), JSDoc where
  types help. Hash router (`src/router.js`), routes in `src/App.jsx`.
  - `src/pages/`, `src/lib/`, `src/state/store.jsx`: the original Deal Finder (browser-first).
  - `src/os/`: the NectarOS screens, which need the server. Use `api`/`useLoad` from
    `src/os/api.js`, `useSession()` for the signed-in user and selected entity, `RequireServer`
    around a page, and `RecordSection`/`RecordModal` (`src/os/records.jsx`) for simple lists and
    forms. Design tokens are Tailwind colours `ink`, `lime`, `teal`, `paper`, `line`, `muted`
    and fonts `font-display` (Bricolage Grotesque) / `font-sans` (Geist).
- Server: Node 20+, Fastify 5, `pg` for Postgres 16. Plain JavaScript ES modules (the design doc
  says TypeScript; we chose JS to match the existing code, see DECISIONS.md).
- Tests: vitest. Server tests run against PGlite (Postgres in WASM, in memory), so no database
  is needed. Set `TEST_DATABASE_URL` to run the same tests against a real, empty Postgres.
- The BRR finance engine (`src/lib/finance`) is pure and shared: the server can import it with
  `../../src/lib/finance/...`. Every calculation needs a test.
- UK English in the UI. Plain words, sentence case, no jargon without explanation.
- Money: `numeric(14,2)` in Postgres, returned as JS numbers. Dates: `date` columns as
  `YYYY-MM-DD` strings (type parsers are set in `server/src/db.js`; don't convert to `Date`).

## Commands

```bash
npm install
npm test                 # all tests (finance engine + server)
npm run test:e2e         # opens every screen in a browser, light and dark (once: npx playwright install chromium)
npm run test:server      # server tests only
npm run dev              # front end on :5173 (proxies /api to :8787)
npm run server           # API on :8787 (in-memory DB unless DATABASE_URL is set)
npm run build            # production build into dist/ (the server serves it)
VITE_API_URL=same-origin npm run build   # Debian build for the API serving the UI
```

To use the server from the dev front end: run both, open Settings > Server and data, enter
`same-origin`, then create the owner account. Running it for real: `docs/OPERATIONS.md`.

## How to add things

- **A new record type:** add a migration `server/migrations/00N_name.sql` (never edit an applied
  migration), add an entry to `server/src/domain/resources.js`, and if it can hold custom fields
  or attachments, add it to `RECORD_TYPES`. The generic routes then give you
  `GET/POST /api/<path>`, `GET/PATCH/DELETE /api/<path>/:id` with filtering, search, sort,
  custom-field validation and audit. Add tests in `server/test/api.test.js`.
- **A new setting or rate table:** seed it in a migration into `settings` (with an
  `effective_from` date when it changes over time, such as tax rates) and read it with
  `latestSettings(db, date)` from `server/src/routes/config.js`.
- **A new screen:** follow the matching screen in `docs/ui/` (layout, colours, copy). Design
  and look are in `docs/ui/STYLE-GUIDE.md`: read it before any UI change.
  `src/lib/uiRules.test.js` checks its main rules.
- **An integration (FreeAgent, EPC, Companies House...):** put API clients in
  `server/src/integrations/<name>.js`, keep secrets in env vars, store external ids in
  `external_ref` / `freeagent_account`, and write through the record functions so it's audited.

## Working style expected by the owner

- Small pull requests, one roadmap item each, with tests and a short plain-English description.
- Update `docs/ROADMAP.md` checkboxes and status in the same PR.
- Ask before anything that can't be undone (production data, sending messages, deleting).

## Consolidation and release checks

These instructions apply to Codex, Gemini, Antigravity and other contributors.

- Before adding a service, route, field, helper or control, consult [the source map](docs/CONSOLIDATION.md) and search its callers. Extend the existing implementation when it owns the same decision. Explain necessary differences and test them.
- Keep shared calculation modules pure and importable without the API server or provider clients. Specify units, effective dates and rounding. Check a known result through each affected consumer.
- Use the shared controls in `src/components/ui.jsx`, the existing list and action components and scoped API helpers. Check the changed path on phone and desktop, in both themes. Cover member access and failed requests where relevant.
- Before reporting a release, verify the target branch and head on GitHub. For stacked work, check that the final changes reached main, including after a squash. Distinguish a tested branch from a deployed version. Keep the automatic patch workflow unless the owner requests a larger version.

Every PR publishes its title to the in-app Changelog on merge into main. Write a short, user-safe title or add a single public "Changelog: …" line in the PR description. The version workflow writes the entry automatically. Never include private record details.

Include a Feedback: line in every PR body listing only fully delivered IDs (e.g. Feedback: F-123, F-456), or Feedback: none. Keep the existing Changelog: line. IDs are validated on PR pushes and linked to the deployed changelog.
