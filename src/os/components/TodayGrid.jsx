// Today's cards, two to a row, moved by dragging (F-397). While you drag, the card follows the
// pointer, a dashed outline shows where it will land and the others move out of its way.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CardCorner, IconButton, cx } from '../../components/ui.jsx';
import { moveCard } from '../../lib/todayCards.js';
import { afterHold } from '../../lib/holdToDrag.js';
import { EdgeControls } from './OnToday.jsx';
import ReportEdit from './ReportEdit.jsx';
import ResizeCorner from './ResizeCorner.jsx';

const START = 4; // pixels before a press counts as a drag
const EDGE = 70; // scroll when the pointer is this close to the top or bottom of the window
const SLIDE = 180; // milliseconds a card takes to move aside
const together = (a, b) => Boolean(b) && !a.wide && !b.wide && (a.after === b.id || b.after === a.id); // in either order, when both are half width

/**
 * @param {{ cards: Array<{id: string, title: string, wide?: boolean, added?: boolean, closed?: boolean, fixed?: boolean}>, order: string[], onOrder: Function, onHide: Function, onRemove: Function, onWide: Function, tools?: object, children: (card: object) => any }} props
 * `order` is every card's id, hidden ones too, so they keep their place. `tools` are a card's own controls, by its id.
 */
export default function TodayGrid({ cards, order, onOrder, onHide, onRemove, onWide, tools = {}, children }) {
  const boxes = useRef(new Map());
  const places = useRef(new Map());
  const cleanup = useRef(null);
  const [drag, setDrag] = useState(null); // { id, order, x, y, width, height }
  const [said, setSaid] = useState('');
  useEffect(() => () => cleanup.current?.(), []);

  const ids = drag ? drag.order : order;
  const shown = ids.map((id) => cards.find((c) => c.id === id)).filter(Boolean);
  const key = shown.map((c) => c.id).join('|');

  // Slide each card from where it was to where it is now.
  useLayoutEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const [id, el] of boxes.current) {
      const before = places.current.get(id);
      if (!before || still || id === drag?.id || !el.animate) continue;
      const now = el.getBoundingClientRect();
      const [x, y] = [before.left - now.left, before.top - now.top];
      if (x || y) el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: SLIDE, easing: 'ease-out' });
    }
    places.current = new Map();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const remember = () => { places.current = new Map([...boxes.current].map(([id, el]) => [id, el.getBoundingClientRect()])); };

  const begin = (event, id) => {
    if (event.button) return;
    event.preventDefault();
    cleanup.current?.();
    cleanup.current = null;
    const giveUp = afterHold(event, (from) => carry(event, id, from));
    cleanup.current ||= giveUp; // a mouse has already begun, and has its own
  };

  const carry = (event, id, from) => {
    const rect = boxes.current.get(id).getBoundingClientRect();
    let at = from;
    let now = ids;
    let moved = false;
    let last = null; // the card just swapped with: it has to be left before it swaps back
    let settled = 0;
    let frame = 0;
    const update = () => {
      if (!moved && Math.hypot(at.x - from.x, at.y - from.y) < START) return;
      moved = true;
      if (performance.now() > settled) {
        const hit = [...boxes.current].find(([other, el]) => {
          if (other === id) return false;
          const r = el.getBoundingClientRect();
          return r.width && at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
        })?.[0] || null;
        if (hit && hit !== last) {
          remember();
          now = moveCard(now, id, hit);
          settled = performance.now() + SLIDE + 40;
        }
        last = hit;
      }
      setDrag({ id, order: now, x: rect.left + at.x - from.x, y: rect.top + at.y - from.y, width: rect.width, height: rect.height });
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!moved) return;
      const by = at.y < EDGE ? -10 : at.y > window.innerHeight - EDGE ? 10 : 0;
      const before = window.scrollY;
      if (by) window.scrollBy(0, by);
      if (window.scrollY !== before) update();
    };
    const move = (e) => { if (e.pointerId === event.pointerId) { at = { x: e.clientX, y: e.clientY }; update(); } };
    const end = (keep) => {
      cleanup.current?.();
      remember();
      setDrag(null);
      if (keep && now !== ids) onOrder(now);
    };
    const up = (e) => { if (e.pointerId === event.pointerId) end(true); };
    const cancel = (e) => { if (e.pointerId === event.pointerId) end(false); };
    const press = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', press, true);
    frame = requestAnimationFrame(scroll);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', press, true);
      cancelAnimationFrame(frame);
      cleanup.current = null;
    };
    if (event.pointerType === 'touch') { moved = true; update(); } // lift it, so you can see it has been picked up
  };

  const nudge = (event, card) => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    // Skip cards with nothing in them today, which take no room.
    const seen = shown.filter((c) => c.id === card.id || boxes.current.get(c.id)?.offsetHeight);
    const i = seen.findIndex((c) => c.id === card.id);
    const over = seen[i + step];
    if (!over) return;
    remember();
    onOrder(moveCard(ids, card.id, over.id));
    setSaid(`${card.title} moved to place ${i + step + 1} of ${seen.length}`);
  };

  return (
    <div className="flex flex-wrap items-start gap-3 sm:gap-4">
      {shown.map((card, i) => {
        const held = drag?.id === card.id;
        const starts = together(card, shown[i + 1]);
        const paired = starts || together(card, shown[i - 1]);
        // In the card's own top bar: the pencil on a report, the cross, then the handle to move it (F-413).
        const controls = (
          <>
            {tools[card.id]}
            {card.added && <ReportEdit id={card.id} title={card.title} />}
            <IconButton icon="close" label={`${card.added ? 'Remove' : 'Hide'} ${card.title}`} onClick={() => (card.added ? onRemove(card.id) : onHide(card.id))} />
            <IconButton icon="grip" label={`Move ${card.title}. Drag it, or use the arrow keys`} className="cursor-grab touch-none"
              onPointerDown={(e) => begin(e, card.id)} onKeyDown={(e) => nudge(e, card)} />
          </>
        );
        return (
          <Fragment key={card.id}>
          {/* Two that belong together start a row, so they always sit side by side. */}
          {starts && <div aria-hidden="true" className="hidden basis-full lg:block" />}
          <div data-card={card.id} ref={(el) => { if (el) boxes.current.set(card.id, el); else boxes.current.delete(card.id); }}
            style={held ? { height: drag.height } : undefined}
            className={cx('group/card relative min-w-0 basis-full has-[>[data-body]:empty]:hidden', card.wide ? 'grow' : 'lg:basis-[calc(50%-0.5rem)] lg:max-w-[calc(50%-0.5rem)]', card.closed && 'self-start', paired && 'lg:-mt-4', // the row break above has a gap of its own
              held && 'rounded-xl border-2 border-dashed border-brand bg-brand-soft/40')}>
            <div data-body style={held ? { position: 'fixed', left: drag.x, top: drag.y, width: drag.width, height: drag.height } : undefined}
              className={cx('h-full [&>*]:h-full', held && 'pointer-events-none z-50 overflow-hidden rounded-xl opacity-90 shadow-float')}>
              {card.id === 'figures' ? children(card) : <CardCorner.Provider value={controls}>{children(card)}</CardCorner.Provider>}
            </div>
            {!held && !card.closed && card.id !== 'figures' && <ResizeCorner box={{ get current() { return boxes.current.get(card.id); } }} title={card.title} wide={Boolean(card.wide)} onWide={(wide) => onWide(card.id, wide)} />}
            {!held && card.id === 'figures' && <EdgeControls className={drag ? 'invisible' : undefined}>{controls}</EdgeControls>}
          </div>
          </Fragment>
        );
      })}
      <p role="status" className="sr-only">{said}</p>
    </div>
  );
}
