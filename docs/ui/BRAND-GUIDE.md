# NectarOS Brand Guidelines & UX Style

This document defines the brand identity, visual language, and UX standards for **NectarOS**.
Pair it with [STYLE-GUIDE.md](./STYLE-GUIDE.md) (component rules enforced by `src/lib/uiRules.test.js`).

---

## 1. Brand identity & personality

NectarOS is a calm, sharp operating system for UK property investors and landlords. It turns complex property, finance, compliance, and communications data into one clear next action.

**Four brand traits:**
- **Calm, never noisy:** 90% neutral workspace, 8% semantic status, 2% brand accent.
- **Sharp & numeric:** Real figures first (`tabular-nums`), zero invented numbers, UK conventions (`£`, `DD/MM/YYYY`).
- **Owner-in-control:** Automations propose; the owner approves. Destructive or external actions always feel deliberate.
- **Phone-first parity:** Every desktop workflow works cleanly on mobile without hiding critical actions.

---

## 2. Logo & mark usage

- **Mark:** Honeycomb building with doorway on a dark square (`#000000` background, `#FFFFFF` roof, `#C9C9CE` front face, `#6A6A71` side face, no outer stroke).
- **Invariance:** The logo keeps its exact monochrome architectural colours across all user colour schemes (`Clean`, `Classic`, `Plum`) and in both light and dark modes.
- **Clearspace:** Maintain at least `25%` of the mark's width as clearspace on all sides. Never stretch, recolour, or add drop shadows to the mark.
- **Small sizes (`<= 32px`):** Use the enlarged-mark variant (`favicon.svg` / sidebar mark) so the doorway and facets stay crisp.

---

## 3. Colour system & hierarchy

Always use semantic tokens from `src/lib/themeColours.js` and `tailwind.config.js`. Never hardcode hex values or raw Tailwind palette shades (`bg-emerald-50`, `text-rose-700`) in new code.

### Workspace & brand tokens
| Role | Token | Intent |
| --- | --- | --- |
| Primary canvas & cards | `surface` | Clean white (`#FFFFFF`) / deep charcoal (`#15171A`) |
| Floating layers | `elevated` | Modals, popovers, drawers, toasts |
| Subtle fill / hover | `paper` | Row hover, quiet pills, inset panels |
| Dividers & borders | `line` / `edge` | `line` between sections; `edge` around interactive controls |
| Primary & secondary text | `ink` / `muted` | High-contrast body (`ink`) and labels/help (`muted`) |
| Primary action button | Soft muted fill (`paper` / `edge` border, `ink` text) | Calm, understated buttons—never loud bright orange |
| Brand accent / focus | `brand` / `brand-soft` | Focus rings, active selection bar, subtle AI/status accents |

### Semantic status tokens
Use these tokens instead of raw `emerald`, `amber`, `rose`, or `sky` classes:
| Meaning | Solid fill | Soft fill | Readable text |
| --- | --- | --- | --- |
| Good / Done / Paid | `bg-status-good` | `bg-status-good-soft` | `text-status-good-ink` |
| Warning / Due / Waiting | `bg-status-warn` | `bg-status-warn-soft` | `text-status-warn-ink` |
| Danger / Overdue / Delete | `bg-status-bad` | `bg-status-bad-soft` | `text-status-bad-ink` |
| Info / Scheduled / AI note | `bg-status-info` | `bg-status-info-soft` | `text-status-info-ink` |

**Rule:** Never communicate status by colour alone—always pair colour with a plain-English label or icon.

---

## 4. UI interface & page styles

Every screen in NectarOS follows one of four canonical page layouts inside the shared App Shell (collapsible left sidebar + single-row `PageBar` + `surface` canvas):

1. **Today & Dashboards:** 2-column responsive card grid (`TodayGrid`) with consistent `44px` (`py-2.5`) list rows across `Requires your attention`, `Calendar`, and `Business briefing`.
2. **List & Table Pages:** `PageHeader` (title + quiet muted actions) → `ListBar` (filters, sort, layout switch) → `ListFrame` / `DataTable` (right-click header menu for sort, hide, add field).
3. **Record Detail Pages (`RecordPage`):** Left metadata & quick-actions panel + right single-row tabbed workspace where the first tab always opens with the `Answer` hero figure.
4. **Inbox & Comms (`Email`, `WhatsApp`, `Calls`):** Sticky `InboxBar` on scroll + split list/thread view with full-row selected tint (`brand-soft` + left accent bar) and docked composer/AI summary.

---

## 5. AI & Property Maestro visual contract

AI features should feel **helpful and distinct**, never gimmicky or intrusive:
- **In-workspace AI (summaries, drafts, next steps):** Use a quiet `bg-paper/70 border border-edge` container with a single `sparkle` glyph in `text-brand`. Never use rainbow gradients or glowing borders inside standard business tables or forms.
- **Property Maestro (voice & live assistant):** Uses the dedicated dark studio aesthetic (`night` modal with smooth dark backdrop fade-in, frosted 3D architectural bust, and calm waveform) so speaking with Maestro feels like stepping into a focused briefing room.
- **Attribution:** Always label AI-generated content clearly (`Thread summary`, `Suggested reply`, `AI draft`) and let the owner edit or reject before anything leaves the app.

---

## 5. Typography, spacing & density

- **Fonts:** `Geist` for UI and body; `font-display` for page/record titles and headline figures. Maximum weight is `600` (`font-semibold`)—hierarchy comes from size and whitespace, not heavy bolding.
- **Type scale (strictly 6 sizes):** `text-2xs` (11px), `text-xs` (12px), `text-sm` (13.5px default), `text-base` (16px headings), `text-xl` (20px stats), `text-4xl` (36px hero `Answer`). Never use arbitrary `text-[...px]` sizes.
- **Control heights:** `h-9` (`36px`) desktop / `min-h-[40px]` mobile.
- **Row heights:** `min-h-[44px]` with `py-2.5` standard across Today, Inbox, and data tables so every list shares one vertical rhythm.
- **Radii:** Cards & modals `rounded-xl`, controls & buttons `rounded-lg`, tags & badges `rounded-md`.

---

## 6. UX interaction decision matrix

| Pattern | When to use | Standard component |
| --- | --- | --- |
| **Inline edit** | Single field or quick status/stage change on a record | `InlineRow`, `Select`, `Segmented` |
| **Slide-over / docked panel** | Inspecting a record or chatting with AI without losing list context | Docked panel / `RecordPage` |
| **Modal (`FormModal`)** | Creating a new record or multi-field action with clear Save/Cancel | `FormModal` (one primary button, bottom-right) |
| **Loading state** | Initial page or table load | `SkeletonStats`, `SkeletonTable`, `SkeletonList` (avoid bare spinners for full pages) |
| **Mutation feedback** | Background save or quick action | `toastSaved` / subtle inline confirmation; `ErrorNotice` on failure |
| **Destructive action** | Permanent delete, cancel, or irreversible external send | `confirmDialog({ danger: true })` with plain-English consequence |
| **Empty state** | A list or tab has zero items | `EmptyState` (short title + 1-sentence explanation + 1 clear next action) |

---

## 7. Voice, tone & copy

- **Language:** UK English (`organise`, `customise`, `colour`, `cheque`, `£`, `DD/MM/YYYY`).
- **Sentence case** on all headings, tabs, buttons, and menu items (`New entity`, `Send later`, `Move to To do`).
- **No decorative symbols in labels:** Never put `+`, `→`, `←`, or `✓` inside button text—use `<Glyph name="..." />` where an icon helps.
- **Approved verb vocabulary:**
  - Navigate to detail: `Open`
  - Persist changes: `Save`
  - Remove from active inbox: `Archive`
  - Permanent deletion: `Delete`
  - Defer action: `Send later` / `Schedule`
  - Undo / close without saving: `Cancel`

---

## 8. Interactive states & motion

| State | Standard styling |
| --- | --- |
| **Hover** | Subtle fill shift (`hover:bg-paper` on rows/buttons, `hover:border-brand/50` on primary) |
| **Focus** | Visible keyboard ring (`focus-visible:ring-2 focus-visible:ring-brand/40`) |
| **Selected** | Full-row `bg-brand-soft/45` with a `2px` left `brand` accent bar |
| **Disabled** | `opacity-50 pointer-events-none` (never remove the control silently) |
| **Error** | Inline `ErrorNotice` at the top of the form or card with plain-English recovery |

**Motion timings:** `150ms` for controls, popovers, and desktop modals; `180ms` for mobile bottom sheets; `1.4s` for Property Maestro's dark studio backdrop fade-in. Always honour `prefers-reduced-motion`.

---

## 9. Iconography & avatars

- **Icons:** Single stroke weight (`1.75`), two sizes (`14px` inside buttons/rows, `16px` in headers), always via `<Glyph name="..." />`.
- **Colour vs monochrome:** Primary record types use `RecordTile`; Settings stays monochrome (`text-menu-ink/75`); mobile menu icons keep their full colour.
- **Avatars & entities:** People fall back to initials on a soft neutral tile; owning entities use their assigned `EntityDot` colour.

---

## 10. Data formatting & missing values

- **Currency:** `£1,250` for headline figures, `£1,250.00` for ledger/invoice lines. Always `tabular-nums` and right-aligned in tables.
- **Dates & times:** UK format (`2 Jan 2027`, `14:30`, `DD/MM/YYYY`). Never US `MM/DD`.
- **Missing values:** Always `—` (em-dash). Never show `N/A`, `null`, `undefined`, or `£0` when data is unknown.

---

## 11. Forms, validation & keyboard contract

- **Field anatomy:** Label above input, helper text behind `(i)` or beneath; never use `*` or `(optional)`—state what is still needed beside **Save**.
- **Shortcuts:** `Esc` closes modals/menus, `⌘K` / `/` opens global search, `⌘Enter` submits forms.

---

## 12. Responsive & mobile parity

- Minimum `44px` tap targets on mobile (`min-h-[44px]`).
- Sticky `InboxBar` on scroll across Email, WhatsApp, and Calls.
- Wide tables collapse cleanly to phone cards via `ListTable`, with safe-area bottom padding.

---

## 13. Menus, sub-menus & button placement

### Three-level navigation hierarchy
| Level | Surface | Styling & rules |
| --- | --- | --- |
| **1. Menu** | Left sidebar / Mobile drawer | `bg-menu`, `text-menu-ink`, active `bg-menu-soft`, `32px` desktop rows (`48px` mobile). Coloured `RecordTile` / tinted icons (Settings stays monochrome). Live count chips right-aligned (`tabular-nums`). |
| **2. Sub-menu** | Single-row `PageBar` tabs or sidebar flyout | **One row of tabs, never two** (at most 6 tabs). Active tab uses `text-ink` + bottom underline; inactive uses `text-muted`. Unused pages wait under **More** until data arrives. |
| **3. Sub-sub-menu** | Collapsible `Sections` or `Segmented` control | Never stack a second tab bar. Use `Sections` (open-in-place rows with `main` first) for sub-areas, and `Segmented` (`List` / `Table` / `Map` / `Board`) only for switching views of the same data. |

### Button placement contract (left-to-right)
- **Page header (`PageHeader`):** `Refresh` icon → `ActionsMenu` (`…`) → quiet secondary button → **one** soft-muted primary action button last (far right).
- **Modals (`FormModal`):** Missing-fields hint on left → `Cancel` → **one** soft-muted primary `Save` button far right.
- **Cards & list toolbars (`ListBar`):** Filters & search on the left → count & view switch in the middle → quiet actions on the right.
- **Inbox & composers:** Primary action (`Send` + clock `Send later`) first on left → quiet secondary actions (`Save draft`, `Archive`) → `Delete` (`danger`) last.


