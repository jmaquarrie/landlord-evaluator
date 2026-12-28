-- The strategy planner (decision 219): the plan on screen for each person (no name), and the ones they saved by name.
CREATE TABLE strategy_plans (
  id text PRIMARY KEY,
  user_id text NOT NULL DEFAULT '',
  name text,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX strategy_plans_on_screen_idx ON strategy_plans (user_id) WHERE name IS NULL;
CREATE UNIQUE INDEX strategy_plans_name_idx ON strategy_plans (user_id, lower(name)) WHERE name IS NOT NULL;

-- Postcode districts the planner knows figures for. price: middle sold price of a terrace over three years to autumn
-- 2026 (HM Land Registry). rent: average a month, autumn 2026; `council` marks one that is for the whole council area.
-- `start`: the ones a new plan compares, with any others you own in. Each plan can add, change and remove its own.
INSERT INTO settings (key, value) VALUES ('strategy_areas', '{
  "start": ["FY1", "FY2", "FY3", "FY4", "FY5"],
  "known": {
    "FY1": {"name": "FY1 Central", "price": 85000, "rent": 640, "note": "Parts of central Blackpool need a landlord licence. Check the street with the council before you offer."},
    "FY2": {"name": "FY2 Bispham", "price": 128000, "rent": 763},
    "FY3": {"name": "FY3 Layton, Stanley Park", "price": 110000, "rent": 793},
    "FY4": {"name": "FY4 South Shore, Marton", "price": 108750, "rent": 700},
    "FY5": {"name": "FY5 Cleveleys, Thornton", "price": 135000, "rent": 738},
    "FY6": {"name": "FY6 Poulton-le-Fylde", "price": 147750, "rent": 945},
    "FY7": {"name": "FY7 Fleetwood", "price": 100000, "rent": 755, "council": true},
    "FY8": {"name": "FY8 Lytham St Annes", "price": 213500, "rent": 870},
    "PR1": {"name": "PR1 Preston, Deepdale", "price": 112500, "rent": 854},
    "PR2": {"name": "PR2 Fulwood, Ribbleton", "price": 134000, "rent": 919},
    "PR4": {"name": "PR4 Kirkham, Freckleton", "price": 157000, "rent": 882, "council": true},
    "PR5": {"name": "PR5 Bamber Bridge", "price": 135000, "rent": 970},
    "PR7": {"name": "PR7 Chorley", "price": 157500, "rent": 812, "council": true},
    "LA1": {"name": "LA1 Lancaster", "price": 160000, "rent": 837, "council": true},
    "LA3": {"name": "LA3 Heysham", "price": 145000, "rent": 867},
    "LA4": {"name": "LA4 Morecambe", "price": 139950, "rent": 821},
    "BB1": {"name": "BB1 Blackburn", "price": 110000, "rent": 797}
  }
}');
