-- Refurb costs from past projects, deal reviews, incorporation check, vendor outreach letters.

-- Vendor outreach: a campaign is one letter sent to a list of addresses.
CREATE TABLE outreach_campaigns (
  id text PRIMARY KEY,
  name text NOT NULL,
  letter text NOT NULL DEFAULT '',
  notes text,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outreach_targets (
  id text PRIMARY KEY,
  campaign_id text NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
  address text NOT NULL,
  postcode text,
  owner_name text,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'to_send'
    CHECK (status IN ('to_send', 'sent', 'replied', 'interested', 'not_interested', 'deal', 'returned', 'do_not_contact')),
  sends integer NOT NULL DEFAULT 0,
  sent_on date,
  follow_up_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outreach_targets_campaign ON outreach_targets (campaign_id);

INSERT INTO settings (key, value) VALUES
 -- Which money lines count as refurb spend when learning from past projects.
 ('refurb_history', '{"excludeCategories": ["Rent", "Letting agent fees", "Mortgage interest", "Insurance", "Council tax", "Utilities", "Legal and professional", "Stamp duty"]}'),
 -- Personal vs company for a personally held property. Dividend rates from 6 April 2026.
 ('incorporation', '{"companyRatePremiumPercent": 0.75, "companyRunningCostGbp": 1200, "legalCostGbp": 2500,
   "dividendAllowanceGbp": 500, "dividendBasicPercent": 10.75, "dividendHigherPercent": 35.75, "dividendAdditionalPercent": 39.35,
   "extractPercent": 0}'),
 -- Outreach letters: who they come from, and when to send the next letter.
 ('outreach', '{"followUpDays": 42, "maxSends": 3, "senderName": "", "senderPhone": "", "senderEmail": "", "senderAddress": ""}');

-- Letters show on a contact's timeline.
UPDATE lists SET items = items || '["letter"]'::jsonb WHERE key = 'activity_kinds' AND NOT (items ? 'letter');
