-- Letting agent watchdog: things to ask an agent about, found by fixed rules (domain/agentWatch.js).
CREATE TABLE agent_findings (
  id text PRIMARY KEY,
  key text NOT NULL UNIQUE,            -- what it is about, so the same thing is never raised twice
  kind text NOT NULL,                  -- rent | fee | extra_fee | duplicate | repair_limit | slow_repair | low_rent | statement
  agent_contact_id text REFERENCES contacts(id) ON DELETE CASCADE,
  property_id text REFERENCES properties(id) ON DELETE CASCADE,
  title text NOT NULL,
  detail text NOT NULL,                -- the figures, for the owner
  ask text NOT NULL,                   -- the question, for the agent
  amount numeric(12,2),
  href text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'sorted', 'gone')),
  approval_id text REFERENCES approvals(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_findings_open ON agent_findings (agent_contact_id) WHERE status = 'open';
CREATE TABLE agent_terms (
  contact_id text PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  fee_percent numeric(5,2) CHECK (fee_percent >= 0 AND fee_percent <= 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Needed to compare a rent with homes of the same size.
ALTER TABLE properties ADD COLUMN beds integer CHECK (beds BETWEEN 0 AND 30);

INSERT INTO settings (key, value) VALUES
 ('agent_watch', '{"newWithinDays": 120, "toleranceGbp": 1, "statementGraceDays": 10, "slowRepairDays": 28, "lowRentPercent": 10, "askAgainDays": 10, "replyDays": 7,
   "extraFeeWords": ["tenant find", "letting fee", "let fee", "set up", "setup", "renewal", "inventory", "check in", "check out", "referenc", "advert", "admin", "inspection", "deposit", "arrangement"]}')
ON CONFLICT DO NOTHING;
UPDATE settings SET value = '{
  "watchSubject": "A few questions about my properties",
  "watchBody": "Hi {{agent}},\n\nI have been through my records and have some questions:\n\n{{items}}\n\nCould you let me know by {{replyBy}}?\n\nThanks,\n{{signoff}}"
}'::jsonb || value
WHERE key = 'chaser_templates';
