-- A provider accepting a request is not a completed conversation.
ALTER TABLE call_records DROP CONSTRAINT call_records_status_check,
  ADD CONSTRAINT call_records_status_check CHECK (status IN ('queued','completed','no_answer','voicemail','busy','failed'));
UPDATE call_records SET status='queued'
 WHERE provider='vapi' AND status='completed' AND duration_sec=0 AND transcript='[]'::jsonb
   AND summary LIKE 'Outbound one-shot call queued (%';
CREATE INDEX call_contact_history ON call_records(contact_id,started_at DESC);
CREATE INDEX call_property_history ON call_records(property_id,started_at DESC);
CREATE INDEX recipe_target_history ON recipe_audit_events ((detail->>'recordType'),(detail->>'recordId'),at DESC)
  WHERE type IN ('recipe.created','recipe.updated','recipe.deleted');
CREATE INDEX recipe_call_history ON recipe_audit_events ((detail->>'dealId'),(detail->>'callId'))
  WHERE type='call.one_shot_placed';
