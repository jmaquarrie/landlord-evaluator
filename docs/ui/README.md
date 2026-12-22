# UI design

Eight screens designed for the property system, with sample data. PNG renders are in `screens/` so any tool can see them; the `.dc.html` files are the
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

**The current rules are in [STYLE-GUIDE.md](STYLE-GUIDE.md)**: colour, headings, buttons, menus, words
and layout. The screens above are the original mock-ups. Use them for what goes on a screen; where
they differ from the guide (they show the old green, and an older sidebar), the guide wins.

## The `.dc.html` format

Each file is one artboard of a design canvas: HTML with inline styles inside `<x-dc>`, a
`<helmet>` for fonts and CSS, and `{{placeholders}}` filled by a small script at the end of the
file from sample data. They need the canvas runtime (`support.js`) to fill placeholders, so open
the PNGs to see them rendered; read the HTML for exact spacing, colours and copy.
`canvas.json` gives each artboard's position and size.

The live, editable canvas is in the owner's Claude account (owner access only).
