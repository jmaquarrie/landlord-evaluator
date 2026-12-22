// The moving background (F-361): a few small bits of data sliding along a grid behind the page. It
// sits under every card, takes no clicks, stops while the tab is hidden, and never runs for someone
// who has asked their device for less motion. Off in Settings › Appearance.
import { useEffect, useRef, useState } from 'react';
import { savedAppearance } from '../lib/appearance.js';

const GRID = 32;
const FRAME = 1000 / 30;
const LIMIT = 46;

function useBackgroundOn() {
  const [on, setOn] = useState(() => savedAppearance().background);
  const [still, setStill] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const look = () => setOn(savedAppearance().background);
    const motion = () => setStill(query.matches);
    window.addEventListener('nectar:appearance', look);
    query.addEventListener('change', motion);
    return () => { window.removeEventListener('nectar:appearance', look); query.removeEventListener('change', motion); };
  }, []);
  return on && !still;
}

export default function DataBackground() {
  return useBackgroundOn() ? <Bits /> : null;
}

function Bits() {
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
        speed: 14 + Math.random() * 30,
        size: Math.random() < 0.25 ? 3 : 2,
        tail: 18 + Math.random() * 42,
        strength: 0.22 + Math.random() * 0.3,
      };
    };
    const measure = () => {
      const sharp = Math.min(2, window.devicePixelRatio || 1);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * sharp;
      canvas.height = height * sharp;
      pen.setTransform(sharp, 0, 0, sharp, 0, 0);
      colour = window.getComputedStyle(document.documentElement).getPropertyValue('--brand').trim().split(' ').join(',');
      const wanted = Math.min(LIMIT, Math.round((width * height) / 30000));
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
        if (bit.at < -80 || bit.at > length + 80) { bits[i] = newBit(false); return; }
        if (Math.random() < 0.002) {
          const corner = Math.round(bit.at / GRID) * GRID;
          Object.assign(bit, { across: !bit.across, at: bit.line, line: corner });
        }
        const end = bit.at - bit.tail * bit.back;
        const [x, y, x2, y2] = bit.across ? [bit.at, bit.line, end, bit.line] : [bit.line, bit.at, bit.line, end];
        const fade = pen.createLinearGradient(x, y, x2, y2);
        fade.addColorStop(0, `rgba(${colour},${bit.strength * 0.6})`);
        fade.addColorStop(1, `rgba(${colour},0)`);
        pen.strokeStyle = fade;
        pen.lineWidth = 1;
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
  }, []);
  return <canvas ref={ref} aria-hidden="true" data-background className="no-print pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
