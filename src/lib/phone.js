// Whether this is a phone-width screen, for the few places that draw something else there.
import { useSyncExternalStore } from 'react';

const screen = (rule) => {
  const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(rule) : null);
  const watch = (tell) => { const q = query(); q?.addEventListener?.('change', tell); return () => q?.removeEventListener?.('change', tell); };
  return () => useSyncExternalStore(watch, () => Boolean(query()?.matches), () => false);
};

export const usePhone = screen('(max-width: 639px)');
/** Wide enough for the side menu, and so for the one bar along the top. */
export const useComputer = screen('(min-width: 1024px)');
