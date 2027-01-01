import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GAP, ROW, gridStyle, reportSize, snapSize } from '../../lib/reportWidths.js';

const describe = size => size.columns + '/12 wide · ' + (size.rows ? size.rows + ' rows' : 'Auto height');

// Focus keeps each column flowing independently when the opposite card expands.
export function FocusReport({ id, title, columns, cards, children }) {
  const box = useRef(null);
  const size = reportSize(cards.widths[id] || { columns, rows: 0 });
  useEffect(() => {
    const node = box.current;
    const observer = new ResizeObserver(() => {
      node.style.gridRowEnd = 'span ' + (Math.ceil(node.getBoundingClientRect().height) + GAP);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} style={gridStyle(size)} className="report-slot group/card relative min-w-0">
    <div className="report-content">{children}</div>
    <ResizeCorner box={box} size={size} title={title} onWide={next => cards.setWidth(id, next)} />
  </div>;
}

export default function ResizeCorner({ box, title, size, onWide }) {
  const [drag, setDrag] = useState(null);
  const [said, setSaid] = useState('');
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);
  const save = next => {
    if (next.columns === size.columns && next.rows === size.rows) return;
    onWide(next);
    setSaid(title + ' · ' + describe(next));
  };
  const begin = event => {
    if (event.button || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    cleanup.current?.();
    const node = box.current;
    const grid = node.closest('.report-grid');
    if (!grid) return;
    const rect = node.getBoundingClientRect();
    const row = grid.getBoundingClientRect();
    const step = (row.width + GAP) / 12;
    const stacked = window.getComputedStyle(grid).getPropertyValue('--stacked').trim() === '1';
    let next;
    const move = e => {
      if (e.pointerId !== event.pointerId) return;
      const dx = stacked ? 0 : Math.round((e.clientX - event.clientX) / step);
      const dy = Math.round((e.clientY - event.clientY) / ROW);
      next = snapSize(size, rect.height, dx, dy);
      const width = stacked ? row.width : next.columns * step - GAP;
      const height = next.rows ? next.rows * ROW - GAP : rect.height;
      setDrag({ size: next, left: Math.min(rect.left, row.right - width), top: rect.top,
        width, height, x: row.left, gridWidth: row.width, step, stacked,
        badgeX: Math.min(window.innerWidth - 180, Math.max(8, e.clientX - 160)),
        badgeY: Math.min(window.innerHeight - 48, Math.max(8, e.clientY - 44)) });
    };
    const end = keep => {
      cleanup.current?.();
      setDrag(null);
      if (keep && next) save(next);
    };
    const up = e => { if (e.pointerId === event.pointerId) end(true); };
    const cancel = () => end(false);
    const press = e => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', press, true);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', press, true);
      cleanup.current = null;
    };
  };
  return <>
    <button type="button" aria-label={'Resize ' + title + '. Drag it, or use the arrow keys. Enter for auto height.'}
      title="Drag to resize · Double-click for auto height" onPointerDown={begin}
      onDoubleClick={() => save({...size, rows:0})}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === 'Home') {
          e.preventDefault();
          save({...size, rows:0});
          return;
        }
        const delta = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[e.key];
        if (!delta) return;
        e.preventDefault();
        e.stopPropagation();
        save(snapSize(size, box.current.offsetHeight, ...delta));
      }}
      className="report-grip no-print absolute bottom-0 right-0 z-10 flex h-6 w-6 cursor-nwse-resize touch-none items-end justify-end rounded-br-xl p-1 text-muted opacity-0 transition hover:text-brand focus-visible:opacity-100 group-hover/card:opacity-100 [@media(hover:none)]:opacity-60">
      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M11 3 3 11M11 7.5 7.5 11" /></svg>
    </button>
    {drag && createPortal(<div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50">
      <div className="report-guide" style={{left:drag.x,width:drag.gridWidth,backgroundSize:drag.step+'px '+ROW+'px',backgroundPosition:'0 '+drag.top+'px'}}/>
      <div className="absolute rounded-xl border-2 border-brand bg-brand/20" style={{left:drag.left,top:drag.top,width:drag.width,height:drag.height}}/>
      <span className="absolute rounded-lg bg-solid px-3 py-1 text-sm font-semibold text-white" style={{left:drag.badgeX,top:drag.badgeY}}>
        {drag.stacked ? (drag.size.rows ? drag.size.rows+' rows' : 'Auto height') : describe(drag.size)}
      </span>
    </div>,document.body)}
    <span role="status" className="sr-only">{said}</span>
  </>;
}
