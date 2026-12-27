# Access for outside agents (MCP)

Lets an AI agent outside your network look things up in NectarOS using the Model Context Protocol. It can
only read, unless you choose kinds of record it may change or let it build recipes. This is separate from the [Hermes connector](../connectors/hermes-mcp/README.md), which runs on
your own network with the powerful `API_TOKEN` and can propose changes. Never expose that one.

## How it is kept apart

- It is a second web server on its own port (`MCP_PORT`). It answers `POST /mcp` and nothing else. The app, its
  API and sign-in stay on `PORT` and are not served there.
- It accepts only keys made in **Settings › Outside agents**. Sign-ins and `API_TOKEN` don't work on it, and its keys
  don't work on the app.
- Reading tools run in a read-only database transaction. Tools that change something exist only on a key you
  allowed them on, and what they can touch is listed in `server/src/mcp/edit.js` and `recipes.js`.
- Shared fields are listed one by one in `server/src/mcp/data.js`. New database columns are private until added.

It runs in the same process and uses the same database login as the app. A flaw in Node or a library could
therefore reach further than these rules. Keep the server updated, and put a tunnel or proxy in front.

## Keys

Use one for each agent. A key covers the owners (entities) and areas you tick, and runs out within a year. It is
shown once and stored as a hash. Making one needs your password. **Change access** alters what a key can read and change without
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

## Letting an agent change records

Off for every key until you choose. When making a key, or with **Change access**, tick each kind of record it may add and
change: properties, certificates, tenancies, insurance, loans, valuations, projects, tasks, deals, contacts or companies.
Each needs the area that reads it, and only fields the key can read can be set, so without **Money** it can't set a price.

It can never:

- send, approve or start anything, or change your recipes, settings, people's access or files
- delete or archive, drop a deal, or bring a dropped one back (a dropped deal's files are deleted after two weeks)
- move a record to another owner, or touch owners, bank lines or FreeAgent
- replace a phone number, email or website that is already there, or clear **do not call**. Your next message could go to someone else
- confirm that a purchase or refinance has completed

Contacts, companies, properties, certificates, tenancies, insurance and loans feed recipes. While any recipe that is
switched on, or part way through, calls or texts without asking you first, agents can't change those, and are told which recipe it is.

Every change is in **History** as `agent: ` and the key's name, with what was there before. A key can make 200 changes a day.
An agent can be misled by text it reads, so allow only the kinds you need.

## Letting an agent build recipes

Three choices on a key, all off until you tick them. Each needs **Recipe logs**.

**Build recipes.** The agent can make a recipe and change ones it made. Every one is saved switched off, tagged
**Built by an agent** in Recipes, and can't run by timer, automation or Run until you open it and save it, or switch
it on. After that it is yours and the agent can't see or change it. It can hold waits, conditions, approvals, AI
decisions, contact and web searches, steps for each person in a list, questions for you, rows in a data table, calendar entries (a confirmed one asks you first), waits for a reply, notices to you and notes. It can also be a one shot, for
one record. `recipe_options` tells the agent every step and setting. Without the next choice it can't hold an email, text
or call: the agent is told to put suggested wording in a notice, and you can add the sending step yourself.

**Put emails, texts and calls in recipes.** Needs Build recipes. An approval showing you the real message goes in front of
each one when the recipe is saved, and the agent can't leave it out or reword it. A message can go only to the attached
contact, a saved contact (with **People**), an input you fill in, a person in a list you chose, a search found or a table holds, or the one you picked. With **People** the agent also sees which of your mailboxes
it can send from. It still can't start the recipe or approve anything.

**Skip recipe steps.** The agent can skip a waiting step of a run it can see, and the run moves on to the next step.
It can't skip an approval, a message or call already handed over, or any step where an email, text or call would then
follow without asking you first. It can't start, resume, retry or cancel a run.

All of these count towards the 200 changes a day.

## Tools

`about` (what the key covers), `list_records` and `get_record`. With Money, `profit_and_loss`. With Needs your attention,
`needs_attention`. With Recipe logs, `list_recipe_runs` and `get_recipe_run`. With kinds of record it may change, `add_record` and `change_record`. With Build recipes, `recipe_options`, `list_built_recipes` and `save_recipe`. With Skip recipe steps, `skip_recipe_step`. None of them can approve or start anything. Up to 50 records at a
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
