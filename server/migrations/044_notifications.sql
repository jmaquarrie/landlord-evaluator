-- Notification center: per-user dismissed notifications (hide-only; never alters underlying records).
CREATE TABLE IF NOT EXISTS notification_dismissals (
  user_key text NOT NULL,
  item_key text NOT NULL,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_key, item_key)
);

CREATE INDEX IF NOT EXISTS notification_dismissals_user
  ON notification_dismissals (user_key, dismissed_at DESC);
