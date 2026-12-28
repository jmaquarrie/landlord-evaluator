// Whether this is a phone-width screen, for the few places that draw something else there.
import { useSyncExternalStore } from 'react';

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 639px)') : null);
const watch = (tell) => { const q = query(); q?.addEventListener?.('change', tell); return () => q?.removeEventListener?.('change', tell); };

export const usePhone = () => useSyncExternalStore(watch, () => Boolean(query()?.matches), () => false);
