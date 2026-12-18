-- Template copies are kept on each plan so deleting a starter is safe.
CREATE TABLE engagement_templates (
  id text PRIMARY KEY,
  name text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  cadence integer NOT NULL CHECK(cadence > 0),
  duration integer NOT NULL CHECK(duration > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO engagement_templates (id,name,subject,body,cadence,duration) VALUES
('stock','New listings','Any new listings to look at?', $mail$Hi {{first_name}},

I’m looking for {{buy_box}}. Do you have anything coming to market that might fit? An asking price, listing link and available viewing times would be helpful.

{{signature}}$mail$,14,90),
('lettings','Lettings update','Rental market update', $mail$Hi {{first_name}},

What changes are you seeing in achieved rents and time to let? Could you share a couple of recent local examples and flag any upcoming vacancies we should plan for?

{{signature}}$mail$,30,180),
('broker','Broker check-in','Refinance options', $mail$Hi {{first_name}},

Could you let me know if any changes to rates, fees or valuation criteria would affect my next refinance? Please flag any documents you need before we speak.

{{signature}}$mail$,28,112),
('works','Contractor progress','Works update and next steps', $mail$Hi {{first_name}},

Could you share a short progress update, any changes to the expected finish date, and decisions you need from me? Please quote separately for any extra work before starting it.

{{signature}}$mail$,7,42);

CREATE TABLE engagement_plans (
  id text PRIMARY KEY,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  recipient text NOT NULL,
  name text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  start_on date NOT NULL,
  end_on date NOT NULL CHECK(end_on>=start_on),
  cadence integer NOT NULL CHECK(cadence>0),
  next_on date,
  status text NOT NULL CHECK(status IN ('active','paused','finished','removed')),
  revision integer NOT NULL DEFAULT 1,
  last_approval_id text REFERENCES approvals(id),
  issue text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX engagement_due ON engagement_plans (next_on) WHERE status='active';
CREATE UNIQUE INDEX engagement_once ON approvals (dedupe_key) WHERE record_type='engagement';
