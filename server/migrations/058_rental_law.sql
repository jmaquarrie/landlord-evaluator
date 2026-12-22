-- Rental law, England. Every rule was read on GOV.UK or legislation.gov.uk on 22 December 2026; the pages are in `sources`.
CREATE TABLE property_registrations (
  property_id text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  number text,
  registered_on date,
  details_on date,             -- certificates and tenancy details all given
  region text,                 -- only when the postcode can't say
  not_needed text,             -- why it doesn't have to be registered
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE landlord_registrations (
  entity_id text PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  number text,
  renews_on date,              -- one date for every property on the account
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tenancy_requests (
  id text PRIMARY KEY,
  tenancy_id text NOT NULL REFERENCES tenancies(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pet', 'rent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  data jsonb NOT NULL DEFAULT '{}',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenancy_requests_tenancy ON tenancy_requests (tenancy_id);
ALTER TABLE tenancies ADD COLUMN terms_given_on date;

INSERT INTO settings (key, value) VALUES
 ('rental_law', '{"registerFeeGbp": 65, "registerDetailsDays": 28, "registerRemindDays": 90, "renewalRemindDays": 30, "rentNoticeMonths": 2, "petReplyDays": 28, "petExtraDays": 7}'),
 ('rental_register', '{
   "checkedOn": "2026-12-22",
   "chargesFrom": "2027-11-15",
   "regions": [
     {"region": "West Midlands", "opens": "2026-12-15", "deadline": "2027-03-14"},
     {"region": "East of England", "opens": "2027-01-15", "deadline": "2027-04-14"},
     {"region": "East Midlands", "opens": "2027-02-15", "deadline": "2027-05-14"},
     {"region": "South East", "opens": "2027-03-15", "deadline": "2027-06-14"},
     {"region": "Yorkshire and The Humber", "opens": "2027-04-15", "deadline": "2027-07-14"},
     {"region": "North West", "opens": "2027-05-15", "deadline": "2027-08-14"},
     {"region": "North East", "opens": "2027-06-15", "deadline": "2027-09-14"},
     {"region": "London", "opens": "2027-07-15", "deadline": "2027-10-14"},
     {"region": "South West", "opens": "2027-08-15", "deadline": "2027-11-14"}
   ],
   "sources": {
     "register": "https://www.gov.uk/guidance/register-your-rental-property-service-guidance-for-landlords",
     "service": "https://www.gov.uk/register-your-rental-property",
     "rent": "https://www.gov.uk/guidance/renting-out-your-property-guidance-for-landlords-and-letting-agents/rent-increases",
     "rentLaw": "https://www.legislation.gov.uk/ukpga/1988/50/section/13",
     "pets": "https://www.legislation.gov.uk/ukpga/2025/26/section/11",
     "terms": "https://www.gov.uk/guidance/renting-out-your-property-guidance-for-landlords-and-letting-agents/tenancy-agreements-written-information-for-your-tenant",
     "grounds": "https://www.gov.uk/government/publications/grounds-for-possession-guidance-for-landlords-and-letting-agents/grounds-for-possession-guidance-for-landlords-and-letting-agents",
     "notice": "https://www.gov.uk/guidance/renting-out-your-property-guidance-for-landlords-and-letting-agents/giving-notice-to-evict-tenants",
     "relet": "https://www.legislation.gov.uk/ukpga/1988/50/section/16E"
   }
 }'),
 ('possession_grounds', '[
   {"ground": "1A", "label": "You want to sell", "mandatory": true, "months": 4, "protectedMonths": 12, "relet": true},
   {"ground": "1", "label": "You or close family will move in", "mandatory": true, "months": 4, "protectedMonths": 12, "relet": true},
   {"ground": "8", "label": "At least 3 months of rent owed", "mandatory": true, "days": 28, "note": "13 weeks if rent is weekly or fortnightly. It must be owed on the day of notice and at the hearing. Arrears caused by waiting for Universal Credit do not count."},
   {"ground": "10", "label": "Some rent owed", "days": 28},
   {"ground": "11", "label": "Rent is often late", "days": 28},
   {"ground": "12", "label": "Another tenancy term broken", "days": 14},
   {"ground": "13", "label": "Tenant let the property get worse", "days": 14},
   {"ground": "14", "label": "Antisocial behaviour", "days": 0, "courtDays": 14, "note": "You can apply to court straight away."},
   {"ground": "7A", "label": "Severe antisocial or criminal behaviour", "mandatory": true, "days": 0, "courtDays": 14, "note": "Needs a conviction, a breached order or a closure order. You can apply to court straight away."},
   {"ground": "6", "label": "Redevelop or demolish", "mandatory": true, "months": 4, "note": "Usually not in the first 6 months of the tenancy. The tenant must be unable to live there during the work."},
   {"ground": "4A", "label": "Student HMO needed for new students", "mandatory": true, "months": 4, "note": "Only for full-time students, in line with the academic year, and only if you told them in advance."},
   {"ground": "7", "label": "Tenant died and someone else inherited", "mandatory": true, "months": 2, "note": "Usually within 12 months of the death. Not against a partner who lived there."},
   {"ground": "7B", "label": "No right to rent", "mandatory": true, "days": 14, "note": "Only after a notice from the Home Office."},
   {"ground": "9", "label": "Suitable other home offered", "months": 2},
   {"ground": "15", "label": "Tenant damaged the furniture", "days": 14},
   {"ground": "17", "label": "False statement to get the tenancy", "days": 14}
 ]')
ON CONFLICT DO NOTHING;

-- Wording joins the other emails to the agent. Anything already edited is kept.
UPDATE settings SET value = '{
  "rentSubject": "Rent increase: {{property}}",
  "rentBody": "Hi {{agent}},\n\nI would like to raise the rent at {{property}} from {{from}} to {{to}}, starting on {{starts}}.\n\nPlease give the tenant Form 4A by {{giveBy}} at the latest, allowing time for post, and send me a copy with the date it was given. If you think the rent is above the market rate, let me know before you send it.\n\nThanks,\n{{signoff}}",
  "petSubject": "Pet request: {{property}}",
  "petBody": "Hi {{agent}},\n\nThe tenant at {{property}} asked on {{asked}} to keep {{pet}}. My answer is {{answer}}.{{reason}}\n\nPlease tell them in writing by {{due}} and send me a copy.\n\nThanks,\n{{signoff}}"
}'::jsonb || value
WHERE key = 'chaser_templates';

-- The register now has its own page, so the old placeholder check goes, unless someone has used it.
UPDATE settings SET value = (SELECT coalesce(jsonb_agg(r), '[]') FROM jsonb_array_elements(value) r WHERE r->>'key' <> 'prs_database')
 WHERE key = 'compliance_rules' AND NOT EXISTS (SELECT 1 FROM compliance_items WHERE rule_key = 'prs_database');
