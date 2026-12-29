-- Read-only operational checks. Outputs aggregate counts, never message bodies or recipient data.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- Server timings already collected in History. Group by route template without error text or IDs.
WITH requests AS (
  SELECT split_part(message, ' ', 1) AS verb, split_part(message, ' ', 2) AS route, ms, level
  FROM app_logs WHERE source='server' AND at >= now()-interval '24 hours' AND ms IS NOT NULL
)
SELECT verb,route,count(*) AS requests,count(*) FILTER (WHERE level='error') AS errors,
  percentile_disc(0.5) WITHIN GROUP (ORDER BY ms) AS p50_ms,
  percentile_disc(0.95) WITHIN GROUP (ORDER BY ms) AS p95_ms
FROM requests WHERE route IN ('/api/today','/api/today/boxes','/api/today/briefing',
  '/api/whatsapp/threads','/api/whatsapp/threads/:phone','/api/rent-ledger/sync',
  '/api/properties/:id','/api/properties/:id/floor-plan','/api/strategy')
GROUP BY verb,route ORDER BY p95_ms DESC;

SELECT count(*) AS queued_calls,
  count(*) FILTER (WHERE started_at <= now()-interval '24 hours') AS outside_poll_window,
  count(*) FILTER (WHERE last_polled_at IS NULL) AS never_polled
FROM call_records WHERE provider='vapi' AND status='queued';

SELECT count(*) AS signed_without_certificate FROM signing_requests
WHERE status='signed' AND certificate_attachment_id IS NULL;
SELECT count(*) AS files_waiting, max(attempts) AS most_attempts FROM pending_file_removals;
SELECT count(*) AS in_flight, sum(amount) AS reserved_gbp FROM ai_reservations WHERE expires_at > now();

COMMIT;
