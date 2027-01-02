# Style guide

How every NectarOS screen looks and reads. Follow this for anything new. If it doesn't cover
something, copy the nearest existing screen, then add the rule here.

- Brand identity, AI visual contract & UX decision matrix: `docs/ui/BRAND-GUIDE.md`.
- Shared controls: `src/components/ui.jsx`, `src/os/components.jsx`, `src/os/components/ObjectActions.jsx`.
- ✓ means `src/lib/uiRules.test.js` checks it, so breaking it fails the tests.

## Principles

1. **One obvious next step.** One orange button per header, dialog or card. Everything else is quieter.
2. **Same thing, same place, same word.** A person who knows one screen knows them all.
3. **Show what matters, fold the rest.** Explanations go behind (i). Detail opens in place.
4. **Colour means something.** Orange is "act or go". Green, amber and red are only for status.
5. **Phone first.** The same order everywhere; rows wrap or scroll sideways, nothing disappears.

## Colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `brand-bright` | `#FF7A59` | same | Main buttons. Text on it is always `onbright` `#1B1D21`: white is 2.6:1 |
| `brand` | `#C2410C` | `#FF7A59` | Text on a `brand` fill is `text-surface`. Focus ring, progress, a figure to act on. Not links or tabs: those are ink. 5.2:1 on white |
| `brand-soft` | `#FFF0EA` | `#3A2019` | Behind a selected chip or row |
| `ink` | `#1B1D21` | `#EEEFF1` | Text |
| `surface` | `#FFFFFF` | `#15171A` | The page itself, cards, fields, menus. Never `bg-white` ✓ |
| `elevated` | `#FFFFFF` | `#1C1F23` | Floating dialogs, popovers, drawers, toasts |
| `solid` | `#1B1D21` | `#3A3E46` | Dark boxes with white text: tooltips, your own messages. Never `bg-ink` ✓ |
| `menu`, `menu-soft`, `menu-ink`, `menu-key` | `#FAFAFB`, `#ECEDF0` | `#101214`, `#212429` | The sidebar and phone header only. Text there is `menu-ink`, never white: the menu can be light or dark |
| `muted` | `#626771` | `#9A9FA8` | Labels, help text |
| `line` | `#ECEDF0` | `#272A2F` | Lines between things, round a card |
| `edge` | `#DADDE2` | `#383C43` | Round a button or a field |
| `paper` | `#F5F6F7` | `#212429` | Hover, the chosen row, a quiet tag. Not the page background |
| emerald | text 700–800, fill 600, soft 50 | swaps | Good: done, on target, money in, OK. Never orange |
| amber | text 700–900, fill 500, soft 50 | swaps | Look at this: late, an issue, waiting for you |
| rose | text 700–800, fill 600, soft 50 | swaps | Bad or permanent: overdue, over budget, Delete |

Dark mode swaps the values in `src/lib/themeColours.js`, so name a colour once and never write a dark version.
For status hues the ends swap (50 with 950, 700 with 300) and 400–600 stay, so text is never 400–600. White
text goes on rose or indigo 600 only: on emerald, sky or amber it is too faint to read, so labels there are a soft
fill (50 or 100) with 700–900 text ✓. Charts take their colours from `src/lib/chartColours.js`. Printed pages are always
light. The plan drawing, map markers and photos keep their own colours.

Those are the defaults. Settings › Appearance can change light or dark, the key colour, the menu colour, the font, the
text size, the page background and the pattern over it, so use the tokens, never a hex value, and add choices only in `src/lib/appearance.js`, where a
test checks each one is readable. In CSS that cannot use a class, write `rgb(var(--brand))`. Chart colours
stay fixed: there orange means money out.

Patterns are drawn in `src/components/backgroundScenes.js` and listed in `PATTERNS`. Lines are thin and faint; filled
areas stay under the strength given in `PATTERNS`, and in light mode help text goes a little darker while one is on.

Colour schemes (`SCHEMES` in the same file) set the key and menu colours together: Clean (orange, a menu that matches the page, the default), Classic (orange, ink) and
Plum (plum, plum). The logo is a honeycomb building with a door, on black: the roof white, the front
`#C9C9CE` and the side `#6A6A71`. It keeps those colours in every scheme, and has no outline. `favicon.svg`, the 16 and 32px icons and the menu draw it
larger in the square than `icon.svg`, so it stays clear when small.

Never show a state by colour alone; say it in words too. Entity colours come from the `entity_colors` list.

## Type and headings

Geist for everything, `font-display` for names and big figures so Settings › Appearance can change them. Nothing is heavier than 600.
Always use `Heading` ✓ (or a component that has one: `PageHeader`, `Card`, `TableHeader`, `Modal`).

| Size | For | Example |
| --- | --- | --- |
| `page` | The page or record name. One a page | 12 Sample Street |
| `title` | A dialog, the item open in a panel, a group of cards | New task |
| `section` | A card, or a part of one | Repair progress |
| `label` | Small grey words over a short list or figure. No capitals | Action items |

Stage badges on boards and printed pages are the only exceptions.

Six text sizes and three weights (400, 500, 600) ✓. Never write a size in pixels, and never a different size on a phone.
`text-lg`, `text-2xl` and `font-bold` are not used: a name is `text-base`, a figure `text-xl`.

| Class | Size | For |
| --- | --- | --- |
| `text-2xs` | 11px | Tags, table headers, counts. The smallest allowed |
| `text-xs` | 12px | Field labels, help, column names, quiet links (`TextButton`) |
| `text-sm` | 13.5px | Everything else: words, buttons, fields, tabs, tables |
| `text-base` | 16px | The name of the page, record or popup, through `Heading` |
| `text-xl` | 20px | A figure, through `Stat` |
| `text-4xl` | 36px | The figure in `Answer`, once on a page |

## Finding your way

One main menu, one row of tabs, then the page. ✓ marks what the tests check.

- **A new settings page goes under one of the six headings** in `settingsMenu.js`. Servers, keys and other programs go under Advanced. A new thing to do goes in the search box too (`quickActions` in `App.jsx`).
- **A page nobody has used yet waits under More**, at the end of its tabs and last in its menu, listed like the rest with no heading (F-624): WhatsApp, Calls, Scans, Opportunities and Outreach. It takes its place
  when something arrives and never steps back (`empty` in `sectionNav.js`, `pagesInUse.js` on the server). Search always finds it. A new page that starts empty joins them.
- **Another service is joined up in Settings › Connections**, which says whether each works (`connectionStates.js`). Its set-up stays on its own page. Say Working only when it answered or its last job went through.
- **One row of tabs, never two**, except the names of your dashboards and the three Finance reports, which sit at the top of the page under the bar. A page that only narrows another page's list is a filter or a view of it, not a tab. Contacts says `ownTabs` in `sectionNav.js`: its views are the first menu over the list.
- **The menu has ten items**: Today, Dashboards, Inbox, Portfolio, Deals, Work, Finance, then under More: Contacts, Automations, Data. A new page is a
  tab in one of them. Pages and records you use most are **pinned** with the star beside the name (`src/lib/pinned.js`).
- **The page bar** (`PageBar` in `App.jsx`) is the same everywhere and is one row on a computer: back, the name or where the record sits, the
  star, the tabs, the page's buttons, then the bell at the far right. A record's buttons are there too. On a phone the name is in the top bar with the bell last,
  the tabs are under it, and Menu is the last item at the bottom.

- **At most six tabs on a page ✓, and never two rows of them.** Before adding a tab, ask which tab it
  is part of and add a section there.
- Tabs and sections are listed in one place: `src/lib/pageSections.js` for what is on a page,
  `src/lib/sectionNav.js` for the bar at the top, `src/lib/destinations.js` for the main menu.
- **Sections** (`Sections`) are rows that open in place, with a few words saying what is inside. The part people come for
  is `main` (always showing) or starts open, and comes first. The closed rows sit under it ✓. `pageSections.js` puts them
  in that order, whatever order they are written in.
- A section's id is its address, so any link can open it. Never remove an id ✓: old links, emails and
  calendar entries use them.
- **The same thing has the same name and place on every record** ✓: Messages holds emails, calls and WhatsApp, Files holds files, Notes holds notes.
  Files is after Messages, and the first tab holds the answer.
- **A few full pages that belong together** share one tab. The tab you are on opens a small menu of
  them ("Deals: Pipeline").
- A few words on a list row beat a new page: show the answer there and link to the detail.
- `Segmented` is for seeing the same things another way (list, board), never for moving to other content.

## The answer first

A page about one thing (a deal, a property, a project, a statement) opens with `Answer`: the one figure or word the page
is for, in the biggest type on the screen, with its status in colour **and** in words, and the jobs for it one tap away ✓.

| Part | Rule |
| --- | --- |
| `figure`, `unit` | The answer itself: "£74,500", "30 days behind", "Vacant". 36px, nothing else on the page is as big |
| `tone`, `title` | Green is fine, amber needs a look, red needs doing. `title` says the same in words, never colour alone |
| `body` | One line on why. How it is worked out goes in `info`, behind the (i) |
| `picture` | `LinePicture`, only when a line is quicker than reading: a price against a limit, borrowing against 75%, tasks against time. One mark above the line, one below. Where more is better, such as a return against the one you need, give `goal` instead of `limit`. `says` puts it in a sentence for a screen reader |
| `actions` | The one or two things done next. The rest stay in **Actions** |
| `figures` | The `Stat`s behind the answer, in one row at the foot of the box |

- One answer to a page. With nothing to show yet, the answer is what to do about it ("Connect FreeAgent to see your
  profit"), never empty charts or a row of £0.
- Lists and reports have no single answer. They open with a `FigureRow`: `Stat`s in one box, split by thin lines.
  Never a row of separate boxes ✓.
- A line holds at most seven figures; the eighth starts a new line ✓.
- Today has no count at the top. **Requires your attention** says what needs you, and the bell counts it.
- After a save, delete or move the screen says so: `toastSaved()`, or `showToast` with **Undo** when it can be put back.

Every record (a **property**, **deal**, **contact**, **company**, **project** or **owner**) is a `RecordPage` (`src/os/components/RecordPage.jsx`): on the left its name, buttons, `Details`, people and photo,
which stay beside every tab; on the right the tabs, then six figures, what needs doing, the latest activity, and closed rows for
the rest. A property's six figures are its answer, so it has no `Answer` box; a deal keeps `Answer` above its six. On a phone the
details follow the page, on the first tab only. The buttons, in the top bar on a computer and under the name on a phone, go: the one used most by name, the next few as icons, then Actions.
Tabs have a small picture and, where it helps, how many are waiting ("Repairs 2"). `RecordSummary` puts a few sentences by AI at the top; it is
never the only place something is said, and nothing shows without an AI.

## What shows and what waits

Every page is built the same way, so once you know one you know them all:

1. The answer: what needs doing, or the fact the page is for.
2. The list or record itself.
3. Everything used now and then, out of sight but in the same place each time:
   - page jobs such as Export, Import and Edit columns: the **Actions** menu, top right
   - jobs for one row: that row's ⋯
   - narrowing a list: search always shows, the rest sits behind **Filters** (`FilterBar`), which says how many are set
   - set-up, addresses for other programs and fine tuning: one closed row, `<Card fold title subtitle>` on a page or
     `<Advanced name hint>` inside a card. The hint says what is in there

Ask of each control: would Josh use it most times he opens this page? If not, it waits. Never hide something overdue,
broken or waiting for a decision, and never hide the only way to finish what the page is for.

## Page headers

- Page buttons are always top right, in this order ✓: facts and view switch (`actions`), refresh (`refresh`), Actions (`menu`), then the
  one orange button (`main`). Pass those four to `PageHeader`, which draws them. A menu of one becomes a plain button.

- **List pages** use the section bar: section name, tabs, (i), page buttons, settings icon. Pass
  `info` and `actions` to `PageHeader` and it puts them there. Don't add a second header row.
  On a phone the tabs stay on one line in their box and the page's buttons sit under it, outside the box.
- **Record pages** have their own header: name, one line of facts, then the same buttons on the right, after the
  status and owner chips ✓. **Add note** (`QuickNote`) is one of them on every record, never an open box above the answer.
- On a computer the way back is the path beside the back arrow. On a phone `BackLink` sits above the name and says the list ("Contacts"), not "Back".
- `subtitle` is for facts that change, such as counts and dates. Explanations go in `info`.

## Buttons

| Need | Use | Look |
| --- | --- | --- |
| The one main action of a page or dialog | `PageHeader main`, or `Button variant="primary"` in a dialog or form | Orange, dark text |
| Read again | `PageHeader refresh`, or `RefreshButton` | Always the boxed icon, never a word ✓ |
| Any other action | `Button` | White, grey border |
| Delete, or hard to undo | `Button variant="danger"` | Red text |
| Confirming a delete | `dangerSolid`, in `useConfirm` only | Red |
| On a dark bar, such as rows selected | `Button variant="inverse"` | See-through white |
| Goes somewhere | `Button href` | A real link that looks the same |
| Small action in text, a card or a row | `TextButton` | Dark text, underlined on hover |
| Icon only | `IconButton icon label` ✓ | Grey icon. `boxed` beside boxed buttons |
| Pick a filter or an answer | `Chip` | Soft colour when on. `tone` if the answer means good or bad |
| Switch the view | `Segmented` | White when on. List, Board, Calendar, Gantt, in that order |
| Move between parts of a page | `Tabs` ✓ | Dark underline |
| On or off | `Toggle` | A plain white knob on a grey track: light when off, dark when on. No words in it, and no colour |
| Which dates a finance page covers | `useFinancePeriod` | Year, Quarter or Month, then which one, on the line with the FreeAgent sync (`SyncBar`) |

- **One orange button on a page at rest** ✓. Making something new is the page's `main`. Buttons in card corners and empty lists
  are white ✓, except Save, which is off until something changes where the form allows it.
- **One size** ✓. Everything you press, type in or pick from is 28px tall with 13.5px words and 8px corners, on every page, card, toolbar and
  popup, and 36px on a phone. `CONTROL` in `ui.jsx` sets it. There is no `size` to pass.
- **Same place every time:** a page's buttons top right, a record's too (under its name on a phone), a card's in its top right corner, a popup's at its foot
  on the right, a row's at the end of the row, Save at the bottom right of what it saves.
- `className` on a control is for spacing. Never its size, colour or corners ✓.
- A plain `<button>` is only for pressing a whole card or row ✓.
- **Menus** end the same way everywhere: Ignore, Activity, Delete ✓. `ActionsMenu` sorts them; in
  `RecordRecipe` pass `ignore` and `last`. Every choice has a picture on its left, picked from its words in
  `src/lib/menuIcons.js` ✓. Pass `icon` only when the words pick the wrong one.
- **“New” links** end `?new=<kind>`, and the page opens its form with `useNewLink`. Only such a link
  opens a form: going to a page never does ✓.
- **Keyboard:** a dialog starts in its first box, keeps Tab inside and gives focus back (`useDialogFocus` in
  `src/lib/dialogFocus.js`). A panel you draw yourself uses it too ✓. Anything you press is at least 24px each way.
- **Nothing over the phone's top bar** (Josh's choice). An iPhone colours the strip behind its clock from that bar, so it stays the full width, at the
  very top, in one solid colour, with no blur. The status bar style in `index.html` stays `default`: `black-translucent` brings the fade back.
- **No pinch zoom** on a phone or tablet, on any screen ✓ (Josh's choice). So text has to be readable as it is: nothing under 11px, and
  boxes you type in are 16px on a phone.
- **Dialogs:** Delete far left, then Cancel, then the main button ✓.
- **Today** says each thing once: no figure for something that has its own block, and no links the menu already has.
- **Decisions** are the one exception: Reject, then a button that names the decision (“File it”, “Check email”), on every
  card. It opens the decision’s window. The words come from `decisionVerb` in `src/lib/decisions.js`.
- An open item has at most three buttons on one line on a phone, the last being Actions. Facts you can
  change, such as property and tags, go below, never among the buttons: labelled fields on a computer, one short line with Edit on a phone.
- "New" is the + at the top of the menu, on every page, so it has no colour.

## Form fields

| Need | Use |
| --- | --- |
| A field with a label | `TextInput`, `NumberInput`, `Select`, `TextArea` |
| The same box without a label, such as a search or a table cell | `Input`, `Picker`, `TextBox` with `aria-label` ✓ |
| A name or one big figure you can edit | `size="title"` |
| The one amount a whole window is about, such as the price in Negotiate price | `FigureInput` |
| Edit in place, no border until pointed at | `look="quiet"` |
| A coloured task status | `StatusBox` (`TaskField.jsx`): grey, with a dot in the status's colour |

`className` sets width and spacing only ✓. Labels sit above, 12px. On a page, optional fields say so. In a popup
there are no asterisks and no “(optional)” ✓: it says beside Save what it still needs. An empty choice reads `Choose…` when one is needed, otherwise `None` or `Not set`.

- A box whose text can hold `{{details}}`, such as an email in a recipe, is a `DetailField` inside a `Details` provider.
  It shows each one as a named label with an "Add a detail" menu. Never show or ask for the code itself.

## Asking a question

Never the browser's own pop-ups ✓. All three are in `src/os/ConfirmDialog.jsx`.

- Yes or no: `useConfirm` or `confirmDialog`.
- One value, such as a name or a date: `promptDialog`. It gives back null on Cancel, and `validate`
  explains a wrong answer without closing. Two or more values need a `FormModal`.
- It went wrong and there is nowhere on the page to say so: `noticeDialog`.
- The title asks the question and names the record (“Delete 12 Sample Street?”). `message` ✓ is one line on what follows from
  yes. The button says what it does (“Delete”), never OK.

## Popups

Anything you fill in is a `FormModal` (`src/os/components/FormModal.jsx`); anything you only read or pick from is a `Modal`.

- **Only what most people need shows.** Six boxes or so, two to a line on a computer (`Fields`). A new record starts with the boxes it
  can't do without. Everything else waits in closed rows (`More` inside `Rows`), which name what is in them and say how many are
  filled in. A row stays open or closed as you left it. Nothing is taken away to make a popup shorter.
- **Title:** the thing and what you are doing: New task, Edit property, Add loan. No sentence under it; put a word of help in `info`.
- **Owner:** set in the top bar beside the ✕, never among the boxes (`owner` on `FormModal`). It reads “Owner” until someone is
  chosen, then shows their initials in a circle.
- **Foot, the same every time:** Delete or an Actions menu on the left, then what is still needed, Cancel, and one orange button. It
  says Save unless it does something else, such as Send or Start purchase. A `Modal` with no `footer` gets a Close button.
- **Errors** show beside the buttons, so they are never scrolled out of sight.
- **Enter** saves. Pass `enter={false}` where the button sends, calls or spends.
- **Closing** with something typed asks first. Cancel doesn't.
- **Narrow** unless it holds a table, a picture or a long message (`wide`). It should fit a phone without scrolling at rest.
- Yes or no is a `Toggle`. Tick boxes are only for picking from a list.
- Add a new popup to `e2e/popups.mjs`, and the browser tests check it on a computer and a phone.

- It has a down arrow beside the ✕ that minimises it to the bottom right, next to Ask. What was typed stays, even on another page. Leave it on; pass `canFold={false}` only when leaving the window would lose something outside it.

## Tables

`Table` when rows are plain data; `DataTable` when you need your own rows ✓. Lines, padding and the
header come with it, so cells set only alignment, colour and wrapping. Numbers go right, with `tabular-nums`.
A thin line runs between columns, and each name has a small picture picked from its words (`src/lib/columnIcons.js`).
Use `flush` inside a padded card and `tight` when cells hold fields; those two have no lines between columns.
Both scroll sideways on a phone by themselves. Split one list under headings with `Table`'s `groups`, not a table for each, so the columns line up.

## Lists that fill the page

Portfolio, Deals, Work and Contacts, and any new list of records, are a `ListFrame` holding a `ListBar` and a `ListTable`: edge to edge, no box.

- **One toolbar**, in this order: View, what is filtered, Filter, then search on the right. View holds the layout, your saved views, sorting, grouping, columns and
  Save this view; the button says the view and what you changed. What is set shows as a
  small label with a ✕, so it is clear why a list is short. A new filter goes in `filters`, never as a box of its own.
- **Email, Calls and WhatsApp** have one bar of their own, `InboxBar`, over the list and what is open: which ones to show, one quick filter with a count, the menus
  that suit the page, then search. Put a new filter in its `menus`. One row is one conversation, never one message.
- **Totals** along the bottom of each column. Press one to choose sum, average, how many are filled in and so on; it is remembered.
- **On a phone** each record is one line (`phone` on `ListTable`): picture, name, a line of facts, one figure or button. "Show every column" gives the table.
  The page's main button is the + in the top bar, and its other buttons the ⋯ beside it (`PageHeader` does both).
- **Boards** (`DealBoard`, `TaskBoard`) are white columns split by thin lines: a dot, the name, how many, and the total at the foot. Cards list
  their figures with a small picture each.
- **Tasks** that wait for another one are folded into a line that says how many (`waitingIds`), so what can be started is what you see. A filter or a search looks through all of them.
- **Late** is a red date, never a tinted row.

## Boxes

One padding for each kind of box ✓: `p-3 sm:p-4` for a card, `p-3` for a box inside one, `px-3 py-2` for a thin strip or a row.


| Class | For | Corners |
| --- | --- | --- |
| `Card`, or `panel` | A card on the page | 12px, a thin line, no shadow |
| `panel-inset` | A box or row inside a card | 8px, no shadow |
| `panel-pop` | Anything floating: menus, pickers, pop-ups | 12px, deep shadow |

A `Tag` says how something is doing: grey, with a dot in its colour. What kind of thing it is (a contact's type, a trade) keeps a soft colour, with
`soft` or `KindTag`, the same everywhere. A person or company is an `Avatar`: their letters, always in the same colour, round for a person and square for a
company. A kind of record is a `RecordTile`, the small coloured square in the menu and beside its name.

Status, tag and count bubbles are `Tag`, or the `chip` class for a link: 20px tall, 11px text, everywhere ✓.

A control for the next card's top right corner, such as Today's hide and move, goes through `CardCorner`: the ✕ first, then the dotted grip. A link that shows only while you point at the card, such as Show on Today, goes through `CardLink`, which floats it (`CornerEnd`) so it takes no room, and puts it before the card's own buttons. A report made of several cards starts with `CornerBar`, so both appear once. Each card inside a long report is wrapped in `ReportPart`, so Show on Today adds that card alone. Never float a box of controls over a card's edge.

The bottom right corner of a report resizes it (`ResizeCorner`): half or full width, where two fit side by side. It is the one control allowed on a card's edge.

A chart, or a figure that adds up records, opens them when pressed: `Behind` over the page, never a new page. A button whose words belong in a PDF has `data-reads`, or the PDF leaves it out.

Whose a record is: `owner` on a `FormModal`, `RecordOwner` at the top of a page, `OwnerMark` for initials in a list. The entity that owns a property is “Owned by” or “Owning entity”, so the two are never mixed up.

Tinted boxes inside a card use `rounded-lg`. Nothing is rounder than 12px except pills ✓.

## Icons

`Glyph` draws every icon ✓: one line weight, never a typed symbol or emoji. Add new ones to `GLYPHS`.
`StarButton` for a star. ✦ marks AI, and the
robot belongs to Ask.

## Menus

- One dropdown ✓, account menu included: `ActionsMenu`, or `ObjectActions` around buttons. `useContextMenu` for right-click.
- "Actions" with a chevron on a record. ⋯ on a row or column. + to add to a row.
- Place everyday actions first, then recipes. Separate Ignore, Activity and destructive actions from that group. Keep Delete last in red.
- Use the shared panel to align with the right edge of the button. It opens above when space is tight and scrolls inside the visible screen. Right-click opens at the pointer.
- Arrow keys, Home, End and typing move focus. Escape returns focus to the button. Preserve normal typing in form fields.
- Can't be used now: grey. Not allowed for this person: hidden.
- One extra action is a button, not a menu.

- Foot of the sidebar: whose figures show, then your account, History, Help, dark mode, Edit menu and Settings as icons on one row, named on hover. Feedback is in Help.

## Things that open in place

- `Caret` points right when closed and down when open ✓. `<details>` gets the same arrow by itself.
- A rule or limit goes in `Rules.jsx`, on the settings page of the part of the app it changes, never on a page of rules. The section's settings icon opens that page (`extras` in `sectionNav.js`).
- Long settings pages wrap their cards in `FoldingCards`, which adds a search. The search above the Settings menu finds any card by its `title`, `label`, `hint`, `info` or text, so write those in the page itself, not only in data from the server.

## Words

- UK English, plain words, sentence case ✓. Names keep their capitals (FreeAgent, Google Drive).
- Buttons start with a verb, three words or fewer where possible.

| Say | For | Not |
| --- | --- | --- |
| New | Making a record: New deal | Create, + |
| Add | Putting something in the open record: Add task | New |
| Save | The last button of every form, new or edited. A form that does something else says what: Send, Start purchase | Create, Add, New |
| Edit, Cancel | Changing a record, dropping the change | Modify, Update, Discard |
| Close | Leaving something with nothing to save | Done, Exit |
| Remove | Taking off a list, unlinking | Delete |
| Archive | Putting away, to bring back any time | Hide |
| Delete | Getting rid of a record. Always asks first, and says whether it can be restored | Remove |
| Duplicate | Copying a record | Clone, Copy |
| Refresh | Reading again from FreeAgent, email, calls or a calendar ✓. The icon's name on hover. While busy, “Refreshing…” | Sync, Fetch now |

- No +, → or ▾ in a label ✓. ↗ only on a link that opens a new tab ✓.
- While busy, the button is off and says so: "Saving…". Use … for nothing else on a button.
- Errors say what happened and what to do. Empty lists say what goes there and offer the first step.
- Dates use `dayMonth` (22 Dec). Never raw ISO dates. Missing values are "—".

- Recipes speak like a person: When, If they reply, Who gets it?, Carry on, Stop here. Never trigger, branch, condition,
  payload, cron, for each or a step's code. Wording comes from `recipeDetails.js`, `recipePeople.js`, `recipeTiming.js` and
  `recipeRoutes.js`; `recipeWords.test.js` reads all the examples and fails if code shows. Rare settings go under More options.
- A run speaks the same way: Needs you, Waiting, Finished, Went wrong. Status words, the line at the top of a run and what to do about an
  error come from `runWords.js`; what a step did comes from `stepSummary.js`. Steps go by name. A test, never a dry run. Codes, JSON and
  the full log stay behind Technical details.

## Links

Dark, like the text. Underlined inside a sentence; on their own, underlined on hover. Orange is kept for the one main button.

## Layout

- Page padding 12px on phones, 24px on desktop.
- **One gap between boxes on a page**, up, down and across: 12px on a phone, 16px from 640px wide. That is
  `space-y-3 sm:space-y-4`, `gap-3 sm:gap-4` or `mb-3 sm:mb-4`, and no other pair ✓. Inside a card, gaps are smaller.
- `Stat` for headline figures, in a `FigureRow` or an `Answer` (two across on phones).
- Tabs, chips and stages are one row that scrolls sideways on phones. Tables scroll, cells don't wrap. A column of words that does wrap (`wrap: true`) is never under 11rem, so the table scrolls before its words are squeezed.
- Dragging by a dotted handle on a phone starts after a one second hold (`useDragSort`, `holdToDrag`), so scrolling never moves anything.
- Loading: `Spinner` or `Loading`, which draw the logo's outline ✓. `useLoad` keeps the old data on screen. No full-page loader over data already showing.
- New page: first see "Finding your way". Most new things are a section, not a page.

## Charts

- Money in `CHART.in`, costs `CHART.out`. Other series use `SERIES` in order, all from
  `src/lib/chartColours.js` and checked for colour blindness in light and dark. One hue from light to dark for low to high.
- A new card on a Finance or Deals report goes in `todayCards.js` and in a group in `reportLibrary.js` (a test fails without it). That puts it in the library, on Today and on dashboards.
- Each Finance report is a page of its own (`FinanceReports.jsx`): what it covers is set in the row beside the report names, and its Show on Today and Actions
  are in the top bar, in that order. A report's own choices go in `filters` on `ReportFrame`.
- Every report with a pencil has a filter before it (`ReportFilter.jsx`): the report opens over the page to try other dates and filters. Save to report keeps them;
  closing puts it back without asking.
- A custom report is made by finishing its sentence (`ReportSentence`). Anything the sentence can't say waits under All settings.
- In the report builder's settings, say X-axis, Y-axis and Split by. Never "break".
- Every report and dashboard has Print and Save as PDF first in its Actions menu: `ReportMenu` as the `menu` of a `ReportFrame`, or the
  `items` of `useReport` in a `PageHeader`, with its `area` on what to print. Mark a headline figure `data-figure` and a
  name with its figure `data-line`. `no-print` keeps something off paper, and `data-print` with `hidden` is only on paper.
- Two or more series need a legend. Every chart has a tooltip. Never two y-axes.
- Labels read as people write them: “Dec 2026”, “In progress” (`groupLabel` in `src/lib/reportLabels.js`). Counts have no
  decimals up the side. A total never adds averages together (`withTotals`) ✓.

## Before you finish a screen

1. One orange button on the page, top right and last? One in each dialog?
2. Is anything showing that is only used now and then?
3. Every heading, button, menu and tab from the shared set?
4. Labels start with a verb and use the words above?
5. Good news green, not orange?
6. Works at 390px wide with no sideways page scroll?
7. `npx vitest run src/lib/uiRules.test.js` passes?
