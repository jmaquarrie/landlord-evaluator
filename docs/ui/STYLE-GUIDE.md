# Style guide

How every NectarOS screen looks and reads. Follow this for anything new. If it doesn't cover
something, copy the nearest existing screen, then add the rule here.

- Shared controls: `src/components/ui.jsx`, `src/os/components.jsx`, `src/os/components/ObjectActions.jsx`.
- ✓ means `src/lib/uiRules.test.js` checks it, so breaking it fails the tests.

## Principles

1. **One obvious next step.** One orange button per header, dialog or card. Everything else is quieter.
2. **Same thing, same place, same word.** A person who knows one screen knows them all.
3. **Show what matters, fold the rest.** Explanations go behind (i). Detail opens in place.
4. **Colour means something.** Orange is "act or go". Green, amber and red are only for status.
5. **Phone first.** The same order everywhere; rows wrap or scroll sideways, nothing disappears.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `brand-bright` | `#FF7A59` | Main buttons, logo, active item on the dark sidebar. Dark text only: white on it is 2.6:1 |
| `brand` | `#C2410C` | Links, selected tab, focus ring, progress. 5.2:1 on white |
| `brand-soft` | `#FFF0EA` | Behind a selected chip or row |
| `ink` | `#11161C` | Text, sidebar |
| `muted` | `#64707D` | Labels, help text |
| `line` | `#E6EAF0` | Borders |
| `paper` | `#F7F8FA` | Page background, hover |
| emerald | 600–800, soft 50 | Good: done, on target, money in, OK. Never orange |
| amber | 700–900, soft 50 | Look at this: late, an issue, waiting for you |
| rose | 600–800, soft 50 | Bad or permanent: overdue, over budget, Delete |

Never show a state by colour alone; say it in words too. Entity colours come from the `entity_colors` list.

## Type and headings

Bricolage Grotesque (`font-display`) for names and big figures, Geist for everything else.
Always use `Heading` ✓ (or a component that has one: `PageHeader`, `Card`, `TableHeader`, `Modal`).

| Size | For | Example |
| --- | --- | --- |
| `page` | The page or record name. One a page | 12 Sample Street |
| `title` | A dialog, the item open in a panel, a group of cards | New task |
| `section` | A card, or a part of one | Repair progress |
| `label` | Small capitals over a short list or figure | ACTION ITEMS |

Stage badges on boards and printed pages are the only exceptions.

## Page headers

- **List pages** use the section bar: section name, tabs, (i), page buttons, settings icon. Pass
  `info` and `actions` to `PageHeader` and it puts them there. Don't add a second header row.
- **Record pages** have their own header: name, one line of facts, then on the right, in this order:
  status and owner chips, view switch, other buttons, Actions menu, main button ✓.
- `BackLink` sits above the name and says the list ("Contacts"), not "Back".
- `subtitle` is for facts that change, such as counts and dates. Explanations go in `info`.

## Buttons

| Need | Use | Look |
| --- | --- | --- |
| The main action | `Button variant="primary"` | Orange, dark text |
| Any other action | `Button` | White, grey border |
| A quiet action beside others | `Button variant="ghost"` | No border |
| Delete, or hard to undo | `Button variant="danger"` | Red text |
| Confirming a delete | `dangerSolid`, in `useConfirm` only | Red |
| On a dark bar, such as rows selected | `Button variant="inverse"` | See-through white |
| Goes somewhere | `Button href` | A real link that looks the same |
| Small action in text, a card or a row | `TextButton` | Orange text |
| Icon only | `IconButton icon label` ✓ | Grey icon. `boxed` beside boxed buttons |
| Pick a filter or an answer | `Chip` | Soft colour when on. `tone` if the answer means good or bad |
| Switch the view | `Segmented` | White when on. List, Board, Calendar, Gantt, in that order |
| Move between parts of a page | `Tabs` ✓ | Orange underline |
| On or off | `Toggle` | Orange when on |

- **Size is set for you:** small in the section bar and card headers, normal in record headers and
  dialogs. Pass `size="sm"` only inside a card, row or toolbar.
- `className` on a control is for spacing. Never its size, colour or corners ✓.
- A plain `<button>` is only for pressing a whole card or row ✓.
- **Dialogs:** Delete far left, then Cancel, then the main button ✓.
- **Decisions** are the one exception: Approve, then Reject, on every card. Habit must not press the
  wrong one.
- "New" in the top bar is on every page, so it is white.

## Menus

- One dropdown ✓: `ActionsMenu`, or `ObjectActions` around buttons. `useContextMenu` for right-click.
- "Actions" with a chevron on a record. ⋯ on a row or column. + to add to a row.
- Everyday actions first, a line, then Delete last in red.
- Can't be used now: grey. Not allowed for this person: hidden.
- One extra action is a button, not a menu.

## Things that open in place

- `Caret` points right when closed and down when open ✓. `<details>` gets the same arrow by itself.
- Long settings pages wrap their cards in `FoldingCards`, which adds a search.

## Words

- UK English, plain words, sentence case ✓. Names keep their capitals (FreeAgent, Google Drive).
- Buttons start with a verb, three words or fewer where possible.

| Say | For | Not |
| --- | --- | --- |
| New | Making a record: New deal | Create, + |
| Add | Putting something in the open record: Add task | New |
| Create | Only the last button of the dialog that makes it | |
| Edit, Save, Cancel | Changing a record, keeping it, dropping it | Modify, Update, Discard |
| Close | Leaving something with nothing to save | Done, Exit |
| Remove | Taking off a list, unlinking | Delete |
| Archive | Putting away, to bring back any time | Hide |
| Delete | Getting rid of a record. Always asks first, and says whether it can be restored | Remove |
| Duplicate | Copying a record | Clone, Copy |

- No +, → or ▾ in a label ✓. ↗ only on a link that opens a new tab ✓.
- While busy, the button is off and says so: "Saving…". Use … for nothing else on a button.
- Errors say what happened and what to do. Empty lists say what goes there and offer the first step.
- Dates use `dayMonth` (22 Dec). Never raw ISO dates. Missing values are "—".

## Links

Orange. Underlined inside a sentence; on their own, underlined on hover.

## Layout

- Page padding 12px on phones, 24px on desktop. 12–16px between cards.
- `Card` for panels, `Table` for tables, `Stat` for headline figures (two across on phones).
- Tabs, chips and stages are one row that scrolls sideways on phones. Tables scroll, cells don't wrap.
- Loading: `useLoad` keeps the old data on screen. No full-page loader over data already showing.
- New page: add it to `src/lib/destinations.js`, which feeds the sidebar, phone menu, bottom bar and tabs.

## Charts

- Money in `#0B7A5E`, costs `#C2410C`. Other series use `REPORT_PALETTE` in order; both are checked
  for colour blindness. One hue from light to dark for low to high.
- Two or more series need a legend. Every chart has a tooltip. Never two y-axes.

## Before you finish a screen

1. One orange button in each header, dialog and card, and it is last?
2. Every heading, button, menu and tab from the shared set?
3. Labels start with a verb and use the words above?
4. Good news green, not orange?
5. Works at 390px wide with no sideways page scroll?
6. `npx vitest run src/lib/uiRules.test.js` passes?
