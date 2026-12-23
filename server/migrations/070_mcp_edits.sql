-- What each outside agent may add and change, by kind of record (server/src/mcp/edit.js).
-- Empty for every key that already exists, so they stay read-only until an owner says otherwise.
ALTER TABLE mcp_keys ADD COLUMN edits text[] NOT NULL DEFAULT '{}';
