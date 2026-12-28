// Interactive feature walkthrough provider. Lazy-loads walkthroughs.js and the overlay on demand.
import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { navigate } from '../../router.js';

const WalkthroughOverlay = lazy(() => import('./WalkthroughOverlay.jsx'));

const WalkthroughContext = createContext(null);
const STORAGE_KEY = 'nectaros:walkthroughs';

export function useWalkthrough() {
  return useContext(WalkthroughContext);
}

function sameRoute(targetHash) {
  if (!targetHash) return true;
  const clean = (h) => String(h || '').replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
  return clean(window.location.hash) === clean(targetHash);
}

function readProgress() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function WalkthroughProvider({ children }) {
  const [activeTour, setActiveTour] = useState(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [progress, setProgress] = useState(() => readProgress());

  const startTour = useCallback(async (id) => {
    const { findWalkthrough } = await import('../../lib/walkthroughs.js');
    const tour = findWalkthrough(id);
    if (!tour || !tour.steps?.length) return;
    if (tour.route && !sameRoute(tour.route)) {
      navigate(tour.route);
    }
    setActiveTour(tour);
    setStepIndex(0);
  }, []);

  const stopWithStatus = useCallback((status) => {
    const id = activeTour?.id;
    setActiveTour(null);
    setStepIndex(0);
    if (id) {
      import('../../lib/walkthroughs.js').then(({ markWalkthroughDone }) => {
        setProgress(markWalkthroughDone(id, status));
      }).catch(() => {});
    }
  }, [activeTour]);

  const skip = useCallback(() => stopWithStatus('skipped'), [stopWithStatus]);
  const finish = useCallback(() => stopWithStatus('done'), [stopWithStatus]);

  const next = useCallback(() => {
    if (!activeTour) return;
    if (stepIndex + 1 >= activeTour.steps.length) {
      finish();
      return;
    }
    const nextStep = activeTour.steps[stepIndex + 1];
    if (nextStep?.route && !sameRoute(nextStep.route)) {
      navigate(nextStep.route);
    }
    setStepIndex(stepIndex + 1);
  }, [activeTour, stepIndex, finish]);

  const prev = useCallback(() => {
    if (!activeTour || stepIndex <= 0) return;
    const prevStep = activeTour.steps[stepIndex - 1];
    if (prevStep?.route && !sameRoute(prevStep.route)) {
      navigate(prevStep.route);
    }
    setStepIndex(stepIndex - 1);
  }, [activeTour, stepIndex]);

  const resetProgress = useCallback((id = null) => {
    import('../../lib/walkthroughs.js').then(({ resetWalkthroughProgress }) => {
      setProgress(resetWalkthroughProgress(id));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const onStart = (e) => {
      const id = e?.detail?.id;
      if (id) startTour(id);
    };
    window.addEventListener('nectar:walkthrough', onStart);
    return () => window.removeEventListener('nectar:walkthrough', onStart);
  }, [startTour]);

  const value = useMemo(() => ({
    activeTour,
    stepIndex,
    progress,
    startTour,
    next,
    prev,
    skip,
    finish,
    resetProgress,
  }), [activeTour, stepIndex, progress, startTour, next, prev, skip, finish, resetProgress]);

  return (
    <WalkthroughContext.Provider value={value}>
      {children}
      {activeTour && (
        <Suspense fallback={null}>
          <WalkthroughOverlay
            tour={activeTour}
            stepIndex={stepIndex}
            onPrev={prev}
            onNext={next}
            onSkip={skip}
            onFinish={finish}
          />
        </Suspense>
      )}
    </WalkthroughContext.Provider>
  );
}
