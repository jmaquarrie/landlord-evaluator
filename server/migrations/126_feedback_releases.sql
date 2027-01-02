CREATE TABLE feedback_releases (
  pr integer PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bank_previous_expense ON bank_transactions(bank_account_id,md5(description),dated_on DESC) WHERE amount<0 AND fa_explained AND unexplained_amount=0;
