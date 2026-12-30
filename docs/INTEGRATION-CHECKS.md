# Integration checks for 0.7.0

## Calls

Settings → Connections and Settings → Recipes use the same saved Vapi configuration. Checking resources makes read-only requests for phone numbers and assistants. Opening Calls checks local settings only. A missing saved ID means it was absent from the response. Confirm the account, phone and assistant in Vapi before changing anything.

The recipe worker handles scheduled runs and collects outbound call results for up to 24 hours. During that window history import leaves queued calls to the worker, including after a server outage. On a private installation this can work without an inbound webhook. Incoming triggers need public HTTPS, a matching secret and routing in Vapi.

Under Recipes, compare the last verified report and transcript with an existing completed call. Investigate history-only calls and calls outside the recovery window directly in Vapi before considering another call. A successful configuration check alone cannot verify delivery or the content of a conversation.

## Calendar

With outbound sync enabled, saving, editing or deleting a local viewing starts a background job. The local change can succeed even if n8n is unavailable. A warning means to check the latest n8n execution and destination calendar before sending again. A successful HTTP response confirms webhook acceptance only.

Repeated manual requests share the running job. Changes arriving during a send share a follow-up job that reads fresh calendar data after the first job succeeds. If the first delivery is uncertain, queued changes stop. A changed destination or disabled sync also stops automatic delivery. Only status reads retry after a connection failure. A restart loses the short-lived receipts.

## Verification

Use synthetic provider fixtures for automated tests. On the installation, verify the intended account and worker, inspect recent receipts, and use a dedicated test calendar for any live send. This release needs no migration, new service or change to approval policy.
