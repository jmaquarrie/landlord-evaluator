-- Message approval (decision 246): who let a message go, and that it is still the one they saw.
--   way           the switch in Settings › Message approval that covers it (domain/sendGate.js)
--   released_by   'person' approved it, or the 'setting' or an 'override' on its recipe let it go
--   approved_hash the message as it was when it was let go
ALTER TABLE approvals ADD COLUMN way text;
ALTER TABLE approvals ADD COLUMN released_by text CHECK (released_by IN ('person', 'setting', 'override'));
ALTER TABLE approvals ADD COLUMN approved_hash text;
-- One approval given before a recipe step covers one message, once.
ALTER TABLE approvals ADD COLUMN covered_by text;
CREATE UNIQUE INDEX approvals_covered_by ON approvals (covered_by) WHERE covered_by IS NOT NULL;

CREATE FUNCTION message_hash(payload jsonb, files text[]) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT md5(payload::text || coalesce(array_to_string(files, ','), '')) $$;

-- Already approved before this existed.
UPDATE approvals SET
  released_by = CASE WHEN decided_by = 'autopilot' THEN 'setting' ELSE 'person' END,
  approved_hash = message_hash(payload, file_ids)
 WHERE status IN ('approved', 'done', 'failed') AND decided_at IS NOT NULL;
UPDATE approvals SET way = CASE
    WHEN autonomy_tier IS NOT NULL AND payload ? 'maintenance' THEN CASE WHEN payload->'maintenance'->>'step' = 'accept' THEN 'auto_quotes' ELSE 'auto_repairs' END
    WHEN autonomy_tier IS NOT NULL THEN 'auto_chasers'
    WHEN record_type = 'recipe_run' THEN 'recipe_email'
    ELSE 'outside' END
 WHERE kind IN ('email', 'message', 'call');

-- The last line of defence: whatever the code does, a message can't become approved without saying who
-- let it go, and can't be changed afterwards.
CREATE FUNCTION guard_message_release() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND NEW.kind IN ('email', 'message', 'call') THEN
    IF NEW.released_by IS NULL THEN
      RAISE EXCEPTION 'This message has not been approved';
    END IF;
    IF TG_OP = 'INSERT' OR OLD.status = 'pending' THEN
      NEW.approved_hash := message_hash(NEW.payload, NEW.file_ids);
    ELSIF NEW.approved_hash IS DISTINCT FROM message_hash(NEW.payload, NEW.file_ids) OR NEW.approved_hash IS DISTINCT FROM OLD.approved_hash THEN
      RAISE EXCEPTION 'An approved message cannot be changed';
    END IF;
  ELSIF NEW.status = 'pending' THEN
    NEW.released_by := NULL;
    NEW.approved_hash := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approvals_message_release BEFORE INSERT OR UPDATE ON approvals
  FOR EACH ROW EXECUTE FUNCTION guard_message_release();

-- "Send without asking me" on one recipe or one shot: who accepted the warning, when, and for which steps.
ALTER TABLE recipes ADD COLUMN send_override jsonb;
-- Started by an outside program, so no switch and no override lets its messages go unasked.
ALTER TABLE recipe_runs ADD COLUMN outside boolean NOT NULL DEFAULT false;

-- An email approval no longer covers later runs.
UPDATE recipe_email_approvals SET revoked_at = now() WHERE revoked_at IS NULL;

-- What was chosen under Autonomy tiers in Autopilot moves here unchanged.
INSERT INTO settings (key, effective_from, value)
SELECT 'message_approval', '1900-01-01', jsonb_build_object(
  'ways', jsonb_build_object(
    'direct_whatsapp', 'send', 'direct_email', 'send', 'direct_call', 'send',
    'direct_rent', 'ask', 'direct_agents', 'ask', 'direct_signing', 'ask',
    'recipe_email', 'ask', 'recipe_text', 'ask', 'recipe_call', 'ask', 'recipe_whatsapp', 'ask',
    'auto_chasers', coalesce(CASE t->>'routineChasers' WHEN 'auto' THEN 'send' WHEN 'undo' THEN 'undo' END, 'ask'),
    'auto_repairs', coalesce(CASE t->>'repairFollowUps' WHEN 'undo' THEN 'undo' END, 'ask'),
    'auto_quotes', coalesce(CASE t->>'repairSmallQuotes' WHEN 'undo' THEN 'undo' END, 'ask'),
    'auto_outreach', 'ask', 'assistant', 'ask'),
  'places', jsonb_build_object('telegram', true, 'links', false))
FROM (SELECT (SELECT value->'tiers' FROM settings WHERE key = 'autopilot' ORDER BY effective_from DESC LIMIT 1) AS t) s
ON CONFLICT (key, effective_from) DO NOTHING;
