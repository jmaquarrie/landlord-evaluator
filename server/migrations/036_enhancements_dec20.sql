-- Enhancements batch 2026-12-20 (F-92..F-131):
--   - Scoped weekly AI performance summaries (F-102)
--   - Property calendar target + generic calendar events & inbound sync (F-114)
--   - Email attention triage columns (F-127)
--   - Recipe one-shots, record attachment, AI stage review, disabled sample recipes (F-101, F-119, F-123, F-126, F-130, F-131)
--   - Settings seeds for BRR target IRR (F-92), deal stage meta (F-110), inbound calendar sync (F-114), project kanban columns (F-98)

-- F-102: Scoped weekly summaries (all / entity / property)
ALTER TABLE weekly_summaries
  ADD COLUMN IF NOT EXISTS scope_type text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS scope_id text NOT NULL DEFAULT '';
ALTER TABLE weekly_summaries DROP CONSTRAINT IF EXISTS weekly_summaries_week_key_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'weekly_summaries_week_scope_key'
  ) THEN
    ALTER TABLE weekly_summaries
      ADD CONSTRAINT weekly_summaries_week_scope_key UNIQUE (week_key, scope_type, scope_id);
  END IF;
END $$;

-- F-114: Calendar target on properties + generic events on viewings table
ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS calendar_target text;

ALTER TABLE viewings
  ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'viewing',
  ADD COLUMN IF NOT EXISTS calendar_target text,
  ADD COLUMN IF NOT EXISTS end_at timestamptz,
  ADD COLUMN IF NOT EXISTS external_event_id text,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'nectaros';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'viewings_event_type_check'
  ) THEN
    ALTER TABLE viewings
      ADD CONSTRAINT viewings_event_type_check CHECK (event_type IN ('viewing', 'event'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS viewings_external_event_unique
  ON viewings (external_event_id, source)
  WHERE external_event_id IS NOT NULL;

-- F-127: AI email attention flagging
ALTER TABLE emails
  ADD COLUMN IF NOT EXISTS needs_attention boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attention_level text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS attention_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'emails_attention_level_check'
  ) THEN
    ALTER TABLE emails
      ADD CONSTRAINT emails_attention_level_check CHECK (attention_level IN ('normal', 'urgent'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS emails_needs_attention
  ON emails (needs_attention, attention_level, received_at DESC)
  WHERE needs_attention = true;

-- F-101, F-119, F-123, F-126, F-130, F-131: Recipes & runs extensions
ALTER TABLE recipes
  ADD COLUMN IF NOT EXISTS is_one_shot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attached_record_type text,
  ADD COLUMN IF NOT EXISTS attached_record_id text,
  ADD COLUMN IF NOT EXISTS hidden_after timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE INDEX IF NOT EXISTS recipes_attached_record
  ON recipes (attached_record_type, attached_record_id)
  WHERE attached_record_type IS NOT NULL;

CREATE INDEX IF NOT EXISTS recipes_one_shot
  ON recipes (is_one_shot, hidden_after);

-- F-119: Sample recipes disabled by default
UPDATE recipes SET enabled = false WHERE is_example = true;

ALTER TABLE recipe_runs
  ADD COLUMN IF NOT EXISTS record_type text,
  ADD COLUMN IF NOT EXISTS record_id text,
  ADD COLUMN IF NOT EXISTS one_shot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_review jsonb;

CREATE INDEX IF NOT EXISTS recipe_runs_record
  ON recipe_runs (record_type, record_id)
  WHERE record_type IS NOT NULL;

-- Settings defaults
INSERT INTO settings (key, value) VALUES
  ('brr_targets', '{"targetIrr":0.20}'),
  ('deal_stage_meta', '{}'),
  ('calendar_inbound_sync', '{"enabled":false,"personalCalendarUrl":"","workCalendarUrl":"","webhookSecret":""}'),
  ('project_kanban_columns', '[{"id":"planning","label":"Planning"},{"id":"active","label":"Active"},{"id":"hold","label":"On hold"},{"id":"done","label":"Done"}]')
ON CONFLICT DO NOTHING;

-- Ensure agent_defaults includes a recipes key for F-126 AI stage review
UPDATE settings
  SET value = value || '{"recipes":""}'::jsonb
  WHERE key = 'agent_defaults' AND NOT (value ? 'recipes');
