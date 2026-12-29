-- Property Maestro periodic portfolio & property-management snapshots and default settings.
CREATE TABLE IF NOT EXISTS maestro_snapshots (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  trigger text NOT NULL DEFAULT 'manual',
  via text NOT NULL DEFAULT 'rules',
  agent_id text,
  headline text,
  summary text,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  synthesis jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS maestro_snapshots_created_at_idx ON maestro_snapshots (created_at DESC);

INSERT INTO settings (key, effective_from, value)
VALUES (
  'maestro',
  '2020-01-01',
  '{
    "enabled": true,
    "syncHours": 4,
    "useAiSynthesis": true,
    "voiceProvider": "browser",
    "voiceRate": 1.0,
    "voiceAutoListen": false,
    "ttsUrl": "",
    "ttsModel": "tts-1",
    "ttsVoice": "onyx"
  }'::jsonb
)
ON CONFLICT (key, effective_from) DO NOTHING;
