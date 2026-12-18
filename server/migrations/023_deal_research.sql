-- Owner-managed postcode searches. No job runs until the owner configures it.
CREATE TABLE deal_searches (
  id text PRIMARY KEY,
  config jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  next_run_at timestamptz,
  running_id text,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deal_searches_due ON deal_searches (next_run_at) WHERE enabled AND NOT archived;

CREATE TABLE deal_search_runs (
  id text PRIMARY KEY,
  search_id text NOT NULL REFERENCES deal_searches(id),
  version integer NOT NULL,
  trigger_type text NOT NULL CHECK (trigger_type IN ('manual', 'scheduled')),
  actor text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL CHECK (status IN ('running', 'complete', 'partial', 'failed', 'cancelled')),
  report jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX deal_search_history ON deal_search_runs (search_id, started_at DESC);

-- One review decision per listing, even when multiple searches find it.
CREATE TABLE deal_candidates (
  id text PRIMARY KEY,
  listing_keys text[] NOT NULL,
  address_key text,
  listing jsonb NOT NULL,
  matches jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','shortlisted','dismissed','converted')),
  deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  price_history jsonb NOT NULL DEFAULT '[]',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deal_candidate_keys ON deal_candidates USING gin (listing_keys);
CREATE UNIQUE INDEX deal_candidate_address ON deal_candidates (address_key) WHERE address_key IS NOT NULL;
CREATE INDEX deal_candidate_status ON deal_candidates (status, first_seen_at DESC);

-- Site presets are suggestions. Owners choose sites and can supply other HTTPS search pages.
INSERT INTO settings (key,value) VALUES
  ('deal_research', '{
    "websites":["https://www.rightmove.co.uk/","https://www.zoopla.co.uk/","https://www.onthemarket.com/"],
    "intervalMinutes":1440,"resultsPerSite":10,"radiusMiles":3,
    "additionalTypes":["cottage","maisonette","studio","park home","land"]
  }')
ON CONFLICT DO NOTHING;
