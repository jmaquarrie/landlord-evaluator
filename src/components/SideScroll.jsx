// A wide area that scrolls sideways. On a computer its scroll bar stays in view at the bottom of the
// screen, however far down the page you are (F-485). On a phone you swipe, as before.
import { useEffect, useRef, useState } from 'react';
import { cx } from './ui.jsx';

export default function SideScroll({ className, label, children }) {
  const area = useRef(null);
  const bar = useRef(null);
  const [width, setWidth] = useState(0); // of what is inside, or 0 when it all fits

  useEffect(() => {
    const el = area.current;
    const measure = () => setWidth(el.scrollWidth > el.clientWidth + 1 ? el.scrollWidth : 0);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, []);

  // Whichever one you move, the other follows. The same value again fires no event, so they don't chase each other.
  const follow = (from, to) => { if (to.current && to.current.scrollLeft !== from.current.scrollLeft) to.current.scrollLeft = from.current.scrollLeft; };
  return (
    <div className="lg:flex lg:min-h-[calc(100dvh-8.5rem)] lg:flex-col">
      <div ref={area} onScroll={() => follow(area, bar)} className={cx('overflow-x-auto lg:no-scrollbar lg:flex-1', className)}>{children}</div>
      {width > 0 && (
        <div ref={bar} onScroll={() => follow(bar, area)} aria-hidden="true" title={label}
          className="side-scroll sticky bottom-0 z-10 hidden overflow-x-scroll rounded-md border border-line bg-surface lg:block">
          <div style={{ width }} className="h-px" />
        </div>
      )}
    </div>
  );
}
