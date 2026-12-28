// Longer writing, cut to four lines on a phone with a button for the rest. On a computer it all shows.
import { useEffect, useRef, useState } from 'react';
import { TextButton, cx } from '../../components/ui.jsx';

export default function ShortOnPhone({ className, children }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const text = useRef(null);
  // The button is only there when something is hidden, which changes with the words and the width.
  useEffect(() => {
    if (open) return undefined;
    const el = text.current;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, [open, children]);
  return (
    <div>
      <p ref={text} className={cx(className, !open && 'max-sm:line-clamp-4')}>{children}</p>
      {(cut || open) && <TextButton className="mt-1 sm:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</TextButton>}
    </div>
  );
}
