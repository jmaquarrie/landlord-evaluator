// GPU-composited monochrome studio 3D bust behind the frosted glass in MaestroVoiceModal.
// Crossfades slowly (5.2s) between 3 matched 720×405 WebP renders (11.6 kB total) with gentle
// breathing drift — zero CPU raymarching, zero pixelation, pauses cleanly when hidden.
import { useEffect, useRef, useState } from 'react';
import leftUrl from '../../assets/maestro/left.webp';
import frontUrl from '../../assets/maestro/front.webp';
import rightUrl from '../../assets/maestro/right.webp';

const LAYERS = [
  { id: 'left', src: leftUrl },
  { id: 'front', src: frontUrl },
  { id: 'right', src: rightUrl },
];
const SEQUENCE = ['front', 'right', 'front', 'left'];

export default function MaestroPresenceCanvas({ mode = 'idle' }) {
  const [angle, setAngle] = useState('front');
  const modeRef = useRef(mode);
  const angleRef = useRef(angle);
  const seqRef = useRef(0);
  modeRef.current = mode;
  angleRef.current = angle;

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setAngle('front');
      return undefined;
    }

    let timer = null;
    const clear = () => {
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = (delay) => {
      clear();
      if (document.visibilityState === 'hidden') return;
      timer = setTimeout(() => {
        if (document.visibilityState === 'hidden') return;
        const m = modeRef.current;
        let next;
        let hold;
        if (m === 'speaking' || m === 'listening') {
          next = Math.random() < 0.72 ? 'front' : Math.random() < 0.5 ? 'left' : 'right';
          hold = 7800 + Math.random() * 4200;
        } else if (m === 'thinking') {
          next = angleRef.current === 'right' ? 'left' : 'right';
          hold = 6800 + Math.random() * 3200;
        } else {
          seqRef.current = (seqRef.current + 1) % SEQUENCE.length;
          next = SEQUENCE[seqRef.current];
          hold = 8200 + Math.random() * 4000;
        }
        setAngle(next);
        schedule(hold);
      }, delay);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') clear();
      else schedule(4500);
    };

    schedule(4500);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clear();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    if (mode === 'thinking') setAngle('right');
    else if (mode === 'listening' || mode === 'speaking') setAngle('front');
  }, [mode]);

  return (
    <div
      aria-hidden="true"
      className="maestro-rig pointer-events-none absolute inset-0"
      style={{ filter: 'blur(7px) saturate(0) contrast(1.03)' }}
    >
      {LAYERS.map(({ id, src }) => (
        <img
          key={id}
          src={src}
          alt=""
          decoding="async"
          className={`maestro-layer${angle === id ? ' maestro-layer-active' : ''}`}
        />
      ))}
    </div>
  );
}
