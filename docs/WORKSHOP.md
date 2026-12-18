# Agent Workshop

## Choose an agent

1. In Settings › Hermes chat, add a connection for each Hermes profile that should be available here. Use its own API key. If you use a multiplexed gateway, include `/p/<profile>/v1` in that profile's address.
2. In Assistant › Agent Workshop, select **Refresh from Hermes**. The app reads `/v1/models` for each connection and `/api/model/options` for the available providers and models. On gateways without the latter, select **Profile default**. See the [Hermes API server reference](https://hermesagent.com/docs/user-guide/features/api-server).
3. Choose **New agent**. Give it a name, icon, colour, connection and instructions. Choose an explicit provider and model if you want to pin a lighter option. Save. A workshop definition uses the chosen connection's permissions, tools and memory. Use a separate read-only connection for research. Set prices and the monthly cap under Settings › Assistant and AI.
4. Choose an agent above the message box in either Chat view, or set the default in the workshop. Switching agents in one conversation shares recent messages with the new agent. Start a fresh chat when the previous conversation should stay private. To use the same profile for sourcing, open **Settings › Research**, edit a search and refresh the agent list. Changing a workshop definition affects later requests that reference it.
5. With the updated [NectarOS MCP connector](../connectors/hermes-mcp/README.md), ask from a project to propose a task, from a contact to set a follow-up date, or from a property to assign a letting agent. Review changes on Today. Contact and letting-agent proposals check the previous value again before applying. No email is sent.

## Optional native profile publishing on Debian

Using an agent in NectarOS only needs its usual Hermes API connection. Native publishing creates a separate profile on the Hermes host. It does not switch the active profile, copy channel credentials or start a gateway. For Hermes installations with several hosts, the receiver below is the single destination you configure.

Run the supplied receiver under the existing unprivileged Hermes account. It uses Node 20+ and a Hermes installation that supports [profile creation without credentials](https://hermesagent.com/docs/user-guide/profiles) and [profile configuration](https://hermesagent.com/docs/reference/cli-commands). Check `hermes profile create --help` and `command -v hermes` first. If your installation lacks those options, leave publishing disconnected.

Use a separate file such as `/etc/nectaros/workshop.env` with permissions 0600 for the service. Set `HERMES_BIN` to the absolute CLI path, `HERMES_HOME` to the installation's **base** directory, and `HERMES_WORKSHOP_KEY` to a new random secret of at least 24 characters. For example, generate a secret with `openssl rand -hex 32`. Keep all other application credentials out of this file.

Example systemd unit for the Hermes host, adjusting user and paths to match that installation.

```ini
[Unit]
Description=NectarOS Hermes profile receiver
After=network.target

[Service]
User=hermes
EnvironmentFile=/etc/nectaros/workshop.env
ExecStart=/usr/bin/node /opt/nectaros/connectors/hermes-workshop/index.js
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
UMask=0077

[Install]
WantedBy=multi-user.target
```

The receiver listens on 127.0.0.1:8769. Set `HERMES_WORKSHOP_URL=http://127.0.0.1:8769/agents` and the same `HERMES_WORKSHOP_KEY` in the existing NectarOS service environment. For separate hosts, route to this loopback listener over a private authenticated TLS connection. Keep the listener off the public Internet. Restart the affected services after configuring them.

**Sync to Hermes** queues the exact revision on Today for approval. The native directory is `profiles/nectar-<stable hash>`. The receiver records its identity and icon in `.nectaros.json`, writes the display name and instructions to `SOUL.md`, and sets explicit provider/model choices via the CLI. It refuses unmanaged profiles, stale revisions and manually edited instructions. Resolve conflicts on the Hermes host first. Manually editing the native model can be overwritten on the next sync. A newly published profile has no logins. Use `hermes -p <profile> setup` before independent use. For **Profile default**, configure the native default there too. To go back from an explicit provider to a native default, use a new profile. Add the native gateway connection separately if you want to use its isolated memory in NectarOS.

## Optional n8n publishing

The browser editor address under Workflows and the server's publish URL serve different purposes.

1. In the n8n project create a private [data table](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.datatable/) named `NectarAgents`. Add string columns `agentKey`, `definition`, and a number column `revision`.
2. Import the inactive [receiver template](../connectors/hermes-workshop/n8n-receiver.json). Select that table in Store profile if necessary. In the [Webhook node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) assign a Header Auth credential with name `Authorization` and value `Bearer <separate random secret>`. Use a different secret of at least 24 characters. Check the node settings against your version before enabling. Restrict access to this workflow, its execution data and the table.
3. Set `N8N_AGENT_SYNC_URL` in the NectarOS service environment to the production webhook URL reachable from Debian and `N8N_AGENT_SYNC_KEY` to the secret without the Bearer prefix. Use HTTPS across hosts. Restart NectarOS. Select **Sync to n8n**, then approve on Today.
4. A receiving workflow must store one row per agent ID and return JSON with the matching `id` and `revision`. Other workflows can look up the row, parse `definition` and use its `agent` identifier with the NectarOS chat endpoint. The definition contains instructions and routing details, never API keys. Keep credentials in n8n's own credential store.

Check the revision under each agent after approving. A missing acknowledgement is an unconfirmed update. Check the receiving system before retrying. Archiving stops local selection and leaves existing external copies in place. Reassign searches and chat defaults before archiving.
