// The moving background (F-361): a few small bits of data sliding along a grid behind the page. It
// sits under every card, takes no clicks, stops while the tab is hidden, and never runs for someone
// who has asked their device for less motion, unless they say so here too. Settings › Appearance.
import { useEffect, useRef, useState } from 'react';
import { cx } from './ui.jsx';
import { savedAppearance } from '../lib/appearance.js';

const GRID = 32;
const FRAME = 1000 / 30;
const LIMIT = 24;
const AREA = 65000; // one bit for this many square pixels

function useBackgroundOn() {
  const [look, setLook] = useState(savedAppearance);
  const [still, setStill] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setLook(savedAppearance());
    const motion = () => setStill(query.matches);
    window.addEventListener('nectar:appearance', changed);
    query.addEventListener('change', motion);
    return () => { window.removeEventListener('nectar:appearance', changed); query.removeEventListener('change', motion); };
  }, []);
  return look.background && (look.motion || !still);
}

export default function DataBackground() {
  return useBackgroundOn() ? <Bits className="no-print fixed inset-0 -z-10" /> : null;
}

/** Fills the window, or its box when given a number of bits (the small picture in Settings). */
export function Bits({ count = 0, className }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas.getContext('2d');
    if (!pen) return undefined;
    let [width, height, colour, bits, timer, last] = [0, 0, '', [], 0, 0];

    // A bit moves along one grid line, and now and then turns a corner onto another.
    const newBit = (anywhere) => {
      const across = Math.random() < 0.5;
      const back = Math.random() < 0.5 ? -1 : 1;
      const length = across ? width : height;
      return {
        across, back,
        line: Math.round((Math.random() * (across ? height : width)) / GRID) * GRID,
        at: anywhere ? Math.random() * length : back > 0 ? -GRID : length + GRID,
        speed: 28 + Math.random() * 60,
        size: Math.random() < 0.3 ? 4 : 3,
        tail: 70 + Math.random() * 130,
        strength: 0.45 + Math.random() * 0.4,
      };
    };
    const measure = () => {
      const sharp = Math.min(2, window.devicePixelRatio || 1);
      width = count ? canvas.clientWidth : window.innerWidth;
      height = count ? canvas.clientHeight : window.innerHeight;
      canvas.width = width * sharp;
      canvas.height = height * sharp;
      pen.setTransform(sharp, 0, 0, sharp, 0, 0);
      colour = window.getComputedStyle(document.documentElement).getPropertyValue('--brand').trim().split(' ').join(',');
      const wanted = count || Math.min(LIMIT, Math.round((width * height) / AREA));
      bits = Array.from({ length: wanted }, (_, i) => bits[i] || newBit(true));
    };
    const draw = (now) => {
      timer = requestAnimationFrame(draw);
      if (now - last < FRAME) return;
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      pen.clearRect(0, 0, width, height);
      bits.forEach((bit, i) => {
        bit.at += bit.speed * bit.back * seconds;
        const length = bit.across ? width : height;
        if (bit.at < -220 || bit.at > length + 220) { bits[i] = newBit(false); return; }
        if (Math.random() < 0.002) {
          const corner = Math.round(bit.at / GRID) * GRID;
          Object.assign(bit, { across: !bit.across, at: bit.line, line: corner });
        }
        const end = bit.at - bit.tail * bit.back;
        const [x, y, x2, y2] = bit.across ? [bit.at, bit.line, end, bit.line] : [bit.line, bit.at, bit.line, end];
        const fade = pen.createLinearGradient(x, y, x2, y2);
        fade.addColorStop(0, `rgba(${colour},${bit.strength * 0.75})`);
        fade.addColorStop(1, `rgba(${colour},0)`);
        pen.strokeStyle = fade;
        pen.lineWidth = 1.5;
        pen.beginPath();
        pen.moveTo(x, y);
        pen.lineTo(x2, y2);
        pen.stroke();
        pen.fillStyle = `rgba(${colour},${bit.strength})`;
        pen.fillRect(x - bit.size / 2, y - bit.size / 2, bit.size, bit.size);
      });
    };
    const run = () => {
      cancelAnimationFrame(timer);
      if (!document.hidden) { last = performance.now(); timer = requestAnimationFrame(draw); }
    };
    measure();
    run();
    window.addEventListener('resize', measure);
    window.addEventListener('nectar:appearance', measure);
    document.addEventListener('visibilitychange', run);
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('nectar:appearance', measure);
      document.removeEventListener('visibilitychange', run);
    };
  }, [count]);
  return <canvas ref={ref} aria-hidden="true" data-background={count ? undefined : ''} className={cx('pointer-events-none h-full w-full', className)} />;
}
