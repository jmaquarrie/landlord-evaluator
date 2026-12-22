// "Done" with an Undo button for a few seconds, for a change made with one tap (F-346).
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { TextButton } from '../../components/ui.jsx';

const SHOW_MS = 10000;

/** @returns {[JSX.Element|null, (message: string, undo: () => Promise<void>|void) => void]} the bar to render, and how to offer an undo */
export function useUndo() {
  const [offer, setOffer] = useState(null);
  useEffect(() => {
    if (!offer) return undefined;
    const timer = setTimeout(() => setOffer(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [offer]);
  const show = useCallback((message, undo) => setOffer({ message, undo }), []);
  const bar = offer && createPortal(
    <div role="status" className="panel-pop fixed left-3 right-28 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[90] flex max-w-sm lg:inset-x-3 lg:mx-auto items-center justify-between gap-3 px-3.5 py-2.5 text-sm lg:bottom-6">
      <span className="min-w-0 truncate">{offer.message}</span>
      <TextButton className="shrink-0" onClick={() => { setOffer(null); offer.undo(); }}>Undo</TextButton>
    </div>, document.body);
  return [bar || null, show];
}
