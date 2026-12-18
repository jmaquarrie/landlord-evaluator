-- Retain current behaviour for installed mail integrations. The optional
-- sent-folder instruction only applies to agents that read email_settings.
UPDATE settings SET value = '{"followUpDays":0,"includeSent":false}'::jsonb || value
WHERE key='email' AND (NOT (value ? 'followUpDays') OR NOT (value ? 'includeSent'));

CREATE INDEX emails_by_mailbox_thread ON emails (thread_ref, lower(mailbox), received_at DESC)
WHERE thread_ref IS NOT NULL;
