-- Notification center: allow snoozing notifications until a future timestamp (F-530).
-- When snoozed_until IS NOT NULL and snoozed_until <= now(), the notification reappears automatically.
ALTER TABLE notification_dismissals
  ADD COLUMN IF NOT EXISTS snoozed_until timestamptz;

CREATE INDEX IF NOT EXISTS notification_dismissals_snoozed
  ON notification_dismissals (user_key, snoozed_until)
  WHERE snoozed_until IS NOT NULL;
