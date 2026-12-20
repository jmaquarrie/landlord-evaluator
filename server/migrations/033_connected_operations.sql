-- A confirmed recipe outcome is separate from an owner's decision to publish a booking.
ALTER TABLE recipe_calendar_events ADD COLUMN sync_approved_at timestamptz;
CREATE INDEX IF NOT EXISTS emails_reply_lookup ON emails(thread_ref,received_at) WHERE direction='in';
CREATE INDEX IF NOT EXISTS tasks_call_source ON tasks((data->>'callId')) WHERE data ? 'callId';
CREATE INDEX IF NOT EXISTS recipe_email_thread ON recipe_step_runs ((output->>'threadId')) WHERE output->>'provider'='hermes';
CREATE INDEX IF NOT EXISTS recipe_email_message ON recipe_step_runs ((output->>'messageId')) WHERE output->>'provider'='hermes';
