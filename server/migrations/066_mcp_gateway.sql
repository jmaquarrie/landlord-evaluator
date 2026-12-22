-- Read-only access for outside AI agents (server/src/mcp/gateway.js, docs/MCP.md).
-- Off until an owner switches it on. It listens on its own port, only when MCP_PORT is set.
CREATE TABLE mcp_gateway (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO mcp_gateway (id) VALUES (1);

-- One key for each agent. Only a hash is kept, so a key can't be read back or recovered.
CREATE TABLE mcp_keys (
  id text PRIMARY KEY,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  hint text NOT NULL,
  areas text[] NOT NULL,
  entity_ids text[] NOT NULL,
  created_by text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  uses integer NOT NULL DEFAULT 0
);

ALTER TABLE app_logs DROP CONSTRAINT app_logs_source_check;
ALTER TABLE app_logs ADD CONSTRAINT app_logs_source_check CHECK (source IN ('app', 'server', 'job', 'service', 'mcp'));
