# NectarOS production simplification review

Code review against main at 6b30ca5. These are proposed changes. No production traffic or customer data was sampled.

## 1. Make figures explain themselves

The profit tile in server/src/domain/todayBoxes.js sums ledger lines in SQL. The Performance chart in server/src/domain/todayBriefing.js groups them in JavaScript. With no rows, the first returns unknown and the second can show zero. A landlord needs to distinguish a quiet month from a broken feed.

- Return the total, entity contributions, reporting dates and last successful sync from one shared calculation. Keep a lightweight query for users who only load the tile.
- Open the matching Finance lines from the figure. Label rent as collected, expected or overdue wherever it appears. Keep scheduled rent separate from FreeAgent receipts.
- Verify against an empty month, an actual zero, a refund, a failed sync and filtered company and property views. Require totals to agree to the penny.

## 2. Make Today one configurable screen

src/os/pages/TodayPage.jsx maintains two layouts with different briefing components. Keep the headline row, priorities and schedule as the default. Keep the two layout choices as presets that share the same cards. Move secondary analysis behind links to Finance and Portfolio.

- Preserve existing order, hidden cards and mobile priority links. Fetch detailed cards only when visible.
- Compare the same account in both presets and check identical figures, counts and destinations.

## 3. Give each integration one setup path

src/lib/settingsMenu.js and src/os/pages/SettingsPage.jsx split Connected services, provider pages, server health and AI configuration. Keep Connected services as the status list. Give each service one link to its existing editor, its latest successful operation and one recovery action. Keep provider keys, n8n and diagnostics under admin-only advanced controls. Preserve existing deep links and access checks.

- Test the full journey from a failed calendar sync to reconnecting and confirming a new event. Check it on a phone and with a restricted account.

## 4. Reduce background requests

src/os/liveEvents.js already coalesces changes for email and calls via src/lib/liveTopics.js. EmailPage.jsx reloads lists every minute and details every 30 seconds. CallsInboxPage.jsx reloads every minute. The sidebar also checks Queue every minute.

- Verify each provider emits changes on background imports. Use those events to refresh visible data, with a slower fallback for missing events and immediate reconciliation on reconnect. Keep active job progress separate.
- Measure requests over ten idle minutes before and after. Simulate a dropped connection, a background tab and two clients. Confirm no missed messages or duplicate changes.

## 5. Keep communication actions consistent

EmailPage.jsx and CallsInboxPage.jsx each own their list and refresh behaviour. Share selection, reminders, archive and undo controls first. Keep playback, recording consent and email threading specific to their channel. Test mixed selections with one failed action so users can retry only the failed item.
