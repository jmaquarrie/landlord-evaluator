// The bottom right corner of a report, dragged to make it half or full width (F-590). A dashed outline follows the
// pointer and says what you will get. Only where two reports fit side by side; on a phone each has the whole width.
import { useEffect, useRef, useState } from 'react';
import { cx } from '../../components/ui.jsx';
import { widthAfterDrag } from '../../lib/reportWidths.js';

/** `box` is a ref to the report's own place in its row. `from` is the screen size at which two fit: 'lg' or 'xl'. */
export default function ResizeCorner({ box, title, wide, onWide, from = 'lg' }) {
  const [drag, setDrag] = useState(null); // { left, top, width, height, wide }
  const [said, setSaid] = useState('');
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);

  const set = (next) => {
    if (next === wide) return;
    onWide(next);
    setSaid(`${title} is now ${next ? 'full' : 'half'} width`);
  };

  const begin = (event) => {
    if (event.button) return;
    event.preventDefault();
    event.stopPropagation();
    cleanup.current?.();
    const rect = box.current.getBoundingClientRect();
    const row = box.current.parentElement.getBoundingClientRect();
    let now = null;
    const move = (e) => {
      if (e.pointerId !== event.pointerId) return;
      now = widthAfterDrag({ box: rect, row, wide, by: e.clientX - event.clientX });
      setDrag({ left: now.left, width: now.width, top: rect.top, height: rect.height, wide: now.wide });
    };
    const end = (keep) => {
      cleanup.current?.();
      setDrag(null);
      if (keep && now) set(now.wide);
    };
    const up = (e) => { if (e.pointerId === event.pointerId) end(true); };
    const cancel = (e) => { if (e.pointerId === event.pointerId) end(false); };
    const press = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', press, true);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', press, true);
      cleanup.current = null;
    };
  };

  return (
    <>
      <button type="button" aria-label={`Resize ${title}. Drag it, or use the arrow keys`} title="Drag to make this half or full width" onPointerDown={begin}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          set(e.key === 'ArrowRight');
        }}
        className={cx('no-print absolute bottom-0 right-0 z-10 hidden h-6 w-6 cursor-ew-resize touch-none items-end justify-end rounded-br-xl p-1 text-muted opacity-0 transition hover:text-brand focus-visible:opacity-100 group-hover/card:opacity-100 [@media(hover:none)]:opacity-60',
          from === 'xl' ? 'xl:flex' : 'lg:flex', drag && 'opacity-100')}>
        <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M11 3 3 11M11 7.5 7.5 11" /></svg>
      </button>
      {drag && (
        <div aria-hidden="true" className="pointer-events-none fixed z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-brand bg-brand-soft/60"
          style={{ left: drag.left, top: drag.top, width: drag.width, height: drag.height }}>
          <span className="rounded-lg bg-solid px-2.5 py-1 text-sm font-semibold text-white">{drag.wide ? 'Full width' : 'Half width'}</span>
        </div>
      )}
      <span role="status" className="sr-only">{said}</span>
    </>
  );
}
