import { useEffect, useRef, useState } from 'react';
import { Glyph } from '../../components/ui.jsx';
import { createPortal } from 'react-dom';
import { arrangeReports, GAP, ROW, gridStyle, reportSize, snapSize } from '../../lib/reportWidths.js';

const describe = size => size.columns + '/12 wide · ' + (size.rows ? size.rows + ' rows' : 'Auto height');

// Focus keeps each column flowing independently when the opposite card expands.
export function FocusReport({ id, title, columns, cards, children }) {
  const box = useRef(null);
  const size = reportSize(cards.widths[id] || { columns, rows: 0 });
  useEffect(() => {
    const node=box.current;
    const observer=new ResizeObserver(()=>{
      // A workspace change can remove the report before React runs effect cleanup.
      if (!node.isConnected || !node.parentElement) return;
      if (!node.parentElement.hasAttribute('data-positioned'))
        node.style.gridRowEnd='span '+(Math.ceil(node.getBoundingClientRect().height)+GAP);
    });
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  return <div ref={box} style={gridStyle(size)} className="report-slot group/card relative min-w-0">
    <div className="report-content">{children}</div>
    <ResizeCorner box={box} size={size} title={title} onWide={next => cards.setWidth(id, next)} />
  </div>;
}

const watches = new WeakMap();
function watchGrid(grid) {
  if (!grid) return;
  if (!watches.has(grid)) {
    const cards=()=>Array.from(grid.children).filter(el=>el.matches('.report-slot'));
    const layout=()=>{
      const nodes=cards().filter(el=>el.offsetWidth);
      if(!nodes.some(el=>el.style.getPropertyValue('--slot-time'))) {
        if(grid.hasAttribute('data-positioned')) {
          grid.removeAttribute('data-positioned');
          for(const node of cards()) {
            node.style.gridColumnStart='';
            node.style.gridRowStart='';
            node.style.gridRowEnd=grid.classList.contains('report-focus')?'span '+(node.offsetHeight+GAP):'';
          }
        }
        return;
      }
      grid.setAttribute('data-positioned','');
      const slots=nodes.map(node=>{
        const read=k=>Number(node.style.getPropertyValue('--'+k))||0;
        return {columns:read('report-columns')||12,height:node.offsetHeight+GAP,
          x:read('slot-x'),y:read('slot-y'),moved:read('slot-time')};
      });
      arrangeReports(slots).forEach(({x,top},i)=>{
        const style=nodes[i].style;
        style.gridColumnStart=String(x+1);
        style.gridRowStart=String(top+1);
        style.gridRowEnd='span '+slots[i].height;
      });
    };
    const observer=new ResizeObserver(layout);
    const refresh=()=>{
      observer.disconnect();
      cards().forEach(n=>observer.observe(n));
      layout();
    };
    const changes=new MutationObserver(refresh);
    changes.observe(grid,{childList:true});
    refresh();
    watches.set(grid,{count:0,layout,observer,changes});
  }
  const state=watches.get(grid);
  state.count++;
  state.layout();
  return ()=>{
    if (--state.count===0) {
      state.observer.disconnect();
      state.changes.disconnect();
      watches.delete(grid);
    }
  };
}

export default function ResizeCorner({ box, title, size, onWide, moveOnly=false }) {
  useEffect(()=>watchGrid(box.current?.closest('.report-grid')),[box,size.x,size.y,size.moved,size.columns,size.rows]);
  const place=(x,y)=>onWide({...size,x:Math.min(12-size.columns,Math.max(0,x)),y:Math.min(500,Math.max(0,y)),moved:Date.now()});
  function position() {
    const node=box.current;
    const grid=node.closest('.report-grid').getBoundingClientRect();
    const rect=node.getBoundingClientRect();
    const step=(grid.width+GAP)/12;
    return {x:Math.round((rect.left-grid.left)/step),y:Math.round((rect.top-grid.top)/ROW),step};
  }
  function grab(e) {
    if(e.button || !e.isPrimary) return;
    e.stopPropagation();
    e.preventDefault();
    const report=box.current, handle=e.currentTarget;
    const grid=report.closest('.report-grid');
    const rect=report.getBoundingClientRect();
    const {step}=position();
    const original=report.style.cssText;
    let next;
    const move=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      const bounds=grid.getBoundingClientRect();
      const left=rect.left+ev.clientX-e.clientX,top=rect.top+ev.clientY-e.clientY;
      const x=Math.max(0,Math.min(12-size.columns,Math.round((left-bounds.left)/step)));
      const y=Math.max(0,Math.min(500,Math.round((top-bounds.top)/ROW)));
      next={x,y};
      Object.assign(report.style,{transform:'translate('+(ev.clientX-e.clientX)+'px,'+(ev.clientY-e.clientY)+'px)',zIndex:'60',opacity:'0.82',pointerEvents:'none'});
      setDrag({moving:true,left:bounds.left+x*step,top:bounds.top+y*ROW,width:rect.width,height:rect.height,x:bounds.left,gridWidth:bounds.width,step});
    };
    const end=keep=>{
      cleanup.current?.();
      setDrag(null);
      if(keep&&next)place(next.x,next.y);
    };
    const escape=ev=>{if(ev.key==='Escape')end(false)};
    cleanup.current=()=>{
      cleanup.current=null;
      document.removeEventListener('keydown',escape);
      handle.onpointerup=handle.onpointermove=handle.onlostpointercapture=null;
      report.style.cssText=original;
      if(handle.hasPointerCapture(e.pointerId))handle.releasePointerCapture(e.pointerId);
    };
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove=move;
    handle.onpointerup=()=>end(true);
    handle.onlostpointercapture=()=>end(false);
    document.addEventListener('keydown',escape);
    move(e);
  }
  const [drag, setDrag] = useState(null);
  const [said, setSaid] = useState('');
  const cleanup = useRef(null);
  useEffect(() => () => cleanup.current?.(), []);
  const save = next => {
    if (next.columns === size.columns && next.rows === size.rows) return;
    onWide(size.moved ? {...next,x:Math.min(size.x,12-next.columns),y:size.y,moved:Date.now()} : next);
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
    <button type="button" className="report-move no-print absolute -top-1 -right-1 z-10 cursor-grab touch-none rounded-lg p-1.5 text-muted hover:bg-paper" title="Drag or use arrow keys to move. Double-click to reset." aria-label={'Move '+title}
      onPointerDown={grab} onDoubleClick={()=>onWide({columns:size.columns,rows:size.rows})}
      onKeyDown={event=>{
        const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
        if(!d)return;
        event.preventDefault();
        const {x,y}=position();
        place(x+d[0],y+d[1]);
      }}><Glyph name="grip" className="!h-4 !w-4" /></button>
    {!moveOnly&&<button type="button" aria-label={'Resize ' + title + '. Drag it, or use the arrow keys. Enter for auto height.'}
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
    </button>}
    {drag && createPortal(<div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50">
      <div className="report-guide" style={{left:drag.x,width:drag.gridWidth,backgroundSize:drag.step+'px '+ROW+'px',backgroundPosition:'0 '+drag.top+'px'}}/>
      <div className="absolute rounded-xl border-2 border-dashed border-brand bg-slate-200/20" style={{left:drag.left,top:drag.top,width:drag.width,height:drag.height}}/>
      {!drag.moving&&<span className="absolute rounded-lg bg-solid px-3 py-1 text-sm font-semibold text-white" style={{left:drag.badgeX,top:drag.badgeY}}>
        {drag.stacked ? (drag.size.rows ? drag.size.rows+' rows' : 'Auto height') : describe(drag.size)}
      </span>}
    </div>,document.body)}
    <span role="status" className="sr-only">{said}</span>
  </>;
}
