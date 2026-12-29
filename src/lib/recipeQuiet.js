// Shared helper for recipe step quiet/silence alerts (F-636, F-648).
// Quiet defaults to true for every step except external communications (calls, emails, SMS, WhatsApp).

export const EXTERNAL_COMMS_STEP_TYPES = new Set([
  'email.send',
  'email.reply',
  'sms.send',
  'call.place',
  'call.make',
  'whatsapp.send',
]);

export function isExternalCommsStep(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!t) return false;
  return EXTERNAL_COMMS_STEP_TYPES.has(t) || /^(email\.(send|reply)|sms\.|call\.|whatsapp\.send)/.test(t);
}

export function isStepQuiet(step) {
  if (typeof step?.quiet === 'boolean') return step.quiet;
  if (typeof step?.config?.quiet === 'boolean') return step.config.quiet;
  return !isExternalCommsStep(step?.type);
}
