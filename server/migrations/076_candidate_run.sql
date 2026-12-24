-- Which run of a search found a listing, so one run's finds share a notification and a page (F-490).
ALTER TABLE deal_candidates ADD COLUMN found_run text REFERENCES deal_search_runs(id) ON DELETE SET NULL;
-- Listings already here: the run was going when they were first seen, and is one of the searches that matched.
UPDATE deal_candidates c SET found_run = (
  SELECT r.id FROM deal_search_runs r
   WHERE c.matches ? r.search_id AND c.first_seen_at BETWEEN r.started_at AND r.finished_at + interval '1 minute'
   ORDER BY r.started_at DESC LIMIT 1);
CREATE INDEX deal_candidates_run ON deal_candidates (found_run);
