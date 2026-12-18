-- In-app feedback: notes the owner leaves on any screen about changes they want.
-- Settings > Enhancements downloads them all as one file to hand to an AI agent.
CREATE TABLE feedback (
  id text PRIMARY KEY,
  number serial UNIQUE,                 -- short id shown as F-12
  page text NOT NULL,                   -- the screen, ids replaced: '#/property/:id/money'
  page_title text,                      -- 'Property › Money'
  route text,                           -- the exact address it was written on
  context text,                         -- the heading on screen then (a property or deal name)
  body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_page ON feedback (page);
