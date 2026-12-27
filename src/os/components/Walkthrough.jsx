// Interactive feature walkthrough provider, screen-dimming SVG spotlight, and coachmark popup.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Heading, IconButton, Tag } from '../../components/ui.jsx';
import {
  computePopoverPosition,
  findWalkthrough,
  markWalkthroughDone,
  readWalkthroughProgress,
  resetWalkthroughProgress,
  resolveVisibleTarget,
} from '../../lib/walkthroughs.js';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { navigate } from '../../router.js';

const WalkthroughContext = createContext(null);

export function useWalkthrough() {
  return useContext(WalkthroughContext);
}

const SPOTLIGHT_PAD = 6;

function readRect(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  return {
    top: r.top,
    left: r.left,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function sameRoute(targetHash) {
  if (!targetHash) return true;
  const clean = (h) => String(h || '').replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
  return clean(window.location.hash) === clean(targetHash);
}

function WalkthroughOverlay({ tour, stepIndex, onPrev, onNext, onSkip, onFinish }) {
  const step = tour.steps[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === tour.steps.length - 1;
  const cardRef = useRef(null);
  const panel = useRef(null);
  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 800 : window.innerHeight,
  }));
  const [cardSize, setCardSize] = useState({ width: 340, height: 210 });

  // Resolve target element (retrying briefly while lazy-loaded route mounts) and keep rect fresh.
  useEffect(() => {
    let active = true;
    let raf = 0;
    let timer = null;
    let observedEl = null;
    let ro = null;
    let attempts = 0;

    const measure = () => {
      if (!active) return;
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      const el = resolveVisibleTarget(step.selectors);
      if (el) {
        if (el !== observedEl) {
          ro?.disconnect();
          observedEl = el;
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          } catch {
            // Ignore scroll failures on older browsers.
          }
          if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => {
              if (active) setTargetRect(readRect(observedEl));
            });
            ro.observe(el);
          }
        }
        setTargetRect(readRect(el));
      } else {
        setTargetRect(null);
      }
    };

    const retry = () => {
      if (!active) return;
      measure();
      const el = resolveVisibleTarget(step.selectors);
      if (!el && attempts < 14) {
        attempts += 1;
        timer = setTimeout(retry, 120);
      }
    };

    setTargetRect(null);
    raf = requestAnimationFrame(retry);
    const onResizeOrScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      ro?.disconnect();
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [tour.id, stepIndex, step.selectors]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - r.width) < 2 && Math.abs(prev.height - r.height) < 2
          ? prev
          : { width: r.width, height: r.height },
      );
    }
  }, [tour.id, stepIndex, targetRect, viewport.width]);

  // Keyboard navigation: Escape skips, Left goes back, Right/Enter advances.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onSkip();
      } else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !e.target?.closest?.('button, a, input, textarea, select'))) {
        e.preventDefault();
        if (isLast) onFinish();
        else onNext();
      } else if (e.key === 'ArrowLeft' && !isFirst) {
        e.preventDefault();
        onPrev();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isFirst, isLast, onFinish, onNext, onPrev, onSkip]);

  const cutout = targetRect && step.placement !== 'center' && targetRect.height < viewport.height * 0.72
    ? {
      x: Math.max(4, targetRect.left - SPOTLIGHT_PAD),
      y: Math.max(4, targetRect.top - SPOTLIGHT_PAD),
      width: Math.min(viewport.width - 8, targetRect.width + SPOTLIGHT_PAD * 2),
      height: Math.min(viewport.height - 8, targetRect.height + SPOTLIGHT_PAD * 2),
    }
    : null;

  useDialogFocus(panel, true);
  const pos = computePopoverPosition(targetRect, viewport, cardSize, step.placement || 'auto');
  const maskId = `nectar-tour-mask-${tour.id}`;

  return createPortal(
    <div
      ref={panel}
      tabIndex={-1}
      className="fixed inset-0 z-[110] outline-none no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nectar-tour-title"
    >
      {/* Screen dimmer with rounded SVG spotlight cutout */}
      <svg
        aria-hidden="true"
        className="pointer-events-auto fixed inset-0 h-full w-full"
        width={viewport.width}
        height={viewport.height}
        onClick={onSkip}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
            {cutout && (
              <rect
                x={cutout.x}
                y={cutout.y}
                width={cutout.width}
                height={cutout.height}
                rx="10"
                ry="10"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width={viewport.width}
          height={viewport.height}
          className="fill-scrim/60"
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Subtle highlight frame around spotlighted element */}
      {cutout && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-xl border-2 border-brand-bright shadow-float transition-all duration-200"
          style={{
            left: cutout.x,
            top: cutout.y,
            width: cutout.width,
            height: cutout.height,
          }}
        />
      )}

      {/* Text popup / coachmark card */}
      <div
        ref={cardRef}
        onClick={(e) => e.stopPropagation()}
        className="panel-pop fixed z-[111] flex flex-col gap-3 p-4 shadow-float transition-all duration-150"
        style={{
          left: pos.left,
          top: pos.top,
          width: pos.width,
          maxWidth: 'calc(100vw - 24px)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag tone="accent">{tour.title}</Tag>
              <span className="text-2xs font-semibold tabular-nums text-muted">
                Step {stepIndex + 1} of {tour.steps.length}
              </span>
            </div>
            <Heading as="h2" size="title" id="nectar-tour-title">{step.title}</Heading>
          </div>
          <IconButton icon="close" label="Skip tutorial" onClick={onSkip} />
        </div>

        <p className="text-sm leading-relaxed text-ink/90">{step.body}</p>

        {/* Progress dots */}
        <div className="flex items-center gap-1" aria-hidden="true">
          {tour.steps.map((s, idx) => (
            <span
              key={s.id}
              className={idx === stepIndex
                ? 'h-1.5 w-5 rounded-full bg-brand-bright transition-all'
                : idx < stepIndex
                  ? 'h-1.5 w-1.5 rounded-full bg-brand/50'
                  : 'h-1.5 w-1.5 rounded-full bg-line'}
            />
          ))}
        </div>

        {/* Single-line footer: Skip on far left, Back + Next/Done primary on far right */}
        <div className="flex flex-nowrap items-center justify-between gap-2 border-t border-line pt-2.5">
          <Button size="sm" variant="ghost" onClick={onSkip}>Skip</Button>
          <div className="flex flex-nowrap items-center gap-1.5">
            {!isFirst && (
              <Button size="sm" onClick={onPrev}>Back</Button>
            )}
            <Button size="sm" variant="primary" onClick={isLast ? onFinish : onNext}>
              {isLast ? 'Done' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function WalkthroughProvider({ children }) {
  const [activeId, setActiveId] = useState(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [progress, setProgress] = useState(() => readWalkthroughProgress());

  const activeTour = activeId ? findWalkthrough(activeId) : null;

  const startTour = useCallback((id) => {
    const tour = findWalkthrough(id);
    if (!tour || !tour.steps?.length) return;
    if (tour.route && !sameRoute(tour.route)) {
      navigate(tour.route);
    }
    setActiveId(tour.id);
    setStepIndex(0);
  }, []);

  const stopWithStatus = useCallback((status) => {
    if (activeId) {
      setProgress(markWalkthroughDone(activeId, status));
    }
    setActiveId(null);
    setStepIndex(0);
  }, [activeId]);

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
    setProgress(resetWalkthroughProgress(id));
  }, []);

  // Allow launching any walkthrough via CustomEvent('nectar:walkthrough', { detail: { id } }).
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
        <WalkthroughOverlay
          tour={activeTour}
          stepIndex={stepIndex}
          onPrev={prev}
          onNext={next}
          onSkip={skip}
          onFinish={finish}
        />
      )}
    </WalkthroughContext.Provider>
  );
}
