-- Phase 3: listing intake, rent comparables, contact timeline and follow-ups, which entity should buy.

-- Deals from portal alerts: one row per listing, matched again by portal + listing id.
ALTER TABLE deals ADD COLUMN listing_key text;
CREATE UNIQUE INDEX deals_listing_key ON deals (listing_key) WHERE listing_key IS NOT NULL;

-- Asking rents seen in to-let alerts (or typed in), for rent estimates by postcode sector and beds.
CREATE TABLE rent_comparables (
  id text PRIMARY KEY,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('email', 'manual', 'agent', 'portal')),
  listing_key text UNIQUE,
  url text,
  address text,
  postcode text,
  sector text,
  beds integer,
  property_type text,
  rent_monthly numeric(10,2) NOT NULL CHECK (rent_monthly > 0),
  seen_on date NOT NULL DEFAULT CURRENT_DATE,
  let_agreed boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rent_comparables_sector ON rent_comparables (sector, beds, seen_on DESC);

-- Timeline on a contact: calls, emails, meetings, viewings, offers, notes.
CREATE TABLE contact_activities (
  id text PRIMARY KEY,
  contact_id text NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'note',
  direction text CHECK (direction IN ('in', 'out')),
  happened_at timestamptz NOT NULL DEFAULT now(),
  summary text NOT NULL,
  deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contact_activities_contact ON contact_activities (contact_id, happened_at DESC);

-- Follow-ups: every N days (per contact, else the cadence for its kind), or a set date.
ALTER TABLE contacts
  ADD COLUMN follow_up_days integer CHECK (follow_up_days IS NULL OR follow_up_days >= 0),
  ADD COLUMN next_follow_up_on date;

-- Other taxable income per person, for the marginal rate in "which entity should buy".
ALTER TABLE people ADD COLUMN other_income numeric(12,2);

INSERT INTO lists (key, items) VALUES
 ('activity_kinds', '["call", "email", "meeting", "viewing", "offer", "message", "note"]')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES
 ('follow_up_cadences', '{"Estate agent": 14, "Letting agent": 30, "Broker": 30, "Lender": 90, "Tradesperson": 60, "JV partner": 30, "Private lender": 60, "Vendor": 7}'),
 ('listing_intake', '{"longListedDays": 90, "rentCompMonths": 12, "minRentComps": 3}'),
 ('digest', '{"minScore": 40, "maxItems": 25, "hours": 24}');
