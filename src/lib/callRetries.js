// Ringing again when nobody answers. Shared by the builder, outside agents and the engine.
export const MAX_RETRIES = 5;
export const RETRY_HOURS = 4;
/** Nobody spoke to us. A call that failed for another reason is not tried again: it may have gone through. */
export const UNANSWERED = ['no_answer', 'busy', 'voicemail'];

const whole = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0; };
export const retriesOf = (cfg) => whole(cfg?.retries, MAX_RETRIES);
/** Hours between tries: the step's own, or the usual gap in Settings. */
export const retryHours = (cfg, limits) => [cfg?.retryHours, limits?.callRetryHours].map(Number).find((n) => Number.isFinite(n) && n > 0 && n <= 168) || RETRY_HOURS;

/** Said wherever the call is described or approved, so it is clear one yes can ring more than once. */
export function retryText(cfg) {
  const n = retriesOf(cfg);
  if (!n) return '';
  const own = Number(cfg.retryHours) > 0 ? `${Number(cfg.retryHours)} hour${Number(cfg.retryHours) === 1 ? '' : 's'} apart` : 'with the usual gap from Settings between tries';
  return `If nobody answers, it rings up to ${n} more time${n === 1 ? '' : 's'}, ${own}.`;
}
