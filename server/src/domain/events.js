// Lightweight in-process event bus for real-time Server-Sent Events (/api/events).
const MAX_LISTENERS = 200;
const listeners = new Set();

/**
 * Subscribe to live server events. Returns an unsubscribe function.
 * @param {(event: { type: string, payload: object, ownerOnly: boolean, at: string }) => void} fn
 */
export function subscribeEvents(fn) {
  if (typeof fn !== 'function') return () => {};
  if (listeners.size >= MAX_LISTENERS) {
    // Drop oldest subscriber only if saturated to protect memory.
    const first = listeners.values().next().value;
    if (first) listeners.delete(first);
  }
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Broadcast an event to all connected SSE clients. Never throws.
 */
export function publishEvent(type, payload = {}, { ownerOnly = true } = {}) {
  if (!listeners.size) return;
  const event = {
    type: String(type || 'update'),
    payload: payload && typeof payload === 'object' ? payload : {},
    ownerOnly: Boolean(ownerOnly),
    at: new Date().toISOString(),
  };
  for (const fn of [...listeners]) {
    try {
      fn(event);
    } catch {
      // One slow or closed listener must never disrupt others or fail callers.
    }
  }
}

export function listenerCount() {
  return listeners.size;
}
