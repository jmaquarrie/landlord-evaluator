-- Photos and files to read: what each one is, and the record changes it suggests. Nothing on a
-- record changes until the owner presses the button on the capture (server/src/domain/captures.js).
CREATE TABLE captures (
  id text PRIMARY KEY,
  source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'email')),
  note text,
  status text NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'review', 'filed', 'dismissed')),
  email_id text REFERENCES emails(id) ON DELETE SET NULL,
  attachment_ids text[] NOT NULL DEFAULT '{}',
  reading jsonb NOT NULL DEFAULT '{}',     -- { kind, property_id, rule_key, fields, summary, actions, checks, by }
  problem text,
  result jsonb,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX captures_open ON captures (created_at DESC) WHERE status IN ('reading', 'review');

INSERT INTO settings (key, value) VALUES
 ('capture', '{"fromEmail": true, "photosToAi": true, "reminderDaysBefore": 7}')
ON CONFLICT DO NOTHING;
