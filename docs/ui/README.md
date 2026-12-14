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
| Card | `#FFFFFF`, border `#E7E5DD`, radius 18–20px | Panels |
| Muted text | `#5B6660` | Labels, help text |
| Warning | `#C2410C` / soft `#FFF4E8` | Late, behind plan |
| Danger | `#B91C1C` | Overdue, over budget |
| Entity colours | Joint holding `#7B5CF0`, Company `#2563EB` (editable list `entity_colors`) | Entity dots and chips |

Layout: fixed dark sidebar (Today, Deals, Projects, Portfolio, Contacts, Finance, Settings) with
an agent status card at the bottom; entity switcher (Household / each entity) top right on every
page; cards on a warm off-white background.

## The `.dc.html` format

Each file is one artboard of a design canvas: HTML with inline styles inside `<x-dc>`, a
`<helmet>` for fonts and CSS, and `{{placeholders}}` filled by a small script at the end of the
file from sample data. They need the canvas runtime (`support.js`) to fill placeholders, so open
the PNGs to see them rendered; read the HTML for exact spacing, colours and copy.
`canvas.json` gives each artboard's position and size.

The live, editable canvas is in the owner's Claude account (owner access only).
