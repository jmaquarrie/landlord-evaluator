# UI design

Eight screens designed for the property system, with sample data. Build new screens to match
these. PNG renders are in `screens/` so any tool can see them; the `.dc.html` files are the
source of the design canvas.

| Screen | Image | Source | Phase |
| --- | --- | --- | --- |
| Today: entity switcher, approvals, KPIs, compliance, agent statement, deal digest, live projects | [Main.png](screens/Main.png) | `Main.dc.html` | 0 shell, 1–4 content |
| Deals: pipeline board, deal summary, "which entity should buy?" | [Deals.png](screens/Deals.png) | `Deals.dc.html` | 3 |
| Project: purchase-to-let stages, tasks, budget vs actual, team, evidence | [Project.png](screens/Project.png) | `Project.dc.html` | 1 |
| Property: ownership, tenancy, agent scorecard, tabs | [Property.png](screens/Property.png) | `Property.dc.html` | 1 |
| Contacts: HubSpot-style table, column picker, saved views, core team, trades, bulk actions | [Contacts.png](screens/Contacts.png) | `Contacts.dc.html` | 1 |
| Contact: relationship, deals, activity timeline, follow-up | [Contact.png](screens/Contact.png) | `Contact.dc.html` | 3 |
| Settings: template editor with versions, fields, lists, automations and approvals | [Settings.png](screens/Settings.png) | `Settings.dc.html` | 0 |
| Finance: fixed-rate alert, cashflow forecast with stress tests, loans, insurance, capital spend, documents | [Finance.png](screens/Finance.png) | `Finance.dc.html` | 1–2 |

All screens on one canvas: [screens/_overview.png](screens/_overview.png).

## Design tokens

| Token | Value | Use |
| --- | --- | --- |
| Display font | Bricolage Grotesque 600–800 | Page titles, big numbers |
| Body font | Geist 400–700 | Everything else |
| Ink | `#0F1A16` | Sidebar, primary buttons, text |
| Lime accent | `#D4F24A` | Active nav, highlights, approve buttons |
| Teal | `#0B7A5E` | Links, progress, positive values |
| Background | `#F3F2EC` | Page |
| Card | `#FFFFFF`, border `#E7E5DD`, radius 8px (`rounded-lg`, HubSpot-style since 2026-12-15) | Panels |
| Muted text | `#5B6660` | Labels, help text |
| Warning | `#C2410C` / soft `#FFF4E8` | Late, behind plan |
| Danger | `#B91C1C` | Overdue, over budget |
| Entity colours | Joint holding `#7B5CF0`, Company `#2563EB` (editable list `entity_colors`) | Entity dots and chips |

Layout (HubSpot-style, 2026-12-15): flush dark left rail grouped Today/Dashboards, CRM (Deals,
Contacts, Projects, Portfolio), Inbox (Email, Chat, Ask), Money (Finance), Settings at the bottom with the
status card; active item has a lime bar. A white top bar holds the global search (contacts,
properties, deals). Entity switcher top right of each page (one scrolling row on phones). Page titles 24px (20px on phones). Table headers are
11px uppercase. Records (Contact) use three columns: profile and properties left, activity middle,
associations right, with an Actions menu top right and right-click menus on table rows.
Deals default to a Kanban board.

Density (condensed pass, 2026-12-15; mobile first). Use the shared components so this stays consistent:
- Page padding 12px on phones, 24px on desktop. Gaps between cards 12px (`space-y-3 sm:space-y-4`).
- Cards (`Card`) pad 12px on phones, 16px from `sm`. Card title 14px semibold, subtitle one short 12px line.
- Headline figures use `Stat` only (11px uppercase label, 20–24px figure, one-line hint), two per row on phones.
- Buttons 32px high (`md`) or 28px (`sm`), radius 6px; inputs 36px. No pill-shaped buttons or inputs.
- Tabs, filters, chips and stage steps are one row that scrolls sideways on phones (`no-scrollbar`), never a wrapped block.
- Tables (`Table`) don't wrap cells and scroll sideways on phones; long text columns set `wrap`.
- Phone header is 48px: menu, logo, search. **Ask 🤖** is a chat bubble at the bottom right of every page.

One bar per page (UI pass, 2026-12-21):
- The section bar carries the title, tabs, (i) hint, page buttons and one settings gear. `PageHeader` puts `info` and `actions` there when its title matches the section or tab, so pages don't add a second header row. Records keep their own header; their back link shows on phones only (the breadcrumb does it on desktop).
- Explanations go in an (i) hint (`info` on `Card`, `PageHeader`, `TableHeader`, `Field`, `Toggle`, or `<Info>`). `subtitle` is for facts that change, such as counts and dates. Keep warnings and anything needed to act on screen.
- Filter rows use `Chip`, view switches use `Segmented`, headline figures use `Stat`.
- Long settings pages wrap their cards in `FoldingCards`, which folds each card and adds a search.
- `useLoad` keeps the old data while it reloads. Never show a full-page loader over data already on screen, and don't remount a list when a record opens (`KEEP_MOUNTED` in `App.jsx`).
- Dates use `dayMonth`, never raw ISO dates.

Charts: money in `#0B7A5E` (teal), costs/outgoings `#C2410C`; this pair passes the colour-blind
checks (validated 2026-12-15). Bars have 4px rounded tops, a legend, and a tooltip; no dual axes.

## The `.dc.html` format

Each file is one artboard of a design canvas: HTML with inline styles inside `<x-dc>`, a
`<helmet>` for fonts and CSS, and `{{placeholders}}` filled by a small script at the end of the
file from sample data. They need the canvas runtime (`support.js`) to fill placeholders, so open
the PNGs to see them rendered; read the HTML for exact spacing, colours and copy.
`canvas.json` gives each artboard's position and size.

The live, editable canvas is in the owner's Claude account (owner access only).
