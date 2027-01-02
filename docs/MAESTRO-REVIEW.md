# Owner review

Open **Today → Review Maestro** to see drafts, recent activity and letting agent findings. Enable scheduled Maestro refreshes to check existing statement, rent and repair data at the configured interval. This uses the records already synced to NectarOS. It does not sign into agent portals.

Maestro email and call proposals need a signed-in owner. Previously saved automatic assistant settings are ignored. Independent recipes and chasers retain their own settings. The activity list shows up to 60 recent decisions and 60 internal changes with reasons. Settings → Health shows timestamps from stored records, which can help spot stale feeds.

## Feedback on the originating installation

Set `FEEDBACK_RELEASE_SYNC=true` on the single installation whose feedback numbers contributors use. Restart the server after deployment. Other installations must leave this off because their numbers refer to different records.

GitHub validates a PR line such as `Feedback: F-123, F-456` and records those IDs in the public changelog at merge. Use `Feedback: none` for work without completed feedback. The first server start with that changelog moves matching open items created before the merge into UAT once. It leaves test results and later reopenings alone. The owner still tests and closes the items.

To show changes before deployment, also provide `FEEDBACK_GITHUB_TOKEN` to the server through its environment. Use a fine-grained token restricted to the repository with read-only pull request access. The visible Enhancements screen refreshes every minute, showing referenced items and revisions from the 100 most recently updated open PRs. No tenant records or feedback text go to GitHub. Never put tokens in frontend variables or source control.
