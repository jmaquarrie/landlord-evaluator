# Recipe Marketplace

Open **Automations → Recipe Marketplace** at `#/recipes/marketplace` as a signed-in owner. Search by purpose or filter by category and trigger. Preview shows the start, inputs, setup and steps. **Copy to My recipes** opens an independent, disabled recipe. Replace any fictional details, check the sender, recipients, approvals and limits, and try **Dry run** before choosing **Turn on**. Manual recipes still need a start. Scheduled recipes use London time. Keep the existing recipe worker running.

The catalogue includes the ten original recipes and 70 more examples. Migration 085 disables any previously enabled originals, retaining records, versions and history. Existing personal recipes remain separate. Browsing does not seed records. Copies record their source in `marketplace_source` and follow normal versioning and audit rules. A later catalogue change leaves installed copies alone.

## What runs locally

The existing recipe scheduler handles triggers, waits, branches, loops, approvals, linked recipes, retries and action history. No extra n8n installation is required for those steps. Try the **Without AI** category first.

- **Look things up** (a `data.read` step) runs up to five named adapters together. Pick a record type and optionally a smart list to find records. A single source returns its result directly. Multiple sources return an object keyed by source name. For a step named `evidence`, use `{{steps.evidence.output.value}}` or, for example, `{{steps.evidence.output.value.metrics}}`. Array results also have `items` and `count`.
- **Work something out** (`data.process`) stores a variable, calculates, compares, merges, transforms text, aggregates, groups duplicates, classifies by keyword, orders stops or generates Markdown. Download a generated report from the step in run history.
- Reads use snapshots of available data. Limits include 100 records or transactions, 80 open jobs, 25 viewings in the next week, 12 recent linked messages and five indexed documents with up to 3,500 characters each. Split a read if the result exceeds 80,000 characters. Run history retains evidence, including during dry runs.
- The rejected-offer sequence needs both global and recipe expiry limits longer than 90 days. Check these before enabling. A shorter test sequence can use shorter waits.
- AI examples pass record details, inputs and step evidence to the configured provider. Review relevant privacy settings, enrolment filters and budgets first. The new review steps skip AI in dry runs and require a real summary in live runs. Most suggest actions on Today. Only explicit action steps carry them out.
- Photo and voice examples use annotations, indexed text or supplied transcripts. Market monitoring relies on saved research or an incoming feed. The route planner sends UK postcodes to postcodes.io on live runs and estimates proximity, without traffic or driving times. Dry runs use sample coordinates. Outbound calls and mail still need configured providers.

## Tables

Automations › Tables holds named tables with your own columns: words, numbers, money, dates, or yes and no. To compare quotes:

1. **Find people**, then **Send an email** to everyone found.
2. **Wait for a reply**. Under Save each reply to a table choose a table or New table, and say how long to collect replies for.
3. **Send an email** to Me. Choose Add a detail, then Tables, then the table's "what this recipe added".

- A row appears as soon as a reply is matched. AI then fills in the columns, using the Recipe runtime model in Settings › AI and Hermes. What wasn't said stays empty, and a value that doesn't fit its column is left out.
- A newer email from the same person in the same conversation updates their row while the run is going. The next step waits until every reply has been read. After three failed tries a row says it couldn't be read, and you can fill it in or have it read again.
- The recipe goes on when everyone has replied or time runs out. The email says who hasn't replied. Rows from other runs stay in the table but aren't in that email, unless you choose "every row".
- **Add to a table** does the same with any text, such as an answer from Ask AI. Columns you fill in yourself aren't sent to AI.
- Recipes add and change rows. Only a signed-in owner can delete them. Dry runs save nothing.

## One recipe for many people

1. Add a question that asks for **Several people**, or a **Find people online** step.
2. Add **For each person** and choose the list. Steps added straight after it are done for each person, at their own pace.
3. Add **Wait for everyone** to bring them back together, when they have all replied or time runs out.
4. Add **Ask me to choose** to pick one. Later steps can write to the one you picked.

- An email's approval lists everyone and every finished message, and you can leave people out. **Send, and don't ask again** covers later runs until the wording, sender or list changes. Withdraw it on the recipe's page. People found online are shown to you in every run.
- **Do once, after the list**, in a step's Actions, takes the last step out of the list.
- **Find people online** needs a research agent with web search or a browser in Settings. Anyone without a web page behind them, closing down, or marked do not call is left out.

## Incoming feed

Install **Off-market opportunity finder** or choose **Another app sends something** under When it starts. Review and enable the copy. From a trusted server-side connector use HTTPS, the existing automation bearer token and the X-Actor header described in [Automations](AUTOMATIONS.md). Keep this credential private. It grants broader access than a single recipe.

```http
POST /api/recipes/<copy-id>/incoming
Content-Type: application/json
Authorization: Bearer <API_TOKEN>
X-Actor: n8n

{"eventId":"sample-feed-001","payload":{"source":"Example feed","reference":"EX-001"}}
```

Send a stable event ID of 1–100 characters and a JSON object of up to 16,000 serialised characters. Retries with the same ID are de-duplicated per recipe. The payload is available as JSON text in `{{inputs.payload}}`. It cannot set the run record or address a different recipe. Check `triggered` and `runIds` in the response. A successful request does not guarantee a run started. Check the kill switch, filters, repeated event IDs and run history.

## Extending the catalogue

Register new adapters and operations in `src/lib/workflowSteps.js` and implement them in `server/src/domain/recipes/dataSteps.js`. Use named sources with bounded reads. Add examples in `server/src/domain/recipes/marketplace.js` with unique stable slugs. Include setup instructions for inputs or dependencies. Run the recipe, permissions and UI rule tests before publishing.
