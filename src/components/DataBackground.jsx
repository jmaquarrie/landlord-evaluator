// The picture behind the page, chosen in Settings › Appearance (F-361). It sits under every card, takes no
// clicks and stops while the tab is hidden. For someone who has asked their device for less motion it stays
// still, unless they say otherwise here too. The drawings are in backgroundScenes.js.
import { useEffect, useRef, useState } from 'react';
import { cx } from './ui.jsx';
import { SCENES } from './backgroundScenes.js';
import { PATTERNS, WARM, savedAppearance } from '../lib/appearance.js';
import { DARK, LIGHT, channels } from '../lib/themeColours.js';

const commas = (spaced) => spaced.trim().split(' ').join(',');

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
  return background ? <>
    <Backdrop pattern={pattern} still={still} className="no-print fixed inset-x-0 top-[calc(52px+env(safe-area-inset-top))] -z-10 lg:top-0" />
    {/* The plain page colour fades out over the top of the picture, so the page's titles stay easy to read (F-491).
        On a phone both start beneath the top bar, never behind it. */}
    <div aria-hidden="true" className="no-print pointer-events-none fixed inset-x-0 top-[calc(52px+env(safe-area-inset-top))] -z-10 h-72 lg:top-0 bg-gradient-to-b from-paper from-25% to-transparent" />
  </> : null;
}

/** Fills the window, or its box when `small` (the pictures in Settings). */
export function Backdrop({ pattern, still = false, small = false, className }) {
  const ref = useRef(null);
  const { fps, fill } = PATTERNS.find((p) => p.id === pattern);
  const hidden = still && pattern === 'data'; // bits that don't move look like dust
  useEffect(() => {
    if (hidden) return undefined;
    const canvas = ref.current;
    const pen = canvas.getContext('2d');
    if (!pen) return undefined;
    const env = { pen, small, still, warm: commas(channels(WARM)) };
    const scene = SCENES[pattern](env);
    const moves = fps > 0 && !still;
    let [timer, last] = [0, 0];

    const draw = (seconds) => {
      pen.clearRect(0, 0, env.width, env.height);
      scene.draw(seconds);
    };
    const measure = () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      const sharp = Math.min(2, window.devicePixelRatio || 1);
      Object.assign(env, {
        sharp, dark,
        width: small ? canvas.clientWidth : window.innerWidth,
        height: small ? canvas.clientHeight : window.innerHeight,
        fill: fill?.[dark ? 'dark' : 'light'],
        ink: commas(channels((dark ? DARK : LIGHT).ink)),
        brand: commas(window.getComputedStyle(document.documentElement).getPropertyValue('--brand')),
      });
      canvas.width = env.width * sharp;
      canvas.height = env.height * sharp;
      pen.setTransform(sharp, 0, 0, sharp, 0, 0);
      scene.size();
      draw(0);
    };
    const tick = (now) => {
      timer = requestAnimationFrame(tick);
      if (now - last < 1000 / fps - 4) return; // screens don't tick exactly on time
      draw(Math.min(0.1, (now - last) / 1000));
      last = now;
    };
    const run = () => {
      cancelAnimationFrame(timer);
      if (moves && !document.hidden) { last = performance.now(); timer = requestAnimationFrame(tick); }
    };
    // A phone's address bar sliding away is not a new window: redrawing for it would restart the picture.
    const resized = () => {
      if (window.innerWidth !== env.width || Math.abs(window.innerHeight - env.height) > 120) measure();
    };
    measure();
    run();
    window.addEventListener('resize', small ? measure : resized);
    window.addEventListener('nectar:appearance', measure);
    document.addEventListener('visibilitychange', run);
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener('resize', small ? measure : resized);
      window.removeEventListener('nectar:appearance', measure);
      document.removeEventListener('visibilitychange', run);
    };
  }, [pattern, still, small, hidden, fps, fill]);
  return hidden ? null : <canvas ref={ref} aria-hidden="true" data-background={small ? undefined : pattern} className={cx('pointer-events-none h-full w-full', className)} />;
}
