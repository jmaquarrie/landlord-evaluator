// The switches in Settings › Message approval. The server reads the same list (domain/sendGate.js), so a
// way of sending can't be on the page and not in the check, or the other way round.
//   to turn a new way of sending on: add it here, then pass its key as `way` where the message is made.
export const WAY_GROUPS = [
  { id: 'direct', title: 'You send it', hint: 'You write it and press Send yourself.', ways: [
    { key: 'direct_whatsapp', label: 'WhatsApp', hint: 'From the WhatsApp page or a contact', fresh: 'send' },
    { key: 'direct_email', label: 'Email', hint: 'New emails, replies and invoices', fresh: 'send' },
    { key: 'direct_call', label: 'Assistant call', hint: 'Calls you start from Calls, a contact or a deal', fresh: 'send' },
    { key: 'direct_rent', label: 'Rent chases and tenancy requests', hint: 'Late rent, pet requests and rent rises', fresh: 'ask' },
    { key: 'direct_agents', label: 'Questions to letting agents', hint: 'Sent from Letting agents', fresh: 'ask' },
    { key: 'direct_signing', label: 'Documents to sign', hint: 'The email with the signing link', fresh: 'ask' },
  ] },
  { id: 'recipe', title: 'A recipe sends it', hint: 'Every recipe and one-shot, in every run.', ways: [
    { key: 'recipe_email', label: 'Email', fresh: 'ask' },
    { key: 'recipe_text', label: 'Text message', fresh: 'ask' },
    { key: 'recipe_call', label: 'Assistant call', fresh: 'ask' },
    { key: 'recipe_whatsapp', label: 'WhatsApp', hint: 'Recipes can’t send WhatsApp yet. This is ready for when they can.', fresh: 'ask' },
  ] },
  { id: 'auto', title: 'NectarOS sends it for you', hint: 'Written from your templates, without you pressing anything.', ways: [
    { key: 'auto_chasers', label: 'Certificate and repair chasers', hint: 'To your letting agents', fresh: 'ask', timed: true },
    { key: 'auto_repairs', label: 'Repair follow-ups', hint: 'Asking for a quote, a date or photos', fresh: 'ask', timed: true },
    { key: 'auto_quotes', label: 'Accepting small repair quotes', hint: 'Only quotes under your limit in Autopilot', fresh: 'ask', timed: true },
    { key: 'auto_outreach', label: 'Outreach', hint: 'Emails planned in Engagement', fresh: 'ask', timed: true },
  ] },
  { id: 'ai', title: 'AI or another program writes it', ways: [
    { key: 'assistant', label: 'Maestro and suggested replies', hint: 'Only the owner can release these in NectarOS', fresh: 'ask', fixed: true },
    { key: 'outside', label: 'Hermes, n8n and outside agents', hint: 'This can’t be turned off', fresh: 'ask', fixed: true },
  ] },
];
export const WAYS = WAY_GROUPS.flatMap((g) => g.ways.map((w) => ({ ...w, group: g.id })));
export const wayOf = (key) => WAYS.find((w) => w.key === key) || null;

export const PLACES = [
  { key: 'app', label: 'NectarOS, signed in', hint: 'Including alerts on your phone', fixed: true },
  { key: 'telegram', label: 'Telegram buttons', hint: 'Anyone holding your phone unlocked could press them' },
  { key: 'links', label: 'Links and buttons in ntfy, n8n or Home Assistant', hint: 'They work without signing in' },
];

/** What a way of sending does: 'ask', 'undo' (after a wait) or 'send'. Anything not understood asks. */
export function modeOf(cfg, key) {
  const way = wayOf(key);
  const v = cfg?.ways?.[key];
  if (!way || way.fixed) return 'ask';
  if (v === 'send') return 'send';
  return v === 'undo' && way.timed ? 'undo' : 'ask';
}
export const cleanMessageApproval = (raw) => ({
  ways: Object.fromEntries(WAYS.filter((w) => !w.fixed).map((w) => [w.key, modeOf(raw, w.key)])),
  places: { telegram: raw?.places?.telegram === true, links: raw?.places?.links === true },
});
