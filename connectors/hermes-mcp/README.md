# Property OS MCP server (for Hermes)

Lets Hermes, or any assistant that speaks MCP (Model Context Protocol), read the app and draft
work. It can't approve anything: proposals go into the approval queue and a person approves them
on the Today page or from a Home Assistant notification.

## Run it

```bash
APP_URL=http://property-os.lan:8787 APP_TOKEN=<the server's API_TOKEN> node connectors/hermes-mcp/index.js
```

It talks over stdio, so the assistant starts it. Hermes `config.yaml`:

```yaml
mcp_servers:
  property_os:
    command: node
    args: ["/path/to/landlord-evaluator/connectors/hermes-mcp/index.js"]
    env:
      APP_URL: "http://property-os.lan:8787"
      APP_TOKEN: "<API_TOKEN>"
```

Claude Desktop uses the same command and env under `mcpServers`.

## Tools

| Tool | What it does |
|---|---|
| `today` | Certificates due in 30 days or missing, follow-ups, approvals waiting, goals, new listings |
| `list_properties`, `property` | Properties; one property with certificates, tenancies and loans |
| `list_deals` | Deals, optionally one stage |
| `find_contacts`, `log_contact_note` | Search contacts; add to a contact's timeline |
| `search_documents`, `ask_documents` | Search uploaded documents; answer from them (free unless `useAi`) |
| `list_approvals`, `propose` | The approval queue; propose an email, task, ledger change |
| `draft_chasers` | Certificate and repair chasers to the letting agent, into the queue |
| `ai_allowance`, `log_ai_usage` | Check the monthly AI cap before a paid job; log the tokens after |
| `cashflow` | Twelve-month forecast per entity |

Suggested routine for Hermes (free model is enough): each morning call `today`, then
`draft_chasers` with `dryRun: false`, and `propose` a short summary email to yourself. Before any
paid model call, `ai_allowance`; after it, `log_ai_usage`.

Calls show in the app's audit log as `hermes` (set `APP_ACTOR` to change it).
