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
| `src/state/sync.js` | Server address/token (Assumptions > Server sync or `VITE_API_URL`) and fetch helper |
| `server/migrations/` | SQL migrations, applied in order once each (`schema_migrations` table) |
| `server/src/db.js` | Postgres (`pg`) and PGlite adapters with the same `query`/`exec` interface; `migrate()` |
| `server/src/app.js` | `buildApp({ db, attachmentsDir, apiToken, staticDir })`: plugins, auth, errors, routes |
| `server/src/index.js` | Starts the server from env vars |
| `server/src/domain/` | Logic with no HTTP: `records.js` (CRUD + ownership + audit), `resources.js` (registry), `ownership.js`, `customFields.js`, `projects.js`, `state.js`, `audit.js` |
| `server/src/routes/` | HTTP routes: `records.js`, `config.js`, `attachments.js`, `state.js` |
| `server/test/` | vitest: `ownership.test.js` (pure), `api.test.js` (end to end on PGlite) |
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
| `attachments` | Files on any record | record_type, record_id, storage, storage_key, tags[] |
| `field_definitions` | Custom fields | record_type, key, type, options, required |
| `pipelines` | Stage lists | record_type, stages |
| `templates` | Versioned templates | kind, name, version, body |
| `lists` | Editable lists | key, items (trades, contact kinds, cost categories...) |
| `settings` | Settings and rate tables | key, effective_from, value |
| `automation_rules` | Automations | trigger, conditions, action, needs_approval, enabled |
| `app_state` | Browser app non-deal state | key (`assumptions`, `buyBox`, `settings`, `areaRents`) |
| `audit_log` | Every change | actor, action, record_type, record_id, before, after |

## API

All under `/api`. JSON in and out. If `API_TOKEN` is set, send `Authorization: Bearer <token>`.
Send `X-Actor: <name>` on automated writes (defaults to `owner`). Errors: `{ error, details? }`
with 400/401/404.

### Generic records

Types (`<type>`): `people`, `entities`, `entity-shares`, `properties`, `property-ownership`,
`deals`, `contacts`, `record-links`, `projects`, `tasks`, `loans`, `insurance`, `compliance`,
`ledger`, `field-definitions`, `pipelines`, `automation-rules`.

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
| GET | `/api/entities/:id/ownership?at=YYYY-MM-DD` | Shares in force, problems (not 100%), look-through and income tax split |
| POST | `/api/properties/:id/transfer` | `{ entity_id, date }`: move a property to another entity from a date, keeping history |
| POST | `/api/projects/from-template` | `{ template_id, name, start_on, entity_id?, property_id?, deal_id? }`: creates the project and dated tasks |
| GET | `/api/audit?record_type=&record_id=&limit=` | Newest first |
| GET/PUT | `/api/state` | Browser app state. PUT replaces (deals missing from the body are deleted) |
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

## Environment

See `.env.example`: `DATABASE_URL`, `API_TOKEN`, `PORT`, `HOST`, `ATTACHMENTS_DIR`,
`MAX_UPLOAD_MB`, `STATIC_DIR` (defaults to `dist/`), and build-time `VITE_API_URL`.

## Known limits (Phase 0)

- One shared API token; no per-person logins or per-entity permissions yet.
- Writes aren't wrapped in transactions yet (a property and its first ownership row are two
  statements). Add a `transaction()` helper to `db.js` before heavy automation.
- Browser sync sends the whole state on each change (debounced 0.8 s). Fine for hundreds of deals;
  switch to per-deal PATCH when the deal screens move to the API.
- Live data sources (Land Registry, postcodes.io, planning.data.gov.uk) are called from the
  browser; they're not reachable from some sandboxes, so test them on a normal network.
