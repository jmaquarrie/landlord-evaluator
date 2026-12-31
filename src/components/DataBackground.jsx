// The picture behind the page, chosen in Settings › Appearance (F-361). It sits under every card, takes no
// clicks and stops while the tab is hidden. The drawings load lazily only when a background is enabled.
import { Suspense, lazy, useEffect, useState } from 'react';
import { savedAppearance } from '../lib/appearance.js';

const Backdrop = lazy(() => import('./BackgroundCanvas.jsx'));

function useLook() {
  const [look, setLook] = useState(savedAppearance);
  const [less, setLess] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setLook(savedAppearance());
    const motion = () => setLess(query.matches);
    window.addEventListener('nectar:appearance', changed);
    query.addEventListener('change', motion);
    return () => { window.removeEventListener('nectar:appearance', changed); query.removeEventListener('change', motion); };
  }, []);
  return { ...look, still: less && !look.motion };
}

export default function DataBackground() {
  const { background, pattern, still } = useLook();
  return background && ['streets','contours'].includes(pattern) ? (
    <>
      <Suspense fallback={null}>
        <Backdrop pattern={pattern} still={still} className="no-print fixed inset-x-0 top-[calc(52px+env(safe-area-inset-top))] -z-10 lg:top-0" />
      </Suspense>
      {/* The plain page colour fades out over the top of the picture, so the page's titles stay easy to read (F-491).
          On a phone both start beneath the top bar, never behind it. */}
      <div aria-hidden="true" className="no-print pointer-events-none fixed inset-x-0 top-[calc(52px+env(safe-area-inset-top))] -z-10 h-72 lg:top-0 bg-gradient-to-b from-white dark:from-paper from-25% to-transparent" />
    </>
  ) : null;
}
