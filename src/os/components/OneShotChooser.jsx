// "Enrol in a one-shot" from anywhere: search your recipes and the Marketplace, see what one would do, then use
// it for this record, or start an empty one (F-561). chooseOneShot() opens it from anywhere.
import { Suspense, lazy, useEffect, useState } from 'react';
import { navigate } from '../../router.js';

const OneShotModal = lazy(() => import('./OneShotModal.jsx'));

let open = null;
const newAddress = (target, from) => `/recipes/new?once=${encodeURIComponent(target?.type || 'new')}${target?.id ? `&target=${encodeURIComponent(target.id)}` : ''}${from ? `&from=${encodeURIComponent(from)}` : ''}`;

/** @param {{ type: string, id: string, name?: string, record?: object, inputs?: object }} [target] the record it is for */
export function chooseOneShot(target = null) {
  if (open) open({ target });
  else navigate(newAddress(target));
}

/** Sits once at the top of the app. */
export function OneShotHost() {
  const [asked, setAsked] = useState(null);
  useEffect(() => { open = setAsked; return () => { open = null; }; }, []);
  return asked ? (
    <Suspense fallback={null}>
      <OneShotModal key={asked.target?.id || 'new'} target={asked.target} onClose={() => setAsked(null)} />
    </Suspense>
  ) : null;
}
