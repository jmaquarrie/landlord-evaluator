-- The daily brief and phone alerts (server/src/domain/brief.js, push.js).
-- `points` rank the brief: a starting score for each kind, then more for the deadline and the money at stake.
INSERT INTO settings (key, value) VALUES ('daily_brief', '{
 "items": 5, "urgentDays": 3, "laterDays": 3, "notUsefulDays": 90, "minGainGbp": 1000,
 "briefAt": "07:30", "quietFrom": "21:00", "quietTo": "07:30",
 "points": {
  "deposit": 45, "compliance": 40, "rental_rule": 38, "filing": 38, "email_urgent": 60, "call_urgent": 60,
  "insurance": 30, "loan": 25, "payment_missing": 25, "maintenance": 22, "agent_watch": 15, "email": 14, "recipe": 14,
  "tenancy": 12, "scan": 12, "advice": 12, "task": 10, "details": 10, "follow_up": 5,
  "late": 30, "today": 25, "days3": 20, "days7": 15, "days30": 8,
  "highPriority": 10, "money5000": 20, "money1000": 15, "money250": 8, "notUseful": 8
 }}');

-- What each person said about an item: not now (back on `until`), or not useful (that kind ranks lower).
CREATE TABLE brief_feedback (
  id text PRIMARY KEY,
  user_key text NOT NULL,
  item_key text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  choice text NOT NULL CHECK (choice IN ('later', 'not_useful')),
  until date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_key, item_key)
);

-- Phones and computers that asked for alerts. The address and keys are stored encrypted (APP_SECRET).
CREATE TABLE push_devices (
  id text PRIMARY KEY,
  user_key text NOT NULL,
  user_id text REFERENCES users(id) ON DELETE CASCADE,
  endpoint_hash text NOT NULL UNIQUE,
  subscription text NOT NULL,
  label text NOT NULL,
  brief boolean NOT NULL DEFAULT true,
  urgent boolean NOT NULL DEFAULT true,
  decisions boolean NOT NULL DEFAULT true,
  details boolean NOT NULL DEFAULT false,
  last_sent_at timestamptz,
  stopped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user ON push_devices (user_key);

-- Each thing is sent to a person once.
CREATE TABLE push_sent (
  user_key text NOT NULL,
  item_key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_key, item_key)
);
