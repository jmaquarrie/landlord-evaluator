-- Selective licences: a council area in `area_rules` now says what its licence costs, how long it lasts and
-- which wards it covers, and a property inside one gets a licence check beside its certificates.
-- area_id is the area in `area_rules` the check came from. cost is what was really paid; blank means the area's fee.
ALTER TABLE compliance_items ADD COLUMN IF NOT EXISTS cost numeric(14,2);
ALTER TABLE compliance_items ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE compliance_items ADD COLUMN IF NOT EXISTS area_id text;

-- Each area needs an id that stays the same when its name or postcodes are edited.
UPDATE settings SET value = (SELECT coalesce(jsonb_agg(CASE WHEN r ? 'id' THEN r ELSE r || jsonb_build_object('id', gen_random_uuid()::text) END ORDER BY n), '[]')
                               FROM jsonb_array_elements(value) WITH ORDINALITY AS x(r, n))
 WHERE key = 'area_rules' AND jsonb_typeof(value) = 'array';

-- Blackpool's inner area scheme, from the council's own pages. Left out if the owner already keeps one for it.
UPDATE settings SET value = value || '[{"id": "blackpool-inner-2025", "kind": "selective_licensing", "label": "Blackpool inner area licence", "match": "FY1, FY2, FY3, FY4",
   "wards": "Bloomfield, Brunswick, Claremont, Talbot, Tyldesley, Victoria, Warbreck, Waterloo", "fee": 772, "years": 5, "from": "2025-04-01", "until": "2030-03-31",
   "url": "https://www.blackpool.gov.uk/business/licensing-and-permits/housing-licences/housing-licence-fees",
   "notes": "£200 off if the home meets the Blackpool Standard, or £100 off with an EPC of A to C"}]'::jsonb
 WHERE key = 'area_rules' AND jsonb_typeof(value) = 'array'
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(value) r WHERE r->>'kind' = 'selective_licensing' AND (r->>'label' ILIKE '%blackpool%' OR r->>'match' ILIKE 'FY%'));

-- `area` limits a check to properties inside an area of that kind.
UPDATE settings SET value = value || '[{"key": "selective_licence", "label": "Selective licence", "intervalMonths": 60, "area": "selective_licensing", "letOnly": true,
   "nations": ["england", "wales"], "strategies": ["single_let", "hmo", "other"], "words": ["selective licensing", "licence to let", "property licence"], "remindDays": [60, 30]}]'::jsonb
 WHERE key = 'compliance_rules' AND jsonb_typeof(value) = 'array' AND NOT (value @> '[{"key": "selective_licence"}]'::jsonb);
