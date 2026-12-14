-- Tenancies (summary of what the letting agent manages) and company admin dates.
CREATE TABLE tenancies (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  tenants text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('upcoming', 'current', 'periodic', 'ended')),
  start_on date,
  fixed_term_end date,
  ended_on date,
  rent numeric(12,2),
  rent_frequency text NOT NULL DEFAULT 'monthly' CHECK (rent_frequency IN ('weekly', 'four_weekly', 'monthly', 'quarterly', 'annual')),
  rent_due_day integer CHECK (rent_due_day BETWEEN 1 AND 31),
  deposit numeric(12,2),
  deposit_scheme text,
  deposit_ref text,
  deposit_protected_on date,
  prescribed_info_on date,
  how_to_rent_on date,
  agent_contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  notes text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenancies_property ON tenancies (property_id);

-- Company filing dates. Filled from Companies House (free API key) or typed in.
ALTER TABLE entities
  ADD COLUMN accounts_due date,
  ADD COLUMN confirmation_due date,
  ADD COLUMN company_status text,
  ADD COLUMN admin_checked_at timestamptz;

INSERT INTO lists (key, items) VALUES
 ('deposit_schemes', '["DPS (custodial)","DPS (insured)","mydeposits","TDS (custodial)","TDS (insured)","SafeDeposits Scotland","Letting Protection Service Scotland","Other"]')
ON CONFLICT (key) DO NOTHING;

-- Alerts. Days are editable in Settings > Rules.
INSERT INTO settings (key, value) VALUES
 ('tenancy_alerts', '{"fixedTermEndingDays": 60, "depositProtectDays": 30, "rentToleranceGbp": 1}'),
 ('company_alerts', '{"accountsDays": 60, "confirmationDays": 30}');
