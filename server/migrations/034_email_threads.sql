ALTER TABLE emails
  ADD COLUMN linked_project_id text REFERENCES projects(id) ON DELETE SET NULL,
  ADD COLUMN provider_thread text,
  ADD COLUMN following boolean NOT NULL DEFAULT false,
  ADD COLUMN resolved boolean NOT NULL DEFAULT false,
  ADD COLUMN reply_kind text CHECK (reply_kind IN ('automatic','bounce')),
  DROP CONSTRAINT emails_message_id_key;

CREATE UNIQUE INDEX emails_mailbox_message ON emails(message_id,lower(coalesce(mailbox,'')));
UPDATE emails SET following=true WHERE direction='out' AND thread_ref IS NOT NULL;

CREATE INDEX emails_provider_thread ON emails(provider_thread,lower(mailbox)) WHERE provider_thread IS NOT NULL;

-- Preserve in-flight Hermes waits from before delivery receipts were stored in Email.
INSERT INTO emails (id,message_id,thread_ref,direction,from_address,to_addresses,
                    subject,property_id,received_at,status,following)
SELECT 'receipt-' || s.id,s.output->>'messageId',s.output->>'threadId','out','Hermes',
       ARRAY(SELECT lower(value) FROM jsonb_array_elements_text(s.output->'to')),
       s.output->>'subject',r.property_id,coalesce(s.finished_at,s.created_at),'read',true
FROM recipe_step_runs s JOIN recipe_runs r ON r.id=s.run_id
WHERE NOT r.dry_run AND r.status IN ('running','waiting','paused','awaiting_approval')
  AND s.status='succeeded' AND s.output->>'provider'='hermes'
  AND jsonb_typeof(s.output->'to')='array'
  AND s.output->>'messageId' IS NOT NULL AND s.output->>'threadId' IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM emails e WHERE e.message_id=s.output->>'messageId')
ON CONFLICT DO NOTHING;
