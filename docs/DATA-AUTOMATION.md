# Data automation

Open Automations → Data automation as a signed-in owner. On supported records use Actions → Automations. The centre is server-only. It covers contacts, companies, deals, properties, projects, tasks, tenancies, viewings and compliance items. It uses the recipe worker and the existing approval process. No new service or API key is required.

## Try a mortgage renewal list

1. Open Contacts → Smart lists, choose New list and select Property.
2. Match all conditions. Set days to next fixed rate end to at most 180 and the next expiring rate to less than 4. Rates are in percentage points. Both fields refer to the same upcoming fixed loan. Without an upcoming end date neither comparison matches.
3. Preview matches. You can instead draft a list with your Workshop recipe builder agent. This sends the prompt and field catalogue through the existing metered AI service. The draft cannot select a recipe or playbook. Review every condition.
4. Optionally choose Mortgage renewal as the entry playbook. Review the project template and choose any required fields and recipes before enabling it. To arrange a call, use a recipe with owner approval before contact.
5. Save. Existing matches are the starting group. Open View matches and enrol selected existing records separately. To run a playbook now, open one record and choose Start.
6. Review Changes and the existing recipe History and Errors tabs. Check the worker is running if the last check is stale.

## Behaviour

- The worker checks active lists every minute. Rules compare successive snapshots. Changes that reverse between checks do not count. Deleted or archived records do not start exit actions. Editing a list takes a fresh baseline. A later change to a scoring rule or calculation can change membership.
- List starts use the existing enrolment checks. Running recipes and missing inputs are recorded as skips. More than 100 automatic starts on a single side of a list change block that check. Save a fresh baseline and enrol smaller groups. All runs keep their own approval, budget, expiry and safety checks.
- A playbook pins a project template version and can start several active recipes. Existing projects retain their tasks. A second active project from the same playbook and target is blocked. A failed playbook start rolls back the new project. Buying and title transfer still use the dedicated purchase flow.
- Workflow rules apply before pending steps on attached records, including existing runs. Suppression and goal matches stop future steps. Waiting and weekday hours defer them until another check. Hours use London time, inclusive start, exclusive end. Expiries still apply. Completed actions and previously sent requests remain in place.
- Financial metrics use the existing deal analysis, books, funding and capital calculations. Equity requires a valuation and known loan balances. Monthly net excludes capital expenditure. Repairs count lines categorised as Repairs this calendar year. Project variance compares budget to booked spend. Entity capital belongs to the whole entity. Do not add it up across properties.
- Scores are weighted indicators. Unknown values do not score unless a condition checks for missing data. Open a record to see evidence and copy metric tags. A recipe records those values when it starts. Calculations use base fields, and lists can use calculations or scores.
- Quality suggestions are deterministic. Automatic corrections start off. If enabled, up to 100 changes are checked every 15 minutes. Email suggestions cover the newest 250 unlinked new or read emails. Review the suggested address before enabling this check. The recipe pause switch also stops these scheduled corrections.
- Undo checks current values before restoring changed fields. It does not reverse downstream actions. A matching correction that was undone is excluded from future automatic checks. The recent changes screen shows the latest 100 entries.
- Contact merges require an owner decision, matching name and email, compatible fields and no protected links on the archived contact. Review both records first. The operation moves direct relationships and preserves do-not-call restrictions. Historical snapshots and free text retain their original content. A merge cannot be undone. The archived contact is subject to existing retention settings.
- Email intake continues to apply existing rules before optional AI triage. Choose agents in Settings → AI and Hermes. External research, invoice extraction, mortgage document reading and outbound calls use the existing tools and their configured permissions. The scheduler does not automatically purchase data or initiate AI research.
