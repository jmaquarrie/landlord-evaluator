# Property investment operating system: tools and architecture

Written 14 Dec 2026. Live copy: https://claude.ai/artifact/Cu5RucQ1zwesEm5guX1Yjm (owner access only). Diagrams in the live copy are not in this export; see docs/ROADMAP.md and docs/ARCHITECTURE.md.

## Summary

Build one property-centric system of record on top of the BRR Deal Finder, and rent everything that is regulated, commoditised or data-heavy. Your app should own the deal pipeline, contacts, properties, tenancies, compliance dates and the per-property and per-company numbers. Bought-in tools should own bank feeds and bookkeeping (FreeAgent, which you already use), MTD submissions, market data (free government APIs), e-signing and tenant referencing.

Automation then comes from three layers working together:

- **Data in without typing:** listing alerts, bank transactions, certificates and invoices arrive by email, bank feed or API and are parsed automatically.
- **Rules and schedules:** a workflow engine (n8n on your LXC) runs the daily jobs, chases dates and matches rent.
- **An AI agent for judgement work:** Hermes, with Claude, reads emails and documents, drafts replies and offers, and fills fields. It always queues anything that commits money or legal position for your one-tap approval.

The realistic target is that about 90% of routine tasks need no typing, and most of the rest need only a yes/no. Negotiation, viewings, final offer decisions and contractor judgement stay with you.

The order matters. First move the app off localStorage onto a small server database, because nothing can run in the background until data lives somewhere a job can reach. Then add the post-refinance portfolio and compliance, then the money, then automated prospecting and CRM.

## Where the BRR Deal Finder stands

The current app is a strong deal-evaluation front end with no back office. It is a React and Vite single-page app that keeps everything in the browser's localStorage, with JSON backup and restore.

| Area | What exists today | Gap |
| --- | --- | --- |
| Deal evaluation | Buy-box ranking, listing paste-import, BRR cash waterfall, SDLT/LBTT/LTT, refinance, value-add options, company vs personal cashflow with Section 24, offer packs | Rents and ARVs are typed by hand |
| Market evidence | Land Registry street evidence, postcodes.io, planning data, Area finder (called from the browser) | No rental comps, EPC or listings feed |
| Pipeline | Deal stages up to Refinanced | Nothing after Refinanced: no portfolio, tenancies or compliance |
| Contacts | None | No CRM for agents, vendors, brokers, trades, tenants or partners |
| Finance | Forecasts only | No actuals, ledger, per-company accounts or MTD |
| Platform | Browser only | No server, sync, multi-device, hosting or background jobs |

The calculation engine (stamp duty, waterfall, refinance, tax) is the most valuable part to keep. It should move into a shared package that both the UI and the server jobs use, so a deal scored overnight gives the same answer as one scored on screen.

## Working with a letting agent

All properties are currently fully managed by a letting agent, so the system oversees the agent instead of running tenancies itself. The agent handles tenants, rent collection, maintenance, deposits and most certificates. You remain legally responsible for safety and for registering on the new landlord database, and you are paid net of fees in lump sums, so the useful work shifts to checking and reconciling.

| Area | With self-management | With a letting agent |
| --- | --- | --- |
| Rent | Match each tenant payment from the bank feed | Parse the agent's monthly statement (PDF or CSV) into per-property rent, fees and repairs, then reconcile against the lump sum in FreeAgent |
| Maintenance | Tickets, contractors, chasing | Log every repair on the statement against the property; flag spends over your approval limit or repeats on the same item |
| Compliance | Book engineers | Hold your own register of every certificate, ask the agent for copies before expiry, and escalate if one is missing |
| Tenancies | Agreements, referencing, deposits, rent reviews | Record tenancy dates, rent and deposit scheme from the agent's paperwork; check that rent reviews happen |
| Agent performance | Not applicable | Scorecard per property: fees as % of rent, void days, arrears, repair spend, response times |
| Tools dropped | DocuSeal for tenancies, tenant messaging, maintenance inbox | Not needed while the agent manages |

A useful side effect: the scorecard shows exactly what full management costs per property each year. That gives you the numbers to decide, property by property, whether to stay fully managed, move to let-only, or self-manage later. The same database then supports either choice.

Worth asking the agent: which software they run (for example Alto, Reapit, Arthur or PayProp), and whether it offers a landlord portal with CSV exports or statement emails. A CSV export removes the need to parse PDFs.

## Ownership structures

Ownership is modelled in two layers. People hold shares in **owning entities**, and every property, loan, transaction and decision belongs to exactly one entity. A joint personal holding is an entity just like a company, so a 95/5 joint purchase and a 50/50 company sit side by side without being mixed up.

*Diagram: Every property belongs to one owning entity; people hold shares in entities (ownership model · people, owning entities, properties)*

Shares are dated, so a later transfer into a company or a change in split keeps earlier years correct.

### Three ways to look at the same data

| View | Answers | Used for |
| --- | --- | --- |
| Entity | Company B's rent, costs, profit, cash, loans and corporation tax; joint holding A's income and costs | Company accounts, refinancing, deciding what each entity buys next |
| Person | Your 5% of A plus what company B paid you (salary, dividends, loan repayments); the same for your spouse | Self Assessment, each person's MTD threshold, personal tax band |
| Household | Everything combined by economic share | Net worth, overall strategy, total exposure |

Company profit stays in the company view until it is actually paid out, so the person view never counts money you cannot spend.

### Guardrails against confusion

- An entity switcher sits at the top of every screen, with a colour per entity. The combined "Household" view is read-only; entering anything requires picking an entity first.
- Every ledger line, loan and valuation must carry both an entity and a property, and the app refuses a property that the entity does not own on that date.
- Each entity maps to its own FreeAgent account and bank accounts, and letting agent statements are split by property and then routed to the owning entity.
- Each entity has its own buy box, cash reserve and lender list, so decisions are made per entity.
- The deal evaluator gains a "Which entity should buy?" comparison. It extends the existing company vs personal cashflow to compare buying in your name, your spouse's, jointly, or in a company, using each person's tax band.
- Companies get the extra records they need: director's loan account, dividends declared, and corporation tax.

### Tax rules the model must respect

- For a married couple, income from jointly owned property is taxed 50/50 by default. The 95/5 split only applies for income tax if you both sign a [Form 17 declaration](https://www.gov.uk/hmrc-internal-manuals/trusts-settlements-and-estates-manual/tsem9842) that matches your real beneficial interests. It must reach HMRC [within 60 days and cannot be backdated](https://litrg.org.uk/savings-property/property-income/joint-income-property). The app records whether one is in place and uses 50/50 until it is.
- Each person's MTD threshold counts only their own share of property income, and company income is outside MTD for Income Tax.
- These are the general rules; your accountant should confirm how they apply to each holding.

## Configurable by design

Every list, stage, field, rule and threshold in the app is data you edit in Settings, not code. That is built once in Phase 0, so every later module inherits it.

| What you configure | Examples |
| --- | --- |
| Pipelines and stages | Deal stages, project stages, which stages exist per entity |
| Templates | Project task lists, checklists, email and letter templates |
| Custom fields | Extra fields on any record (property, contact, deal, project, tenancy), with type, required flag and where they show |
| Lists | Contact types, tags, trades, cost categories and their FreeAgent mapping |
| Rules and automations | Trigger, condition, action, and whether it needs your approval |
| Thresholds | Repair approval limit, agreed letting fee, follow-up intervals, buy-box weights per entity |
| Rates and tables | SDLT/LBTT/LTT bands, lender criteria, compliance intervals, each with an effective date |
| Views | Saved filters, columns, boards and dashboards |

Two safeguards keep that flexibility from causing confusion. Templates are versioned, and a running project keeps the version it started with, so editing a template never rewrites live work. The whole configuration exports and imports as one JSON file, so you can back it up or try changes safely.

## CRM

The CRM is built around deals and properties rather than a sales funnel. Every contact is linked to the deals, projects and properties they touch, with a role on each.

| Feature | What it does |
| --- | --- |
| Contacts and organisations | People linked to firms (an estate agent and their branch, a solicitor and their practice); types are configurable |
| Roles on records | The same person can be vendor's agent on one deal and letting agent on another property |
| Automatic activity log | Emails matched by address from Gmail; quick-add notes and calls from your phone; each one shown on the contact, deal and property |
| Follow-ups and cadences | Tasks with due dates, plus rules such as "check in with each agent in my target areas every 14 days"; Hermes drafts the message |
| Source attribution | Which agent, sourcer or campaign each lead came from, and how many became offers, purchases and profit |
| Agent relationship score | Leads sent, response time, offers accepted, deals completed |
| Trades directory | Trade, area, day rate, insurance and certificate expiry, jobs done, quote vs final cost, quality rating |
| Professional team | Solicitors, brokers, surveyors, accountant, letting agent, with average turnaround times from past projects |
| Partners and investors | JV partners and private lenders with capital committed, terms and returns, linked to the owning entity |
| Templates | Offer emails, chasers and instructions, with merge fields from the deal or property |
| Data hygiene | Duplicate detection and merge, tags, saved views, and a retention setting so old personal data can be removed |

## Project management: purchase to let

Each acquisition becomes a project that runs from accepted offer to stabilised, refinanced and let. It is created from a template you edit, and it carries the budget from the BRR appraisal so the plan and the numbers stay connected.

The default template below is a starting point; you can rename, add, remove or reorder anything.

| Stage | Typical tasks | Linked contacts | Done when |
| --- | --- | --- | --- |
| Offer accepted | Memorandum of sale, instruct solicitor and broker, choose owning entity | Estate agent, solicitor, broker | Solicitor instructed |
| Conveyancing and finance | Searches, survey, mortgage offer, enquiries, insurance, exchange, completion | Solicitor, surveyor, lender | Completed |
| Refurb planning | Scope, quotes, schedule of works, budget lock, planning or building control if needed | Builder, trades | Budget and start date fixed |
| Refurb | Strip-out, first fix, second fix, kitchen and bathroom, decoration, snagging with photos | Builder, trades | Snag list closed |
| Compliance and handover | EICR, gas safety, EPC, alarms, inventory; pack to letting agent | Electrician, gas engineer, assessor, letting agent | Certificates filed, agent instructed |
| Let | Marketing, tenant found, move-in | Letting agent | Tenancy started |
| Refinance | Valuation pack with comparables and photos, application, new loan drawn | Broker, lender, valuer | Capital recycled to entity |

What the project module adds:

- **Tasks with relative dates and dependencies:** for example, "EICR 3 days after second fix", so a slip moves everything after it.
- **Board and timeline:** a board across all live projects by stage, and a timeline per project.
- **Budget vs actual:** each cost line from the appraisal, with quotes, invoices, variations and contingency used; invoices arrive from the refurb budget workflow.
- **Cost of delay:** daily holding cost (interest, council tax, insurance, utilities) shown on each project, so a stalled stage has a visible price.
- **Stage alerts:** a flag when a stage runs past its expected length, with a chaser drafted to whoever owns the next step.
- **Documents and photos:** stored against the task they evidence, ready for the refinance valuation pack.
- **Owner per task:** you, a contact, or the letting agent, so the system knows whom to chase.

Project management arrives in Phase 1 alongside the portfolio module, and the full CRM in Phase 3. The configuration engine underneath both is part of Phase 0.

## Recommended tools and data sources

The rule is simple: integrate anything regulated (tax, deposits, referencing, signatures) or anything someone else already collects at scale (market data, bank feeds). Build anything that is specific to how you run deals and properties. The plan is sized to run for under £5 a month: paid services appear only as optional later upgrades, never as dependencies.

### Prospecting and market data

| Need | Recommendation | Cost | Integrate or build |
| --- | --- | --- | --- |
| Sold prices | [HM Land Registry Price Paid](https://propertydata.co.uk/api/land-registry) (already used) | Free | Keep, move calls server-side |
| EPC rating, floor area, heating | [Get energy performance of buildings data](https://get-energy-performance-data.communities.gov.uk/) (GOV.UK API and bulk CSV) | Free | Integrate: floor area for £/sqft, EPC for 2030 risk |
| Planning, conservation areas, Article 4 | planning.data.gov.uk (already used) | Free | Keep |
| Company owners of titles, directors, charges | Companies House API | Free | Integrate: finds tired-landlord and distressed-company leads |
| Portal listings for sale (Rightmove, Zoopla) | Portal email alerts into Gmail, parsed automatically | Free | Build the parser; the portals offer no public API |
| Rent evidence | To-let alerts for your target postcodes, parsed into a rolling comparables table; [ONS Price Index of Private Rents](https://www.ons.gov.uk/economy/inflationandpriceindices/bulletins/privaterentandhousepricesuk/october2026/pdf) for local-authority trend; your own achieved rents | Free | Build: within a few months your own comps database replaces a paid rent API |
| Rents, valuations and sourced lists in one API (optional, later) | [PropertyData API](https://propertydata.co.uk/api/pricing) | £30/mo minimum; no pay-as-you-go, 14-day trial capped at 500 credits | Skip for now; revisit if deal volume justifies it |

### CRM

| Need | Recommendation | Cost | Integrate or build |
| --- | --- | --- | --- |
| Agents, vendors, brokers, lenders, solicitors, trades, JV partners, tenants | Contacts module inside your app | Build cost only | Build: generic CRMs (HubSpot, Twenty) are not property-centric, and every contact here hangs off a deal or property |
| Email logging and follow-ups | Gmail API, read by the agent | Free | Integrate |

### Property management and lettings

| Need | Recommendation | Cost | Integrate or build |
| --- | --- | --- | --- |
| Portfolio register, tenancy facts, compliance dates, agent oversight | Portfolio module inside your app | Build cost only | Build: your letting agent's system is theirs, so you need your own record that survives a change of agent |
| Letting agent statements | Statement emails or the agent's landlord-portal CSV export, parsed per property | Free | Build the parser once the agent's format is known |
| Documents (certificates, statements, invoices, photos) | Google Drive, one folder per property, indexed by the app | Existing | Integrate |
| E-signing (JV agreements, offer letters) | [DocuSeal](https://www.docuseal.com/on-premises), self-hosted, only if needed | Free (open source) | Optional: tenancy signing stays with the agent |
| Self-management tools (referencing, deposits, tenancy e-signing) | Not needed while the agent manages; revisit if you move any property to let-only or self-managed | Not applicable | Later |

### Money, accounting and tax

| Need | Recommendation | Cost | Integrate or build |
| --- | --- | --- | --- |
| Bookkeeping, bank feeds, company accounts | FreeAgent (your current tool), one account per entity | Existing; free with a NatWest, RBS, Ulster Bank or Mettle business account | Integrate: FreeAgent owns bank feeds and reconciliation |
| Reading and writing FreeAgent data | [FreeAgent API](https://dev.freeagent.com/docs/introduction): OAuth 2.0, sandbox, 120 requests a minute; bank transactions and explanations, categories, bills, invoices, attachments, and a [Properties endpoint](https://dev.freeagent.com/docs/properties) | No API charge is listed in FreeAgent's developer docs | Integrate: register an app at dev.freeagent.com |
| MTD for Income Tax (personally held property) | FreeAgent's [landlord MTD support](https://www.freeagent.com/blog/freeagent-landlords-mtd-ready/), with per-property P&L and joint-ownership splits | Existing | Integrate: do not build your own HMRC submission |
| Per-property and per-company yearly P&L, yield, ROCE, refinance tracking | Finance module inside your app | Build cost only | Build: this is your edge, and no landlord tool models BRR capital recycling |

One FreeAgent limit shapes the design: its Properties endpoint only works on the unincorporated-landlord account type. For your companies, tag each transaction to a property with a FreeAgent project or your app's own property tag, and let your app hold the property-level view for every entity.

### Automation and AI

| Need | Recommendation | Cost | Integrate or build |
| --- | --- | --- | --- |
| Schedules, webhooks, connectors | n8n, self-hosted on your LXC | Free (self-hosted) | Integrate |
| Reading emails and documents, drafting, scoring | Hermes, routing routine jobs (parsing, tagging) to its free models and judgement jobs (offer emails, arrears messages) to your existing Claude or OpenAI access | Free tier first; pay-per-token only above it | Integrate: you already run it weekly |
| Phone alerts and approvals | Home Assistant companion app notifications | Existing | Integrate |

GoCardless's free Bank Account Data service, once the default for hobby open-banking projects, [no longer accepts new sign-ups](https://dev.to/johnfrandsen/gocardless-bank-account-data-alternatives-what-to-use-when-signups-are-disabled-326d). FreeAgent's own bank feeds carry the transactions instead, so no separate open-banking service is needed.

## System architecture

The design puts one Postgres database at the centre, with the existing React app as its front end and a small API beside it, all on your LXC. Sources feed in from the top, the automation layer does the work, and anything that leaves the system passes through the approval queue.

*Diagram: One database at the centre; automation feeds it and acts only after your approval (system architecture · sources, automation, core app, outputs)*

Data flows down: sources raise events, n8n and the agent turn them into records in your app, and outputs go out only after approval.

### Technology choices

- **Front end:** keep React, Vite and Tailwind, and make it an installable PWA so it works on your phone at a viewing.
- **API and jobs:** a TypeScript server (for example Fastify with a typed ORM) so the calculation engine is shared code, not a copy.
- **Database:** Postgres, with row history (who changed what, including the agent) on every table.
- **Access:** Tailscale or a Cloudflare Tunnel, no public ports; nightly encrypted backups off the box.
- **Migration:** a one-off import of the current localStorage JSON backup, so nothing you have entered is lost.

### Core data model

Everything hangs off two ideas: an **entity** (you personally, each company or SPV, each joint venture) owns **properties**, and every event or amount is tagged to both. That is what makes per-property and per-company yearly figures fall out automatically.

| Record | Holds | Links to |
| --- | --- | --- |
| Entity | Legal owner: you, each Ltd company, JV; ownership shares; tax regime | Properties, ledger, FreeAgent account |
| Lead and Deal | Listing, source, buy-box score, offer history, BRR model versions, stage | Property, contacts |
| Property and Unit | Address, UPRN, title, nation, EPC, licence, purchase and refinance history | Entity, tenancies, compliance, works |
| Contact | Agents, vendors, brokers, lenders, solicitors, trades, tenants, partners; every email and call | Deals, properties, tickets |
| Tenancy | Tenants, rent, deposit and scheme, start and review dates, documents | Unit, rent ledger |
| Compliance item | Rule, last done, next due, certificate file | Property or unit |
| Works and ticket | Quote, budget, contractor, status, photos, invoice | Property, contact, ledger |
| Ledger line | Amount, date, category, property, entity, FreeAgent reference | Entity, property, tenancy |
| Valuation and loan | Valuations, lender, rate, term, LTV, refinance dates | Property, entity |
| Agent action | What the agent did or proposes, approval status | Any record |

## What gets automated

Each routine job below starts from an event the system can see, and ends either done or waiting for one tap from you. The approval queue is the key design choice: the agent may prepare anything, but nothing that spends money, makes an offer, serves a notice or messages a tenant goes out until you approve it.

| Workflow | Trigger | What runs on its own | Your touch |
| --- | --- | --- | --- |
| New listing triage | Portal alert email, or a saved Companies House or EPC search each morning | Parse listing, de-duplicate by address, pull sold comps, rent estimate, EPC and floor area, run the BRR waterfall, score against the buy box | Read a ranked morning digest; open the top few |
| Offer preparation | You mark a deal "Offer" | Build the offer pack, draft the email to the agent, log it on the agent's contact record | Approve and send |
| Agent and vendor follow-ups | No reply in N days, or a stage stalls | Draft a chaser, schedule a call reminder | Approve |
| Purchase to refinance tracking | Stage changes | Checklist of solicitor, survey, works and valuation steps with due dates; refinance date set from purchase date and lender rules | Update when a milestone lands |
| Works and budget (refurbs you run) | Contractor quote or invoice email | Extract amount and supplier, post against the property's works budget, flag overspend | Approve payments |
| Handover to the letting agent | Property marked "To let" | Pack for the agent: certificates, EPC, inventory, keys checklist; tenancy dates and rent recorded once let | Instruct the agent |
| Letting agent statement | Monthly statement email or portal export | Split into rent, fees and repairs per property; reconcile against the lump sum in FreeAgent; flag missing rent, fee errors and repairs over your limit | Review flagged items |
| Compliance oversight | Nightly date check | Gas safety (yearly), EICR (5-yearly), EPC (now valid 10 years; band C needed by 1 Oct 2030), alarms, licences; ask the agent for the new certificate 30 days before expiry; file it when it arrives | Escalate if the agent misses one |
| Bookkeeping | FreeAgent bank feed | Agent payments explained per property from the parsed statement; receipts matched from email | Review exceptions weekly |
| Quarterly MTD and year end | Calendar | Per-property and per-entity totals prepared, pack sent to your accountant or submitted from FreeAgent | Approve submission |
| Rent review check | Tenancy anniversary | Current rent compared with your to-let comparables; prompt to ask the agent for a review if rent is below market | Instruct the agent |
| Agent scorecard and portfolio reporting | Monthly | Per-property fees, voids, arrears and repair spend; per-property and per-company P&L, yields, LTV, equity, cash available to recycle; lender and investor packs | Read |

What stays manual on purpose: viewings, negotiation, final offers, conversations with your letting agent, and anything a solicitor signs.

## Phased roadmap

The roadmap runs in five phases, and each one is useful the day it ships. Phase 0 is small but unlocks everything else, because background jobs and the agent need a database they can reach.

*Diagram in the live doc. The phases and their done-when gates are written out in docs/ROADMAP.md.*

Portfolio and money come before automated prospecting on purpose. They protect income you already have and feed real costs back into deal appraisals, so the scoring in Phase 3 uses your actual voids, maintenance and finance costs instead of assumptions.

Each phase would be delivered as its own pull requests on the landlord-evaluator repo, with tests for every calculation. Phase 0 started on 14 Dec 2026: see docs/ROADMAP.md for status.

### Where the extended features land

| Feature | What it does | Phase |
| --- | --- | --- |
| Attachments everywhere | Documents and photos on any property, deal, project, contact, loan, policy or ledger line; stored in Drive, indexed by the app, taggable (certificate, invoice, photo, contract) | 0 (built into every record) |
| Access for others | Logins for your spouse, accountant or broker, limited by entity and read or write; full audit log | 0 |
| Continuity and backups | Who can access what if you are unavailable; off-site encrypted backups with a tested restore | 0 |
| Historical data import | Bring in past FreeAgent transactions, agent statements, purchase files and certificates so year one starts complete | 0 |
| Mortgage and loan tracker | Lender, product, rate, fixed-rate end, early repayment charges, LTV; alerts 6, 4 and 2 months before a fix ends | 1 |
| Insurance register | Policies, insurer, renewal date, sum insured vs rebuild cost, claims | 1 |
| Personal guarantees register | Which loans you and your spouse have personally guaranteed, and total exposure | 1 |
| Company admin | Companies House accounts and confirmation statement deadlines, director ID verification, ICO data protection registration | 1 |
| Contacts: core team and trades | Star core team members; tag by trade (Gas Safe engineer, plumber, electrician) for one-click lists | 1 |
| Cashflow forecast and stress test | Twelve months ahead per entity, reserves, and scenarios such as rates +2%, a void or a big repair; director's loan account | 2 |
| Capital vs revenue tagging | Every cost marked capital or revenue, building the capital gains base cost per property | 2 |
| Valuations and net worth | Periodic value updates from sold evidence, equity and release headroom, net worth over time | 2 |
| Lender packs | Portfolio schedule, assets and liabilities, and proof of funds generated on demand | 2 |
| Capital allocation planner | Where recycled cash goes next: which entity, how much deposit, against reserves and goals | 2 |
| Viewing app and refurb estimator | On-site checklist with photos; refurb estimate from your own past quote-vs-actual rates, feeding the appraisal | 3 |
| Vendor outreach lists | Letters to absent owners, probate and expired listings, tracked as leads | 3 |
| Licensing and Article 4 checks | Council licensing schemes and Article 4 areas checked against the buy box | 3 |
| Deal post-mortems | At refinance, forecast vs actual for every line, fed back into appraisal assumptions | 3 |
| Ask your documents | Ask questions of the vault, such as "when does the fix end on property 2?" | 4 |
| Google Calendar sync | Viewings, completions, renewals and deadlines in your calendar | 4 |
| Goals and pace | Portfolio targets (units, equity, income) with progress and pace | 4 |
| Sell vs hold and incorporation analysis | Compare keeping, selling, refinancing or moving a property into a company, after tax | 4 |
| New strategies | HMO, serviced accommodation and commercial as property types with their own compliance rules and templates | Later |

## Costs, risks and decisions

New running costs land at £0 to £5 a month. FreeAgent is already paid for (or free through your bank), the government data APIs are free, and n8n, DocuSeal and Postgres run free on your LXC. The only variable cost is AI tokens above Hermes's free models, held under the cap by sending only judgement jobs (offers, arrears, tenant messages) to Claude or OpenAI. That split is an estimate until listing triage has run for a month; the app should log tokens per job so the cap is visible.

### Risks

- **Regulation keeps moving.** The [Renters' Rights Act roadmap](https://www.gov.uk/government/publications/renters-rights-act-2025-implementation-roadmap/implementing-the-renters-rights-act-2025-our-roadmap-for-reforming-the-private-rented-sector) put tenancy reform live on 1 May 2026, starts the landlord database from late 2026 and expects a mandatory ombudsman in 2028. Keep compliance rules as data (a table of rule, interval, nation, start date), not code, so a change is an edit.
- **Nations differ.** The app already handles LBTT and LTT. Scotland and Wales run different tenancy regimes, so every property needs a nation field that drives its rule set.
- **Portal terms.** Scraping Rightmove or Zoopla breaks their terms. Parsing the alert emails the portals send you avoids that.
- **Personal data.** Tenant details make you a data controller. Hosting on your own LXC is fine, but it needs backups off-site, encryption and access through Tailscale or Cloudflare Tunnel, not open ports.
- **Agent mistakes.** An AI that sends the wrong notice is a legal problem. The approval queue and an audit log of every agent action are not optional.
- **Open banking access.** Free personal routes are disappearing, so depend on FreeAgent's bank feeds rather than a direct aggregator.

### Decisions for you

- [ ] Hosting: self-host Postgres and the API on your LXC. I recommend this, since it is free and you already run LXC and Home Assistant.
- [ ] FreeAgent setup: which entities are separate FreeAgent accounts today, and whether your companies use projects to separate properties.
- [ ] MTD date: your personal gross property income for 2024/25 decides whether you were in from 6 April 2026 (over £50,000) or join in [2027 or 2028](https://www.gov.uk/guidance/get-ready-for-mtd-an-agent-toolkit/understanding-making-tax-digital-for-income-tax). Company-held income is outside MTD for Income Tax, and for jointly owned property only [your share counts](https://www.nrla.org.uk/news/making-tax-digital-joint-ownership).
- [ ] Scope of the agent: which messages it may send without approval (for example, booking a gas engineer you always use).
- [ ] Token cap: the monthly spend at which the agent falls back to free models only.

## Sources

Pages checked on 14 December 2026:

- [FreeAgent API introduction](https://dev.freeagent.com/docs/introduction)
- [FreeAgent API: Properties](https://dev.freeagent.com/docs/properties)
- [FreeAgent: MTD for landlords](https://www.freeagent.com/blog/freeagent-landlords-mtd-ready/)
- [GOV.UK: Understanding Making Tax Digital for Income Tax](https://www.gov.uk/guidance/get-ready-for-mtd-an-agent-toolkit/understanding-making-tax-digital-for-income-tax)
- [NRLA: MTD and joint ownership](https://www.nrla.org.uk/news/making-tax-digital-joint-ownership)
- [GOV.UK: Renters' Rights Act 2025 implementation roadmap](https://www.gov.uk/government/publications/renters-rights-act-2025-implementation-roadmap/implementing-the-renters-rights-act-2025-our-roadmap-for-reforming-the-private-rented-sector)
- [NRLA: EPC C by 2030 and the £10,000 cap](https://www.nrla.org.uk/news/epc-c-government-cuts-landlord-spending-cap)
- [Get energy performance of buildings data (GOV.UK)](https://get-energy-performance-data.communities.gov.uk/)
- [ONS: Private rent and house prices, October 2026](https://www.ons.gov.uk/economy/inflationandpriceindices/bulletins/privaterentandhousepricesuk/october2026/pdf)
- [PropertyData API pricing](https://propertydata.co.uk/api/pricing)
- [GoCardless Bank Account Data alternatives (dev.to)](https://dev.to/johnfrandsen/gocardless-bank-account-data-alternatives-what-to-use-when-signups-are-disabled-326d)
- [Landlord Studio: UK property management software compared](https://www.landlordstudio.com/uk-blog/best-property-management-software-for-uk-landlords) (vendor-written)
- [August: property sourcing software](https://www.augustapp.com/blog/best-property-sourcing-software) (vendor-written)
- [DocuSeal self-hosted](https://www.docuseal.com/on-premises)
