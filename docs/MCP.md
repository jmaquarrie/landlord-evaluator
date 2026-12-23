# Read-only access for outside agents (MCP)

Lets an AI agent outside your network look things up in NectarOS using the Model Context Protocol. It can
only read. This is separate from the [Hermes connector](../connectors/hermes-mcp/README.md), which runs on
your own network with the powerful `API_TOKEN` and can propose changes. Never expose that one.

## How it is kept apart

- It is a second web server on its own port (`MCP_PORT`). It answers `POST /mcp` and nothing else. The app, its
  API and sign-in stay on `PORT` and are not served there.
- It accepts only keys made in **Settings › Outside agents**. Sign-ins and `API_TOKEN` don't work on it, and its keys
  don't work on the app.
- Each tool runs in a read-only database transaction, and there are no tools that change anything.
- Shared fields are listed one by one in `server/src/mcp/data.js`. New database columns are private until added.

It runs in the same process and uses the same database login as the app. A flaw in Node or a library could
therefore reach further than these rules. Keep the server updated, and put a tunnel or proxy in front.

## Keys

Use one for each agent. A key covers the owners (entities) and areas you tick, and runs out within a year. It is
shown once and stored as a hash. Making one needs your password. **Change access** alters what a key can read without
replacing it, and needs your password too. Cancelling it, or switching off **Allow outside
agents**, works on the next request. A key also stops if the owner who made it loses access.

| Area | Shares |
| --- | --- |
| Properties and compliance | Owners, properties, certificates, tenancy dates, insurance renewals |
| Money | Rents, deposits, loans, valuations, transactions, profit |
| Projects and tasks | Names, stages and dates |
| Deals | Address, asking price, beds, stage. Deals with no buyer chosen are included |
| Needs your attention | Decisions waiting, things due or late, emails and calls waiting, recipe runs that need a look. Email subjects, but never the message |
| Recipe logs | Each recipe run with its steps, times, errors and log |
| People | All contacts and companies, whichever owner they relate to, and tenants' names |
| Notes | Notes, descriptions and bank wording for the areas above, and with the two areas before this, why something is waiting and the wording of step results such as call summaries. These can hold anything you typed |

The areas work together. Without **Money**, loans and missing payments are left out of what needs attention. Without
**People**, follow-ups, agent questions and who an email or call is from are left out, and email addresses and phone
numbers in errors are hidden. The answer says when something was left out for this reason.

Recipes and decisions often aren't linked to one owner. Those are shared only with a key that covers every owner. A key
for some of them sees what can be traced to its own.

Never shared: email and text messages, call transcripts and recordings, what a recipe was set to say or send, documents, files, settings, passwords, policy numbers, deposit references, custom
fields, people's income and archived records. Names you typed for tasks, projects and owners are shared as they are.

What an agent reads is sent to whichever company runs it, and NectarOS can't take it back. Share the least that works.

## Tools

`about` (what the key covers), `list_records` and `get_record`. With Money, `profit_and_loss`. With Needs your attention,
`needs_attention`. With Recipe logs, `list_recipe_runs` and `get_recipe_run`. None of them can approve, start or stop anything. Up to 50 records at a
time and 60 requests a minute for each key. Every request is in **History › Logs** for 24 hours, and each key shows
when it was last used.

## Settings on the server

| Setting | Value |
| --- | --- |
| `MCP_PORT` | For example `8790`. Blank keeps it off |
| `MCP_HOST` | Leave as `127.0.0.1` when the tunnel or proxy runs on the same machine |
| `MCP_PUBLIC_URL` | The full address agents use, such as `https://mcp.example.org/mcp`. Other addresses are refused. `example.org` stands for a domain you own; Tailscale Funnel gives a free `ts.net` address if you don't have one |

Restart, then switch on **Allow outside agents** and make a key. To test on the server:

```bash
curl -s http://127.0.0.1:8790/mcp -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Going online with Cloudflare

For NectarOS running as a service on Debian, with a domain already added to Cloudflare. As root on that machine:

```bash
bash deploy/setup-mcp-tunnel.sh your-domain.com   # https://mcp.your-domain.com/mcp
bash deploy/setup-mcp-tunnel.sh --off             # offline again
```

It installs `cloudflared` as its own service, forwards only `/mcp`, sets the three settings above in
`/etc/nectaros-tunnel/mcp.env`, and checks from outside that the app can't be reached. It is safe to run again.

**Any other way:** forward only `MCP_PORT`, over HTTPS, through a tunnel or proxy. Never forward `PORT` (8787) or
PostgreSQL, and don't open a port on your router. With Docker, `MCP_PORT` isn't published until you add it.

**Connecting Claude:** Settings › Connectors › Add custom connector. Enter the address and, under Request headers,
`Authorization` with `Bearer YOUR_KEY`. On Team and Enterprise an owner adds it for everyone.

**Connecting others:** give the agent the address and the header `Authorization: Bearer YOUR_KEY`. An agent that only
supports OAuth sign-in can't connect yet.
