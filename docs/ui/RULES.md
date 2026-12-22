# Buttons and menus

One set of rules for every screen. `src/lib/uiRules.test.js` checks the ones marked ✓ on every test
run, so a new screen can't drift. The controls are in `src/components/ui.jsx` and
`src/os/components/ObjectActions.jsx`; don't draw a button or menu by hand.

## Which control

| Need | Use | Look |
| --- | --- | --- |
| The one thing this screen is for | `Button variant="primary"` | Orange, dark text |
| Any other action | `Button` | White, grey border |
| A quiet action beside others (Pause, Reset) | `Button variant="ghost"` | No border |
| Delete, or anything hard to undo | `Button variant="danger"` | Red text |
| A small action inside text, a list row or a card | `TextButton` | Orange text, underlined on hover |
| Close, remove, move, add to a row ✓ | `IconButton icon label` | Grey icon, 28px. `label` is required |
| Go somewhere, looking like a button | `Button href` | Same as a button, but a real link |
| Back to a list | `BackLink` | Small grey link with a left chevron, above the title |
| Pick filters | `Chip` | Soft orange when on |
| Switch the view (List, Board, Calendar, Gantt, always in that order) | `Segmented` | White when on |
| More actions on a record or row ✓ | `ActionsMenu` | "Actions" with a chevron on a record, ⋯ on a row or column, + to add to a row |

A page may still use a plain `<button>` around content, such as a card or list row you can press.
A plain `<button>` with only words in it fails the test ✓.

## Where they go

1. **Page header, top right:** status and owner chips, then view switch, other buttons, the Actions
   menu, and the main button last ✓.
2. **One main button** per header, dialog or card ✓. If two seem equal, neither is the main one.
   "New" in the top bar is on every page, so it is white.
3. **Dialogs:** buttons bottom right. Delete far left, then Cancel, then the main button ✓.
4. **Cards:** the card's action sits top right, level with its title.
5. **Decisions** (Approve and Reject) are the one exception: Approve first, Reject second, the same on
   every card, so a habit never presses the wrong one.
6. **On phones** the same order wraps to the next line. Nothing moves or disappears.

## Size

- `md` in record headers, dialogs and forms. `sm` inside cards, rows and toolbars.
- Never set a button's height, padding, corner or colour with `className`; use it for spacing only.

## Words

- Start with a verb, sentence case ✓, three words or fewer where possible. Names keep their capitals
  (FreeAgent, Google Drive).
- **New** makes a record (New deal). **Add** puts something in the record you are in (Add task).
  **Create** is only the last button of the dialog that makes it.
- **Save** keeps edits. **Cancel** drops them. **Close** leaves a dialog with nothing to save.
- **Remove** takes something off a list or unlinks it. **Archive** can be undone.
  **Delete** can't, so it always asks first.
- **Duplicate** copies a record (not Clone or Copy). **Edit** changes one (not Modify or Update).
- No +, → or ▾ in a label ✓. ↗ only on a link that opens a new tab ✓.
- While it works, the button says so and is off: "Saving…". Use … for nothing else.

## Menus

- Everyday actions first, a line, then Delete last in red.
- A choice that can't be used now is greyed out, not hidden. One the person isn't allowed is hidden.
- A menu closes on choice, Escape, a click outside or scrolling. Up and down keys move through it.
- Fewer than two extra actions: show the button instead of a menu.
