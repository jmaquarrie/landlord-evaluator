# Hermes and NectarOS

Two links, set up once on the machine that runs Hermes:

1. **Hermes can read the app**: this folder is an MCP (Model Context Protocol) server that Hermes
   starts. It reads properties, deals, contacts, documents and cashflow, and proposes emails and
   tasks into the approval queue. It can't approve anything: you approve on the Today page or from
   your phone (n8n buttons).
2. **You can chat with Hermes inside the app**: the app talks to Hermes's own API server (the
   OpenAI-compatible one), streams the answer, and tells Hermes which page you're on.

## Step 1. Install the NectarOS tools in Hermes

Use a supported Node.js release (tested with Node 22) and a checkout of the app on the Hermes
machine. If Hermes runs alongside the API on Debian, use the existing release and dependencies.
On a separate host, use the same revision as the API and install the connector dependencies there.
Restart the connector after updates. Keep the privileged MCP tools out of the dedicated
[website research profile](../../docs/RESEARCH.md).

```bash
git clone https://github.com/jmaquarrie/landlord-evaluator.git   # or pull if you have it
cd landlord-evaluator && npm ci --omit=dev
```

Add the server to Hermes's `config.yaml` (`~/.hermes/config.yaml`, or a profile's in
`~/.hermes/profiles/<name>/`):

```yaml
mcp_servers:
  nectaros:
    command: node
    args: ["/path/to/landlord-evaluator/connectors/hermes-mcp/index.js"]
    env:
      APP_URL: "http://nectaros.lan:8787"     # the app server's address
      APP_TOKEN: "<API_TOKEN>"                   # API_TOKEN from the app server's .env
      APP_ACTOR: "hermes"                        # how its changes show in the audit log
```

Restart Hermes. Ask it "what's due this month?" in the Hermes CLI to check it can call `today`.
Settings › Hermes chat in the app shows this block with your server's address filled in.

## Step 2. Switch on Hermes's API server, so the app can chat with it

In `~/.hermes/.env` (or each profile's `.env`):

```bash
API_SERVER_ENABLED=true
API_SERVER_KEY=choose-a-long-random-key
API_SERVER_PORT=8642          # a different port for each profile
API_SERVER_HOST=0.0.0.0       # only if the app runs on another machine; keep the key set then
```

Run `hermes gateway` (or restart it) and check `curl -H "Authorization: Bearer <key>"
http://<hermes-host>:8642/v1/models` lists your agent.

Then in the app, Settings › Hermes chat:

1. Add the server: a name, `http://<hermes-host>:8642` and the `API_SERVER_KEY`. (Or set
   `HERMES_URL` and `HERMES_KEY` in the app server's `.env`.) Add one per Hermes profile if you
   run several agents.
2. Press **Find my agents** and pick the one to chat with.
3. Optional: edit the instructions sent with every chat, and whether Hermes is told which page
   you're on.

Keys are stored on the app server, encrypted with `APP_SECRET`, and never sent to the browser.
Chats are saved in the app (Chat page) and the token counts go in the AI usage log.

## What the agent should know

The default instructions (Settings › Hermes chat) tell the agent to look things up with the
`nectaros` tools before answering, answer briefly in plain UK English, and never send, pay or
change anything outside the app itself: it uses `propose`, so you approve. If you keep a Hermes
persona file (`SOUL.md`) or skills, add the same rule there so scheduled Hermes jobs follow it too.

## Tools

| Tool | What it does |
|---|---|
| `record_activity`, `log_record_note` | Read record history and linked calls or append an explicitly requested note |
| `workspace_records`, `propose_record_change` | [Look up, create and edit supported records](../../docs/AI-RECORDS.md) across screens with owner approval |
| `today` | Certificates due in 30 days or missing, follow-ups, approvals waiting, goals, new listings |
| `list_properties`, `property` | Properties; one property with certificates, tenancies and loans |
| `list_deals` | Deals, optionally one stage |
| `find_contacts`, `log_contact_note` | Search contacts; add to a contact's timeline |
| `search_documents`, `ask_documents` | Search uploaded documents; answer from them (free unless `useAi`) |
| `list_approvals`, `propose` | The approval queue; propose an email, task, ledger change |
| `propose_call` | Ask to ring one saved contact. NectarOS places the call when you approve |
| `draft_chasers` | Certificate and repair chasers to the letting agent, into the queue |
| `ai_allowance`, `log_ai_usage` | Check the monthly AI cap before a paid job; log the tokens after |
| `cashflow` | Twelve-month forecast per entity |
| `email_settings` | Domains to pass to the app (with their type), how far back to look, who sends |
| `submit_email` | Hand one email (and attachments, money lines you read, property) to the Email section |
| `emails_to_send`, `report_sent` | Replies the owner approved; send them, then report back |
| `list_recipes` | List automation recipes with triggers, inputs, limits, and enabled state |
| `start_recipe` | Start a recipe run or dry run (NectarOS always enforces safety gates, limits, and approvals) |
| `list_runs` | List recipe runs with optional status or recipe filters |
| `get_call`, `list_inbox` | Read a call record (summary, extracted fields, transcript) or list Calls & Transcription Inbox items |

**Email job.** Settings › Email shows a ready-made `hermes cron create ...` command. It holds no
domain list: each run calls `email_settings` first, so domains added in Settings › Email are picked
up on the next run with no change in Hermes. It reads your mailboxes, calls `submit_email` for each new
message from those domains, then sends whatever `emails_to_send` returns. Nothing else is ever sent.

Suggested routine for Hermes (a free model is enough): each morning call `today`, then
`draft_chasers` with `dryRun: false`, and `propose` a short summary email to yourself. Before any
paid model call, `ai_allowance`; after it, `log_ai_usage`.

## Vapi OAuth MCP (for Hermes interactive management)

NectarOS places and transcribes automated recipe calls through the **Vapi REST API** on the backend,
whereas Hermes can separately connect to Vapi's own **OAuth MCP** server for interactive assistant,
tool, and simulation management:

```yaml
mcp_servers:
  vapi:
    url: https://mcp.vapi.ai/mcp
    auth: oauth
```

Notes for Vapi MCP:
- Do **not** pass an `Authorization` or `VAPI_API_KEY` header in `config.yaml` — Vapi's MCP uses OAuth login.
- Vapi MCP is **US org-bound** (`api.vapi.ai` organization).
- Always require explicit human confirmation before calling mutating or call-placing MCP tools such as `create_call` or `run_simulations`.

Claude Desktop and other MCP clients use the same `nectaros` command and env (under `mcpServers` for Claude).

## Run it by hand (testing)

```bash
APP_URL=http://nectaros.lan:8787 APP_TOKEN=<API_TOKEN> node connectors/hermes-mcp/index.js
```

It talks over stdio, so it waits silently for an MCP client.

The [Agent Workshop](../../docs/WORKSHOP.md) uses the same connections. After updating the connector, restart the Hermes process that loaded it to discover `propose_page_change`. It proposes contact follow-up dates and property letting-agent assignments. Review on Today. `propose_project_task` remains available on projects.

