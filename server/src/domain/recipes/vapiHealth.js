// Both settings screens use the same evidence. A resource lookup is not a test call.
import { VAPI_RECOVERY_MS } from './vapiWindow.js';
import { publicUrl } from '../publicUrl.js';
import { fetchVapiResources, getProviderSecrets, recipeProviderSettings, vapiCallback } from './providers.js';

export async function vapiHealth({ db, env = process.env, fetchImpl, check = false, runRecipes = false }) {
  const [cfg, secrets] = await Promise.all([recipeProviderSettings(db, env), getProviderSecrets(db, env)]);
  const callback = vapiCallback(publicUrl(db, env));
  const signed = Boolean(callback && secrets.vapiWebhookSecret);
  const live = cfg.calls === 'vapi';
  const configured = Boolean(secrets.vapiApiKey);
  const checks = [
    ['Calls', live ? 'Vapi selected' : 'Simulated'],
    ['Recipe worker', runRecipes ? 'Enabled' : 'Off'],
    ['Outbound results', !live ? 'Simulated' : signed ? 'Signed callback configured' : runRecipes ? 'Polling Vapi' : 'No result collection'],
    ['Inbound triggers', signed ? 'Check routing in Vapi' : 'Need HTTPS and a webhook secret'],
  ];
  const status = { configured, live, callback, signed, checks, assistants: [], phoneNumbers: [], issues: [], checked: false };
  if (live && !configured) status.issues.push('Add the Vapi API key.');
  if (live && !cfg.vapiPhoneNumberId) status.issues.push('Select a Vapi phone number.');
  if (live && !runRecipes) status.issues.push('Enable the recipe worker for scheduled calls and result recovery.');
  if (live && cfg.vapiInboundAssistantId && !signed) status.issues.push('Set an HTTPS public address and webhook secret for incoming calls.');
  if (configured && check) {
    try {
      Object.assign(status, await fetchVapiResources({ apiKey: secrets.vapiApiKey, fetchImpl }));
      status.checked = true;
      for (const [label, id, rows, fallback] of [
        ['Phone number', cfg.vapiPhoneNumberId, status.phoneNumbers, 'Missing'],
        ['Outbound assistant', cfg.vapiAssistantId, status.assistants, 'Built-in'],
        ['Inbound assistant', cfg.vapiInboundAssistantId, status.assistants, 'Built-in'],
      ]) {
        const found = id && rows.some(r => r.id === id);
        checks.push([label, !id ? fallback : found ? 'Found' : 'Not returned']);
        if (id && !found) status.issues.push(`Check the saved ${label.toLowerCase()}. Vapi did not return it.`);
      }
    } catch (error) {
      // Never expose raw provider responses, URL parameters or transport errors.
      status.error = /^Vapi (assistants|phone numbers) error \(\d{3}\)$/.test(error.message)
        ? error.message : 'Could not verify Vapi resources. Check the key and server connection.';
      status.issues.push(status.error);
    }
  }
  return status;
}

export async function callEvidence(db) {
  const { rows: [last] } = await db.query(`SELECT
    max(verified_report_at) AS report,
    max(verified_report_at) FILTER (WHERE jsonb_array_length(transcript)>0) AS transcript,
    count(*) FILTER (WHERE history_only AND started_at > now() - interval '7 days'
      AND started_at + make_interval(secs => duration_sec) < now() - interval '15 minutes')::int AS undelivered,
    count(*) FILTER (WHERE verified_report_at > now() - interval '7 days')::int AS delivered,
    count(*) FILTER (WHERE status='queued' AND started_at <= $1)::int AS expired,
    count(*) FILTER (WHERE status='queued' AND started_at > $1)::int AS pending
    FROM call_records WHERE provider='vapi'`, [new Date(Date.now() - VAPI_RECOVERY_MS).toISOString()]);
  return last;
}
