// Lightweight floating toast notifications shown by AppStatusBar.
// Safe to call from anywhere without a React provider.

let seq = 0;

/** The same word after every save or delete, once the form has closed. A save that fails says so in the form instead. */
export const toastSaved = (word = 'Saved') => showToast(word, { tone: 'success', duration: 2500 });

/**
 * Show a temporary toast message.
 * @param {string} message
 * @param {{ tone?: 'neutral' | 'success' | 'warning' | 'danger', action?: { label: string, onClick: () => void } | null, duration?: number }} [opts]
 */
export function showToast(message, { tone = 'neutral', action = null, duration = 4000 } = {}) {
  if (typeof window === 'undefined' || !message) return;
  const id = `t_${Date.now()}_${++seq}`;
  window.dispatchEvent(new CustomEvent('nectar:toast', {
    detail: { id, message: String(message), tone, action, duration },
  }));
}
