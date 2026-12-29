-- Enhancements F-632, F-636, F-650
-- Numbered 112 so it does not collide with PR #182 (111_maestro.sql).

CREATE TABLE IF NOT EXISTS notification_urgent (
  user_key text NOT NULL,
  item_key text NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_key, item_key)
);

ALTER TABLE sales_invoices
  ADD COLUMN IF NOT EXISTS bank_transaction_id text REFERENCES bank_transactions(id) ON DELETE SET NULL;

ALTER TABLE recipes
  ADD COLUMN IF NOT EXISTS default_ai_agent text;
