import { createPortal } from 'react-dom';
import { Info } from './Info.jsx';
import { keep, onOpenCard, readKept, useKept } from '../lib/remembered.js';
import { menuIcon } from '../lib/menuIcons.js';
import { dock, dockRow, PageOwner } from '../lib/dockedModals.js';
import { useDialogFocus } from '../lib/dialogFocus.js';

export { Info };
// Shared UI building blocks — ClickUp 3.0 inspired density, crisp micro-borders and mobile-friendly touch targets.
import { Children, createContext, forwardRef, isValidElement, useContext, useEffect, useId, useRef, useState } from 'react';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

const HEADINGS = {
  page: 'min-w-0 break-words font-display text-lg font-bold leading-tight tracking-tight text-ink sm:text-xl',
  title: 'min-w-0 break-words font-display text-base font-bold leading-snug tracking-tight text-ink',
  section: 'min-w-0 text-sm font-semibold tracking-tight text-ink',
  label: 'min-w-0 text-2xs font-semibold uppercase tracking-wide text-muted',
};

/**
 * Every heading. page: the page or record name, one a page. title: the thing open in a panel or a
 * group of cards. section: a card or a part of one. label: small capitals over a short list.
 * `info` adds an (i) hint after it. `className` is for spacing only.
 */
export function Heading({ as: As = 'h3', size = 'section', info, className, children, ...props }) {
  if (!info) return <As className={cx(HEADINGS[size], className)} {...props}>{children}</As>;
  return <div className={cx('flex min-w-0 items-center gap-1.5', className)}><As className={HEADINGS[size]} {...props}>{children}</As><Info>{info}</Info></div>;
}

/** The look of one tab, for strips that need links or extras. Otherwise use Tabs. */
export const tabClass = (active) => cx('whitespace-nowrap border-b-2 px-2.5 py-2.5 text-xs font-semibold transition sm:px-2 sm:py-1.5',
  active ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink');

const FoldContext = createContext(null);

/**
 * A long settings page as a short list: every titled Card inside starts closed and opens in place.
 * The box at the top finds a card by its title or hint. Sections inside return their cards in a
 * fragment, not a spaced div, so this one gap sets the space between every card.
 */
export function FoldingCards({ children, placeholder = 'Find a setting' }) {
  const [query, setQuery] = useState('');
  useEffect(() => onOpenCard(() => setQuery('')), []); // a card being opened by a search must not be filtered out
  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <Input size="sm" type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} className="w-full sm:w-72" />
      <FoldContext.Provider value={{ query: query.trim().toLowerCase() }}>{children}</FoldContext.Provider>
    </div>
  );
}

function FoldedCard({ query, title, subtitle, info, actions, children, className, padded }) {
  const [open, setOpen] = useKept(`card:${title}`, false);
  useEffect(() => onOpenCard((wanted) => { if (wanted === title) setOpen(true); })); // from the settings search (F-527)
  if (query && !`${title} ${typeof info === 'string' ? info : ''}`.toLowerCase().includes(query)) return null;
  return (
    <section className={cx('panel', className)}>
      <div className="flex items-center gap-1.5 pr-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left">
          <Caret open={open} />
          <Heading as="h2" className="shrink-0">{title}</Heading>
          {subtitle && !open && <span className="min-w-0 truncate text-xs text-muted">{subtitle}</span>}
        </button>
        {info && <Info>{info}</Info>}
        {open && <Buttons size="sm">{actions}</Buttons>}
      </div>
      {open && <FoldContext.Provider value={null}><div className={cx('border-t border-line', padded && 'p-3.5 sm:p-4')}>{children}</div></FoldContext.Provider>}
    </section>
  );
}

/** `fold` makes one closed row of it: set-up details and fine tuning that most visits don't need. Say what is inside in `subtitle`. */
export function Card(props) {
  const fold = useContext(FoldContext);
  if ((fold || props.fold) && typeof props.title === 'string' && !props.onHeaderClick) return <FoldedCard {...props} query={fold?.query} padded={props.padded !== false} />;
  return <PlainCard {...props} />;
}

// The heading of the open section around this one, so a card or table with the same name doesn't repeat it.
const SectionLabel = createContext(null);
export const useSaidAbove = (title) => {
  const label = useContext(SectionLabel);
  return typeof title === 'string' && !!label && title.trim().toLowerCase() === label;
};
// What you opened and closed yourself is kept by page, so the next property looks the same, and so does tomorrow.

/**
 * The parts of one tab, in place of a second row of tabs. `main` parts always show; the others are
 * rows that open in place and load only then. `wanted` is a part an address asked for: it opens
 * alone and comes into view.
 * @param {{ name: string, sections: Array<{id: string, label: string, hint?: string, main?: boolean, open?: boolean}>, wanted?: string|null, children: (id: string) => any }} props
 */
export function Sections({ name, sections, wanted = null, children }) {
  const [open, setOpen] = useState(() => new Set(wanted ? [wanted] : readKept(`sections:${name}`) || sections.filter((s) => s.open).map((s) => s.id)));
  const [shown, setShown] = useState(wanted);
  if (wanted !== shown) { // the address changed while the page stayed up
    setShown(wanted);
    if (wanted) setOpen(new Set([wanted]));
  }
  const box = useRef(null);
  useEffect(() => {
    const row = wanted && box.current?.querySelector(`[data-section="${wanted}"]`);
    if (!row) return undefined;
    // What is above it may still be loading and push it down, so follow it until it settles or you move.
    const show = () => row.scrollIntoView({ block: 'start' });
    const follow = new ResizeObserver(show);
    const stop = () => { follow.disconnect(); clearTimeout(timer); moves.forEach((m) => window.removeEventListener(m, stop, true)); };
    const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const timer = setTimeout(stop, 2500);
    moves.forEach((m) => window.addEventListener(m, stop, true));
    show();
    follow.observe(box.current);
    return stop;
  }, [wanted]);
  const toggle = (id) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    keep(`sections:${name}`, [...next]);
    setOpen(next);
  };
  return (
    <div ref={box} className="space-y-3 sm:space-y-4">
      {sections.map((s) => (s.main ? <div key={s.id}>{children(s.id)}</div> : (
        <section key={s.id} data-section={s.id} aria-label={s.label} className="scroll-mt-16">
          <button type="button" aria-expanded={open.has(s.id)} onClick={() => toggle(s.id)} className="panel flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left hover:border-brand/30">
            <Caret open={open.has(s.id)} />
            <Heading as="h2" className="shrink-0">{s.label}</Heading>
            {s.hint && !open.has(s.id) && <span className="min-w-0 truncate text-xs text-muted">{s.hint}</span>}
          </button>
          {open.has(s.id) && <SectionLabel.Provider value={s.label.toLowerCase()}><div className="mt-3 sm:mt-4">{children(s.id)}</div></SectionLabel.Provider>}
        </section>
      )))}
    </div>
  );
}

/** Controls for the top right corner of the next card down, such as Today's hide and move (F-413). Cards inside that card don't repeat them. A card headed by TableHeader shows them there. */
export const CardCorner = createContext(null);
/** A link for the same top bar that shows only while you point at the card. It goes before the card's own buttons, so while it is hidden they stay at the edge. */
export const CardLink = createContext(null);
/** Inside the card that has shown them, nothing repeats them. */
export const CornerDone = ({ children }) => <CardLink.Provider value={null}><CardCorner.Provider value={null}>{children}</CardCorner.Provider></CardLink.Provider>;

/** Where both go when a report has no Card or TableHeader to head it. */
export function CornerControls() {
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  return <>{link}{corner}</>;
}

/** A report made of several cards. `bar` and `actions` are its top row, which takes the corner controls once for all of them. */
export function CornerBar({ bar, actions, children }) {
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  const hasTop = Boolean(bar || actions || link || corner);
  return (
    <div className="space-y-3 sm:space-y-4" data-report="">
      {hasTop && (
        <div className="flex flex-wrap items-center gap-2">
          {bar}
          {(link || actions || corner) && <div className="ml-auto flex items-center gap-2">{link}{actions}{corner}</div>}
        </div>
      )}
      <CornerDone>{children}</CornerDone>
    </div>
  );
}

function PlainCard({ title, subtitle, info, actions, children, className, padded = true, onHeaderClick, collapsed }) {
  if (useSaidAbove(title)) title = null;
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  const headed = Boolean(title || actions || info || subtitle);
  return (
    <section onClick={collapsed ? onHeaderClick : undefined} className={cx('panel', collapsed && 'cursor-pointer self-start', padded && 'p-3.5 sm:p-4', className)}>
      {headed && (
        <header onClick={collapsed ? undefined : onHeaderClick} className={cx('flex items-start gap-1',!collapsed && 'mb-2',onHeaderClick && 'cursor-pointer')}>
          <div className="flex min-h-[28px] min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="min-w-0">
            {(title || info) && (
              <div className="flex items-center gap-1.5">
                {title && <Heading as="h2">{title}</Heading>}
                {info && <Info>{info}</Info>}
              </div>
            )}
            {subtitle && <p className="text-2xs leading-snug text-muted">{subtitle}</p>}
          </div>
          {(actions || link) && <div className="no-scrollbar ml-auto flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">{link}<Buttons size="sm">{actions}</Buttons></div>}
          </div>
          {corner && <div className="-mr-1.5 flex shrink-0 items-center">{corner}</div>}
        </header>
      )}
      {(corner || link) && headed ? <CornerDone>{children}</CornerDone> : children}
    </section>
  );
}

const TONES = {
  neutral: 'bg-paper text-ink/80 ring-1 ring-inset ring-line',
  accent: 'bg-brand-soft text-brand ring-1 ring-inset ring-brand/15',
  success: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  warning: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-500/20',
  danger: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20',
  info: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-500/20',
  purple: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20',
  solidDanger: 'bg-rose-600 text-white',
};

export const TONE_TEXT = {
  neutral: 'text-ink',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  accent: 'text-brand',
  info: 'text-sky-700',
  purple: 'text-indigo-700',
};

const InRow = createContext(false);

/** Figures side by side in one box, split by thin lines. Put `Stat`s in it: they drop their own box and fill the width. */
export function FigureRow({ label = 'Figures', children, className }) {
  return (
    <div role="group" aria-label={label} className={cx('panel overflow-hidden', className)}>
      <FigureCells>{children}</FigureCells>
    </div>
  );
}

// Each figure draws the line above and to its left; the first of each kind falls outside the box, so none shows at the edge.
const FigureCells = ({ children }) => (
  <InRow.Provider value>
    <div className="-ml-px -mt-px flex flex-wrap">{children}</div>
  </InRow.Provider>
);

/** One headline figure, at most seven to a line. In a `FigureRow` or an `Answer` it is part of the row; by itself it has its own box (F-121). */
export function Stat({ label, value, hint, info, href, onClick, dark: _dark, tone = 'neutral' }) {
  const inRow = useContext(InRow);
  const Box = href ? 'a' : onClick ? 'button' : 'div';
  return (
    <Box data-figure="" data-reads="" href={href} onClick={onClick} type={Box === 'button' ? 'button' : undefined} className={cx('min-w-0 text-left px-3 py-2', inRow ? 'grow basis-[40%] border-l border-t border-line bg-surface sm:basis-[max(8.5rem,14.28%)]' : 'panel h-full', (href || onClick) && 'block hover:bg-paper/60')}>
      <div className="flex items-center gap-1">
        <span className="truncate text-2xs font-semibold uppercase tracking-wide text-muted">{label}</span>
        {info && <Info>{info}</Info>}
      </div>
      <div className={cx('mt-0.5 truncate font-display text-lg font-bold leading-tight tabular-nums sm:text-xl', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className="truncate text-2xs leading-tight text-muted" title={typeof hint === 'string' ? hint : undefined}>{hint}</div>}
    </Box>
  );
}

const ANSWER_LOOK = {
  neutral: ['border-line bg-surface', 'text-ink'],
  success: ['border-emerald-200 bg-emerald-50', 'text-emerald-800'],
  warning: ['border-amber-200 bg-amber-50', 'text-amber-900'],
  danger: ['border-rose-200 bg-rose-50', 'text-rose-800'],
};

/**
 * What the page is for, said first and biggest: one figure or a few words, what it means in colour and in words, a
 * picture if that is quicker than reading, and what to do about it. One to a page. `figures` are the `Stat`s behind it.
 */
export function Answer({ label, tone = 'neutral', figure, unit, title, info, body, picture, actions, figures, children }) {
  const [box, words] = ANSWER_LOOK[tone] || ANSWER_LOOK.neutral;
  return (
    <section aria-label={label} data-answer="" className={cx('overflow-hidden rounded-xl border shadow-card', box)}>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 p-3 sm:p-4">
        <div className="min-w-0 grow basis-72">
          <div className="flex items-center gap-1 text-xs font-medium text-ink/70">{label}{info && <Info>{info}</Info>}</div>
          {figure != null && (
            <p className={cx('mt-0.5 break-words font-display text-4xl font-bold leading-none tabular-nums tracking-tight', words)}>
              {figure}{unit && <span className="ml-1.5 text-base font-semibold tracking-normal">{unit}</span>}
            </p>
          )}
          {title && <p className={cx('font-display font-bold leading-tight', words, figure != null ? 'mt-1.5 text-base' : 'mt-0.5 text-xl')}>{title}</p>}
          {body && <div className="mt-1 max-w-2xl text-sm text-ink/80">{body}</div>}
          {actions && <div className="no-print mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {picture && <div className="min-w-0 grow basis-64 sm:max-w-sm">{picture}</div>}
      </div>
      {children}
      {figures && <div className="overflow-hidden border-t border-line"><FigureCells>{figures}</FigureCells></div>}
    </section>
  );
}

const TICK = { ink: 'bg-ink/90', muted: 'bg-muted' };

/**
 * A line from `min` to `max`: green up to `limit`, red past it. With `goal` instead, more is better: amber up to it, green past it. `marks` are [{ at, label, value, below }], one above the
 * line and one below, so their words never meet. `says` is the same thing in a sentence, for people who can't see it.
 */
export function LinePicture({ min = 0, max, limit, marks = [], says, fill, goal }) {
  const at = (n) => Math.max(0, Math.min(100, ((n - min) / ((max - min) || 1)) * 100));
  const words = (m) => {
    const x = at(m.at);
    return (
      <span key={m.label} className={cx('absolute whitespace-nowrap text-xs', m.below ? 'top-0' : 'bottom-0')}
        style={{ left: `${x}%`, transform: `translateX(-${x}%)` }}>
        <span className="text-ink/70">{m.label}</span> <strong className="tabular-nums text-ink">{m.value}</strong>
      </span>
    );
  };
  return (
    <div role="img" aria-label={says} data-line="">
      {marks.some((m) => !m.below) && <div className="relative h-5">{marks.filter((m) => !m.below).map(words)}</div>}
      <div className="relative my-1.5">
        {goal != null ? (
          <div className="flex h-2 gap-0.5">
            <div className="rounded-l-full bg-amber-400" style={{ width: `${at(goal)}%` }} />
            <div className="flex-1 rounded-r-full bg-emerald-600" />
          </div>
        ) : limit != null ? (
          <div className="flex h-2 gap-0.5">
            <div className="rounded-l-full bg-emerald-600" style={{ width: `${at(limit)}%` }} />
            <div className="flex-1 rounded-r-full bg-rose-500" />
          </div>
        ) : (
          <div className="h-2 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${at(fill)}%` }} /></div>
        )}
        {marks.map((m) => <span key={m.label} className={cx('absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full ring-2 ring-surface', TICK[m.below ? 'muted' : 'ink'])} style={{ left: `${at(m.at)}%` }} />)}
      </div>
      {marks.some((m) => m.below) && <div className="relative h-5">{marks.filter((m) => m.below).map(words)}</div>}
    </div>
  );
}

/** A status word straight from the server (“awaiting_approval”) is shown as words (“Awaiting approval”). */
export function Tag({ tone = 'neutral', children, className, title }) {
  return (
    <span title={title} className={cx('chip', TONES[tone] || TONES.neutral, className)}>
      {typeof children === 'string' && /^[a-z][a-z_ ]*$/.test(children) ? children[0].toUpperCase() + children.slice(1).replaceAll('_', ' ') : children}
    </span>
  );
}

export function Metric({ label, value, hint, tone = 'neutral', size = 'md' }) {
  return (
    <div className="min-w-0 rounded-lg border border-line/70 bg-paper/70 px-2.5 py-1.5">
      <div className="truncate text-2xs font-medium text-muted">{label}</div>
      <div className={cx('font-semibold leading-tight tabular-nums', size === 'lg' ? 'text-lg' : 'text-base', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className="mt-0.5 text-2xs leading-tight text-muted">{hint}</div>}
    </div>
  );
}

/** Where a button sits sets its size: small in cards and the section bar, normal in dialogs and record headers. */
const ButtonSize = createContext(null);
export const Buttons = ({ size, children }) => <ButtonSize.Provider value={size}>{children}</ButtonSize.Provider>;

/** Inside a dropdown menu, where each button gets the picture for its words (lib/menuIcons.js, F-514). */
export const InMenu = createContext(false);
function withMenuIcon(children, danger) {
  const parts = Children.toArray(children);
  if (!parts.length || isValidElement(parts[0])) return children; // it already starts with one
  return <><Glyph name={menuIcon(parts.filter((c) => !isValidElement(c)).join(''))} className={danger ? undefined : 'text-muted'} /><span className="min-w-0 flex-1 text-left">{children}</span></>;
}

/** Every button. Pass `href` for one that goes somewhere, so it is a real link that looks the same. */
export function Button({ variant = 'secondary', size, className, children, href, ...props }) {
  const place = useContext(ButtonSize);
  const inner = useContext(InMenu) ? withMenuIcon(children, variant === 'danger') : children;
  const styles = {
    primary: 'bg-brand-bright text-onbright hover:brightness-95 border-brand-bright font-semibold shadow-card',
    secondary: 'bg-surface text-ink hover:bg-paper border-line shadow-card',
    danger: 'bg-surface text-rose-700 hover:bg-rose-50 border-rose-200',
    dangerSolid: 'bg-rose-600 text-white hover:brightness-95 border-rose-600 font-semibold',
    inverse: 'bg-white/10 text-white hover:bg-white/20 border-white/10',
  };
  const sizes = {
    sm: 'h-9 px-2.5 text-xs sm:h-7 sm:px-2',
    md: 'h-10 px-3 text-sm sm:h-8 sm:px-2.5',
  };
  const look = cx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border font-medium transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100', styles[variant], sizes[place || size || 'md'], className);
  if (href) return <a href={href} className={look} {...props}>{inner}</a>;
  return <button type="button" className={look} {...props}>{inner}</button>;
}

const GLYPHS = {
  ai: 'M6.8 3 8 6.8 11.8 8 8 9.2 6.8 13 5.6 9.2 1.8 8l3.8-1.2ZM12.6 1.8l.5 1.6 1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5Z',
  clip: 'm13 7.4-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l5.5-5.5a2.1 2.1 0 0 1 3 3l-5.4 5.4a1 1 0 0 1-1.5-1.5l4.9-4.9',
  camera: 'M2 5h2.6L5.8 3.2h4.4L11.4 5H14v7.8H2ZM10.3 8.8a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0Z',
  close: 'm4 4 8 8M12 4l-8 8',
  bin: 'M2.8 4.5h10.4M6 4.3V2.5h4v1.8M4.2 4.5l.6 9h6.4l.6-9M6.8 7v4M9.2 7v4',
  archive: 'M2 3h12v3H2ZM3 6v7h10V6M6.4 8.8h3.2',
  copy: 'M5.5 5.5h8v8h-8ZM10.5 5.3V2.5h-8v8h2.8',
  eye: 'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8ZM9.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0Z',
  print: 'M4.5 6V2.5h7V6M4.5 11h-2V6h11v5h-2M4.5 9.2h7v4.3h-7Z',
  download: 'M8 2.5v7M5 7l3 3 3-3M2.8 13.2h10.4',
  ban: 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0ZM3.9 3.9l8.2 8.2',
  play: 'M5 3.2v9.6L12.5 8Z',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  add: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  up: 'm4 10 4-4 4 4',
  down: 'm4 6 4 4 4-4',
  left: 'm10 4-4 4 4 4',
  right: 'm6 4 4 4-4 4',
  refresh: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9l1.6 1.4M13.5 2.5v3h-3',
  edit: 'M11 2.8A1.5 1.5 0 0 1 13.2 5L5 13.2l-2.5.3.3-2.5Z',
  clock: 'M8 4.8V8l2.2 1.4M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z',
  grip: 'M6 3.5h.01M10 3.5h.01M6 8h.01M10 8h.01M6 12.5h.01M10 12.5h.01',
  check: 'm3.5 8.5 3 3 6-7',
  mail: 'M2 4.5h12v8H2ZM2.3 5 8 9l5.7-4',
  phone: 'M5.6 2.5 3.4 3A1 1 0 0 0 2.6 4 10 10 0 0 0 12 13.4a1 1 0 0 0 1-.8l.5-2.2-2.8-1.3-1.2 1.4a8 8 0 0 1-4-4l1.4-1.2Z',
  phoneIn: 'M13 3 8.5 7.5M8.5 3.8v3.7h3.7M5.6 3.5 3.4 4A1 1 0 0 0 2.6 5a9.2 9.2 0 0 0 8.4 8.4 1 1 0 0 0 1-.8l.5-2.1-2.6-1.2-1.1 1.2a7 7 0 0 1-3.3-3.3l1.2-1.1Z',
  phoneOut: 'M8.5 7.5 13 3M9.3 3H13v3.7M5.6 3.5 3.4 4A1 1 0 0 0 2.6 5a9.2 9.2 0 0 0 8.4 8.4 1 1 0 0 0 1-.8l.5-2.1-2.6-1.2-1.1 1.2a7 7 0 0 1-3.3-3.3l1.2-1.1Z',
  voicemail: 'M4.3 10.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6ZM11.7 10.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6ZM4.3 10.5h7.4',
  link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.8-.8',
  external: 'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4',
  star: 'm8 2.2 1.8 3.6 4 .6-2.9 2.8.7 4L8 11.3l-3.6 1.9.7-4L2.2 6.4l4-.6Z',
  calendar: 'M2.5 4h11v9.5h-11ZM2.5 7h11M5.5 2.5V5M10.5 2.5V5',
  people: 'M8.5 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM2.5 13c.3-2.3 1.8-3.5 4-3.5s3.7 1.2 4 3.5M10.5 4.2a2 2 0 0 1 0 3.6M12 9.8c1 .6 1.6 1.7 1.7 3.2',
  home: 'M2.5 7.5 8 2.8l5.5 4.7M4 6.5v7h8v-7',
  money: 'M11 4.6A2.4 2.4 0 0 0 6.5 6v5.5c0 .8-.6 1.5-1.5 1.5h6.5M4.8 8.5h4.4',
  note: 'M3.5 2.5h9v11h-9ZM5.8 5.8h4.4M5.8 8h4.4M5.8 10.2h2.4',
  shield: 'M8 2 3 4v3.6c0 3 2 5.2 5 6.4 3-1.2 5-3.4 5-6.4V4Z',
  shieldCheck: 'M8 2 3 4v3.6c0 3 2 5.2 5 6.4 3-1.2 5-3.4 5-6.4V4ZM5.9 8.1l1.4 1.4 2.8-2.9',
  settings: 'M2.5 4.5h6M11.8 4.5h1.7M2.5 11.5h1.7M7.4 11.5h6.1M11.8 4.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0ZM7.4 11.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0Z',
  search: 'M7.2 12a4.8 4.8 0 1 0 0-9.6 4.8 4.8 0 0 0 0 9.6ZM13.5 13.5l-2.9-2.9',
  filter: 'M2.5 4h11M4.5 8h7M6.5 12h3',
  flag: 'M3.5 14V3c2.5-1.6 5.5 1.6 9 0v6.5c-3.5 1.6-6.5-1.6-9 0',
  folder: 'M2 4.5a1.5 1.5 0 0 1 1.5-1.5H6l1.5 1.8h5A1.5 1.5 0 0 1 14 6.3v5.7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12Z',
  file: 'M4.5 2h4.6L12.5 5.4V13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM9 2v3.5h3.5',
  bell: 'M12 5.8a4 4 0 0 0-8 0c0 4.2-1.8 5.5-1.8 5.5h11.6S12 10 12 5.8ZM9.2 13.5a1.4 1.4 0 0 1-2.4 0',
  help: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM6.3 6.3a1.7 1.7 0 0 1 3.3.5c0 1.2-1.6 1.5-1.6 2.5M8 11.4h.01',
  sun: 'M8 10.7a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4ZM8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.8 3.8l.9.9M11.3 11.3l.9.9M3.8 12.2l.9-.9M11.3 4.7l.9-.9',
  moon: 'M13.3 9.7A5.6 5.6 0 0 1 6.3 2.7a5.6 5.6 0 1 0 7 7Z',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.5v3.4M8 5.1h.01',
};

export function Glyph({ name, filled, className }) {
  return (
    <svg viewBox="0 0 16 16" className={cx('h-3.5 w-3.5 shrink-0', className)} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={['more', 'grip'].includes(name) ? 2.2 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
    </svg>
  );
}

/** A star that turns on and off: core team, pinned fields, followed people. */
export function StarButton({ on, label, className, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} className={cx('inline-flex shrink-0 p-0.5 disabled:cursor-default', on ? 'text-ink' : 'text-muted/50 hover:text-muted', className)} {...props}>
      <Glyph name="star" filled={on} className="!h-4 !w-4" />
    </button>
  );
}

/** One round action under a person or company, such as Email or Call. Off when it goes nowhere. */
export function QuickAction({ icon, label, active, href, onClick, external, title }) {
  const inner = <>
    <span className={cx('flex h-9 w-9 items-center justify-center rounded-full border transition group-hover:border-brand group-hover:text-brand', active ? 'border-brand/40 bg-brand-soft text-brand' : 'border-line bg-paper text-ink')}>
      <Glyph name={icon} filled={icon === 'star' && active} className="!h-4 !w-4" />
    </span>
    <span className={cx('mt-1 text-2xs', active ? 'font-semibold text-brand' : 'text-muted')}>{label}</span>
  </>;
  const look = 'group flex flex-col items-center';
  if (href) return <a href={href} title={title} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined} className={look}>{inner}</a>;
  if (onClick) return <button type="button" title={title} aria-pressed={active} onClick={onClick} className={look}>{inner}</button>;
  return <span title={title} aria-disabled="true" className="pointer-events-none flex flex-col items-center opacity-40">{inner}</span>;
}

/** The arrow on anything that opens in place: right when closed, down when open. */
export function Caret({ open, className }) {
  return <Glyph name="right" className={cx('!h-3 !w-3 text-muted transition', open && 'rotate-90', className)} />;
}

/**
 * A button that is only an icon. `label` says what it does. `boxed` gives it a border where it
 * stands beside boxed buttons. `busy` spins it. `href` makes it a link.
 */
export function IconButton({ icon = 'close', label, tone = 'neutral', boxed, busy, href, className, ...props }) {
  const small = useContext(ButtonSize) === 'sm'; // as tall as the buttons beside it
  const look = cx('icon-button inline-flex shrink-0 items-center justify-center text-muted transition disabled:cursor-not-allowed disabled:opacity-40',
    boxed ? cx(small ? 'h-9 w-9 sm:h-7 sm:w-7' : 'h-10 w-10 sm:h-8 sm:w-8', 'rounded-lg border border-line bg-surface shadow-card') : 'h-9 w-9 sm:h-7 sm:w-7 rounded-md',
    tone === 'danger' ? 'hover:bg-rose-50 hover:text-rose-700' : 'hover:bg-paper hover:text-ink', className);
  const inner = <Glyph name={icon} className={cx(boxed && '!h-4 !w-4', busy && 'animate-spin')} />;
  if (href) return <a href={href} aria-label={label} title={label} className={look} {...props}>{inner}</a>;
  return <button type="button" aria-label={label} title={label} className={look} {...props}>{inner}</button>;
}

/** Read something again: always this icon, never a word, so it looks the same on every page. Say what is read when the page has two. */
export const RefreshButton = ({ label = 'Refresh', busy, disabled, ...props }) => (
  <IconButton boxed icon="refresh" label={busy ? 'Refreshing…' : label} busy={busy} disabled={busy || disabled} {...props} />
);

/** A small action inside text, a card or a list row that doesn't deserve a box. `inherit` for notices. */
export function TextButton({ tone = 'brand', className, children, href, ...props }) {
  const tones = {
    brand: 'text-xs text-brand',
    muted: 'text-xs text-muted hover:text-ink',
    danger: 'text-xs text-rose-700',
    inherit: 'underline',
  };
  const look = cx('font-medium hover:underline disabled:cursor-not-allowed disabled:opacity-40', tones[tone], className);
  if (href) return <a href={href} className={look} {...props}>{children}</a>;
  return <button type="button" className={look} {...props}>{children}</button>;
}

/** The way back to the list a record came from. Names the list, not "Back". */
export function BackLink({ className, children, href, ...props }) {
  const look = cx('mb-1 inline-flex min-h-[36px] items-center gap-1 pr-2 text-xs font-medium text-muted hover:text-ink sm:min-h-0 sm:pr-0', className);
  const inner = <><Glyph name="left" className="h-3 w-3" />{children}</>;
  if (href) return <a href={href} className={look} {...props}>{inner}</a>;
  return <button type="button" className={look} {...props}>{inner}</button>;
}

/** Search first, with the rest of the filters behind one Filters button. `count` is how many of the hidden ones are set. */
export function FilterBar({ search, chips, count = 0, onClear, children, className }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cx('panel space-y-2 p-2', className)}>
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {chips && <div className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto sm:w-auto">{chips}</div>}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:min-w-[240px]">
          <div className="min-w-0 flex-1">{search}</div>
          <Button size="sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{count ? `Filters (${count})` : 'Filters'}</Button>
          {onClear && <Button size="sm" onClick={onClear}>Clear</Button>}
        </div>
      </div>
      <div id={id} hidden={!open} className="border-t border-line pt-2">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{children}</div>
      </div>
    </div>
  );
}

export function Segmented({ value, onChange, options, size = 'md', label }) {
  return (
    <div role="radiogroup" aria-label={label} className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-paper p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'whitespace-nowrap rounded-md font-medium transition',
            size === 'sm' ? 'min-h-[32px] px-2.5 py-1.5 text-xs sm:min-h-0 sm:px-2 sm:py-0.5' : 'min-h-[36px] px-3 py-1.5 text-xs sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-sm',
            value === o.value ? 'bg-surface text-ink shadow-sm ring-1 ring-line/80' : 'text-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, info, action, children, className }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-0.5', className)}>
      {label && (
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="text-xs font-medium text-muted">{label}</label>
          {info && <Info>{info}</Info>}
          {action && <span className="ml-auto">{action}</span>}
        </div>
      )}
      {typeof children === 'function' ? children(id) : children}
      {hint && <p className="text-2xs text-muted">{hint}</p>}
    </div>
  );
}

const FIELD = 'rounded-lg border text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft disabled:text-muted';
export const fieldClass = ({ size = 'md', look = 'plain', tall } = {}) => look === 'bare' ? 'focus:outline-none focus:ring-2 focus:ring-brand-soft' : cx(FIELD,
  look === 'quiet' ? 'border-transparent bg-transparent hover:border-line focus:bg-surface disabled:hover:border-transparent' : 'border-line bg-surface disabled:bg-paper',
  size === 'sm' ? 'px-2 text-xs' : size === 'title' ? 'px-2.5 font-display text-lg font-bold' : 'px-2.5 text-sm',
  tall ? 'py-2 sm:py-1.5' : size === 'sm' ? 'h-9 sm:h-7' : 'h-10 sm:h-8');
const inputClass = cx(fieldClass(), 'w-full');

/**
 * The box you type in or pick from, without a label. With a label use TextInput, Select or TextArea.
 * size sm: toolbars and rows. size title: a record's name or its one big figure. look quiet: edit in place, no border until you point at it. look bare:
 * keeps only the focus ring, for a coloured status. `className` is for width and spacing.
 */
export const Input = forwardRef(function Input({ size, look, className, ...props }, ref) {
  return <input ref={ref} className={cx(fieldClass({ size, look }), className)} {...props} />;
});
export const Picker = forwardRef(function Picker({ size, look, className, ...props }, ref) {
  if (look === 'bare') {
    return <select ref={ref} className={cx(fieldClass({ size, look }), className)} {...props} />;
  }
  return (
    <span className={cx('relative inline-flex min-w-0 items-center', className)}>
      <select ref={ref} className={cx(fieldClass({ size, look }), 'w-full appearance-none pr-8')} {...props} />
      <Glyph name="down" className="pointer-events-none absolute right-2 text-muted" />
    </span>
  );
});
export const TextBox = forwardRef(function TextBox({ size, look, className, ...props }, ref) {
  return <textarea ref={ref} className={cx(fieldClass({ size, look, tall: true }), className)} {...props} />;
});

/** Scrolls sideways when it has to, and only then can the keyboard reach it, to scroll with the arrow keys. */
export function ScrollArea({ label, className, children }) {
  const box = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const check = () => { if (box.current) setScrolls(box.current.scrollWidth > box.current.clientWidth + 1); };
    const watch = new ResizeObserver(check);
    watch.observe(box.current);
    for (const child of box.current.children) watch.observe(child);
    return () => watch.disconnect();
  }, []);
  return <div ref={box} className={cx('overflow-x-auto', className)} {...(scrolls && { tabIndex: 0, role: 'group', 'aria-label': label })}>{children}</div>;
}

/**
 * Every table. Rules, padding and header look come from here; cells set only alignment and colour.
 * flush: inside a padded card, so text lines up with the card title. tight: cells hold inputs.
 * sticky: keeps the header row pinned while scrolling vertically.
 * It scrolls sideways by itself when the screen is too narrow, with subtle edge shadows.
 */
export function DataTable({ flush, tight, sticky, size, className, label = 'Table', ...props }) {
  return <ScrollArea label={label} className="data-table-wrap"><table className={cx('data-table', flush && 'table-flush', tight && 'table-tight', sticky && 'table-sticky', size === 'sm' && '!text-xs', className)} {...props} /></ScrollArea>;
}

export function TextInput({ label, hint, info, value, onChange, className, ...props }) {
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => <input id={id} className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...props} />}
    </Field>
  );
}

export function Select({ label, hint, info, value, onChange, options, className, disabled, 'aria-label': ariaLabel }) {
  const hasGroups = options.some((o) => o.group);
  const grouped = hasGroups
    ? options.reduce((acc, o) => {
        const g = o.group || '';
        const last = acc.find((x) => x.group === g);
        if (last) last.items.push(o);
        else acc.push({ group: g, items: [o] });
        return acc;
      }, [])
    : null;
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <span className="relative inline-flex w-full min-w-0 items-center">
          <select id={id} aria-label={ariaLabel} disabled={disabled} className={cx(inputClass, 'appearance-none pr-8')} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
            {grouped
              ? grouped.map((sec) =>
                  sec.group ? (
                    <optgroup key={sec.group} label={sec.group}>
                      {sec.items.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : (
                    sec.items.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))
                  ),
                )
              : options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
          </select>
          <Glyph name="down" className="pointer-events-none absolute right-2.5 text-muted" />
        </span>
      )}
    </Field>
  );
}

export function TextArea({ label, hint, info, value, onChange, rows = 3, className, ...props }) {
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <textarea
          id={id}
          rows={rows}
          className={cx(fieldClass({ tall: true }), 'w-full')}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          {...props}
        />
      )}
    </Field>
  );
}

/**
 * Number input that formats as you leave it. kind: 'money' | 'percent' | 'number'.
 * Percent values are stored as fractions (0.05) and shown as 5.
 */
export function NumberInput({ label, hint, info, value, onChange, kind = 'number', step, min, max, className, suffix }) {
  const toText = (v) => {
    if (!Number.isFinite(v)) return '';
    if (kind === 'percent') return String(Math.round(v * 10000) / 100);
    if (kind === 'money') return Math.round(v).toLocaleString('en-GB');
    return String(v);
  };
  const [text, setText] = useState(toText(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(toText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);
  const commit = (raw) => {
    const n = Number(String(raw).replace(/[^0-9.\-]/g, ''));
    if (raw === '' || !Number.isFinite(n)) return;
    let v = kind === 'percent' ? n / 100 : n;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    onChange(v);
  };
  const prefix = kind === 'money' ? '£' : null;
  const unit = suffix ?? (kind === 'percent' ? '%' : null);
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <div className="relative">
          {prefix && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted">{prefix}</span>}
          <input
            id={id}
            inputMode="decimal"
            className={cx(inputClass, 'tabular-nums', prefix && 'pl-6', unit && 'pr-8')}
            value={text}
            step={step}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              commit(text);
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onChange={(e) => {
              setText(e.target.value);
              commit(e.target.value);
            }}
          />
          {unit && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-muted">{unit}</span>}
        </div>
      )}
    </Field>
  );
}

/**
 * One big amount in pounds that a whole window is about, with a step down and up either side. Tapping it selects
 * the lot, so the next figure is typed straight over it. `className` sets the text colour.
 */
export function FigureInput({ label, value, onChange, step = 500, className }) {
  const shown = Number.isFinite(value) && value > 0 ? `£${Math.round(value).toLocaleString('en-GB')}` : '';
  const [text, setText] = useState(null); // only while typing
  const type = (raw) => {
    setText(raw);
    const digits = raw.replace(/[^0-9.]/g, '');
    onChange(digits && Number.isFinite(Number(digits)) ? Number(digits) : null);
  };
  const by = (n) => onChange(Math.max(step, (value || 0) + n));
  return (
    <div className="flex items-center gap-2">
      <IconButton boxed icon="minus" label={`£${step} less`} disabled={!(value > step)} onClick={() => by(-step)} />
      <input aria-label={label} inputMode="decimal" autoComplete="off" value={text ?? shown} placeholder="£"
        className={cx(fieldClass({ look: 'bare' }), 'figure-input h-12 min-w-0 flex-1 rounded-lg bg-transparent text-center font-display text-4xl font-bold tabular-nums tracking-tight placeholder:text-muted/70', className)}
        onFocus={(e) => { setText(shown); const box = e.target; requestAnimationFrame(() => box.select()); }}
        onBlur={() => setText(null)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onChange={(e) => type(e.target.value)} />
      <IconButton boxed icon="add" label={`£${step} more`} onClick={() => by(step)} />
    </div>
  );
}

/** Labelled slider with live value. */
export function Slider({ label, value, onChange, min, max, step = 1, format = (v) => v }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)_68px] items-center gap-2.5 py-0.5">
      <label htmlFor={id} className="text-sm text-muted">
        {label}
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-ink" />
      <span className="text-right text-sm font-semibold tabular-nums text-ink">{format(value)}</span>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, info }) {
  const control = (
    <label className="flex cursor-pointer items-start gap-2 py-1 sm:py-0">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-line transition peer-checked:bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white/95 shadow-sm transition peer-checked:translate-x-4" />
      </span>
      <span>
        <span className="block text-sm leading-snug text-ink">{label}</span>
        {hint && <span className="block text-2xs leading-snug text-muted">{hint}</span>}
      </span>
    </label>
  );
  return info ? <div className={cx('flex gap-1.5', hint ? 'items-start' : 'items-center')}>{control}<span className={hint ? 'mt-0.5' : undefined}><Info>{info}</Info></span></div> : control;
}

const CHIP_ON = {
  brand: 'border-brand/40 bg-brand-soft text-brand',
  success: 'border-emerald-600/40 bg-emerald-50 text-emerald-700',
  warning: 'border-amber-500/50 bg-amber-50 text-amber-800',
  danger: 'border-rose-300 bg-rose-50 text-rose-700',
  neutral: 'border-ink/30 bg-paper text-ink',
  info: 'border-sky-500/40 bg-sky-50 text-sky-700',
  purple: 'border-indigo-500/40 bg-indigo-50 text-indigo-700',
};

/** One filter or choice in a row of pills. `tone` colours it when on, for answers with a meaning. */
export function Chip({ active, tone = 'brand', count, className, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={!!active}
      className={cx(
        'inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 sm:h-7 sm:px-2.5',
        active ? CHIP_ON[tone] : 'border-line bg-surface text-muted hover:border-brand/30 hover:text-ink',
        className,
      )}
      {...props}
    >
      {children}
      {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
    </button>
  );
}

/** Keeps the open tab in view when a strip of tabs is wider than the screen. */
export function useTabInView(active, page = active) {
  const strip = useRef(null);
  useEffect(() => {
    const nav = strip.current;
    if (!nav) return undefined;
    const show = () => {
      const selected = nav.querySelector('[aria-current="page"]');
      if (!selected) return;
      const { left, right } = selected.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (left < bounds.left || right > bounds.right) nav.scrollLeft += left - bounds.left - 12;
    };
    show();
    const next = requestAnimationFrame(show); // once the new page has put its icons beside the strip
    // Icons beside the strip can arrive later and make it narrower.
    const watch = new ResizeObserver(show);
    watch.observe(nav);
    return () => { cancelAnimationFrame(next); watch.disconnect(); };
  }, [active, page]);
  return strip;
}

export function Tabs({ tabs, active, onChange, label = 'Sections' }) {
  const strip = useTabInView(active);
  return (
    <nav ref={strip} className="no-scrollbar -mb-px flex gap-0.5 overflow-x-auto border-b border-line" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          aria-current={active === t.id ? 'page' : undefined}
          className={tabClass(active === t.id)}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

/**
 * What most people never need: set-up details, addresses for other programs, fine tuning. One closed row,
 * the same on every page, last in its card or page. It stays as you left it. `name` keeps it apart from others.
 */
export function Advanced({ name, hint, label = 'Advanced', children }) {
  const [open, setOpen] = useKept(`advanced:${name}`, false);
  return (
    <section aria-label={label} className="panel-inset">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[40px] w-full items-center gap-2 px-3 py-1.5 text-left">
        <Caret open={open} />
        <span className="shrink-0 text-sm font-medium text-ink">{label}</span>
        {hint && !open && <span className="min-w-0 truncate text-xs text-muted">{hint}</span>}
      </button>
      {open && <div className="space-y-3 border-t border-line p-3 sm:space-y-4">{children}</div>}
    </section>
  );
}

/** `as="h1"` when it takes the place of the whole page. */
export function EmptyState({ icon, title, body, action, as = 'h2' }) {
  return (
    <div className="panel-inset flex flex-col items-center bg-paper/50 px-6 py-8 text-center sm:py-10">
      {icon && (
        <span className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-surface text-muted shadow-card ring-1 ring-line">
          <Glyph name={icon} className="!h-5 !w-5" />
        </span>
      )}
      <Heading as={as}>{title}</Heading>
      {body && <p className="mt-1 max-w-md text-xs text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'neutral', children }) {
  const styles = {
    neutral: 'border-line bg-paper text-ink/80',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    danger: 'border-rose-200 bg-rose-50 text-rose-800',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  };
  return <div className={cx('rounded-lg border px-2.5 py-1.5 text-xs leading-snug sm:text-sm', styles[tone])}>{children}</div>;
}

export function Row({ label, value, strong, tone, hint, info }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-2 border-t border-line/80 py-1 text-sm first:border-t-0', strong && 'font-semibold')}>
      <span className={strong ? 'text-ink' : 'text-muted'}>
        {label}
        {hint && <span className="ml-1 text-2xs font-normal text-muted">{hint}</span>}
        {info && <span className="ml-1"><Info>{info}</Info></span>}
      </span>
      <span className={cx('tabular-nums', tone ? TONE_TEXT[tone] : 'text-ink')}>{value}</span>
    </div>
  );
}

/**
 * `above`: opened from the chat panel, which itself sits over other dialogs. With no `footer` it gets a Close button,
 * so every popup ends the same way. For anything you fill in, use FormModal. `corner`: sits before Minimise and Close.
 */
export function Modal({ open, title, onClose, children, footer = <Button onClick={onClose}>Close</Button>, wide, above, canFold = true, corner }) {
  const panel = useRef(null);
  // Folded down beside the Ask button. Everything in it stays as it is (F-562).
  const [folded, setFolded] = useState(false);
  // Its page stays loaded until the window is closed, not just until it is opened again.
  const [kept, setKept] = useState(false);
  const [dockId, owner] = [useId(), useContext(PageOwner)];
  useEffect(() => { if (!open) { setFolded(false); setKept(false); } }, [open]);
  useEffect(() => (open && kept ? dock(dockId, owner) : undefined), [open, kept, dockId, owner]);
  const fold = () => { setKept(true); setFolded(true); };
  const reopen = () => { setFolded(false); requestAnimationFrame(() => panel.current?.focus({ preventScroll: true })); };
  const swipeStartY = useRef(null);
  const onHandleStart = (e) => {
    swipeStartY.current = e.touches?.[0]?.clientY ?? null;
  };
  const onHandleEnd = (e) => {
    const startY = swipeStartY.current;
    swipeStartY.current = null;
    const endY = e.changedTouches?.[0]?.clientY;
    if (startY != null && endY != null && endY - startY > 60) onClose();
  };
  useDialogFocus(panel, open, { field: true, within: '[data-dialog-body]' });
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] === panel.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  // A dialog opened from a menu is not in it.
  return <>{folded && createPortal(
    <button type="button" onClick={reopen} aria-label={`Open ${title} again`} title={`Open ${title} again`}
      className="panel-pop flex h-11 max-w-[13rem] shrink-0 items-center gap-2 px-3 text-sm font-semibold text-ink hover:border-brand">
      <Glyph name="up" className="text-muted" /><span className="truncate">{title}</span>
    </button>, dockRow())}{createPortal(
    <InMenu.Provider value={false}><div className={cx('modal-overlay anim-fade fixed inset-0 flex items-end justify-center overflow-y-auto overscroll-contain bg-scrim/45 pt-safe backdrop-blur-[1px] sm:items-start sm:p-6', above ? 'z-[120]' : 'z-[100]')} style={folded ? { display: 'none' } : undefined} onMouseDown={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role={folded ? undefined : 'dialog'}
        aria-modal={folded ? undefined : 'true'}
        aria-label={title}
        className={cx('modal-panel-enter flex min-w-0 max-h-[92dvh] w-full flex-col rounded-t-2xl border border-line/60 bg-elevated text-left shadow-float outline-none sm:mt-4 sm:max-h-[calc(100dvh-3rem)] sm:rounded-xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 justify-center pt-2 pb-1 sm:hidden"
          onTouchStart={onHandleStart}
          onTouchEnd={onHandleEnd}
          aria-hidden="true"
        >
          <span className="h-1 w-10 rounded-full bg-ink/25" />
        </div>
        <header
          className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5 sm:py-3"
          onTouchStart={onHandleStart}
          onTouchEnd={onHandleEnd}
        >
          <Heading as="h2" size="title" className="truncate">{title}</Heading>
          <div className="flex shrink-0 items-center gap-0.5">
            {corner}
            {canFold && <IconButton icon="down" label="Minimise" onClick={fold} />}
            <IconButton label="Close" onClick={onClose} />
          </div>
        </header>
        <div data-dialog-body="" className={cx('min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3.5', !footer && 'pb-safe')}><Buttons size={null}>{children}</Buttons></div>
        {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-paper/40 px-4 py-3 pb-safe sm:py-2.5"><Buttons size="md">{footer}</Buttons></footer>}
      </div>
    </div></InMenu.Provider>, document.body
  )}</>;
}

/** The logo's outline in soft grey, drawn round clockwise while something loads (F-564). */
export function LogoLoader({ size = 'md', className }) {
  const cell = 'M32 3 57.1 17.5v29L32 61 6.9 46.5v-29Z';
  return (
    <svg viewBox="2 0 60 64" aria-hidden="true" fill="none" strokeLinejoin="round" strokeLinecap="round"
      className={cx('logo-loader shrink-0', size === 'sm' ? 'h-4 w-4' : 'h-10 w-10', className)} strokeWidth={size === 'sm' ? 7 : 3.5}>
      <path d={cell} className="stroke-line" />
      {size !== 'sm' && <path d="M6.9 17.5 32 32l25.1-14.5M32 32v29" className="stroke-line" />}
      <path d={cell} pathLength="100" className="logo-loader-line stroke-muted/70" />
    </svg>
  );
}

/** Lightweight styled tooltip for primary shell chrome (mouse hover after 220ms, immediate on focus-visible). */
export function Tooltip({ content, shortcut, side = 'top', className, children }) {
  const triggerRef = useRef(null);
  const timer = useRef(null);
  const [pos, setPos] = useState(null);
  const id = useId();

  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (side === 'bottom') {
      setPos({ top: r.bottom + 6, left: r.left + r.width / 2, transform: 'translateX(-50%)' });
    } else if (side === 'right') {
      setPos({ top: r.top + r.height / 2, left: r.right + 8, transform: 'translateY(-50%)' });
    } else {
      setPos({ bottom: window.innerHeight - r.top + 6, left: Math.max(8, Math.min(window.innerWidth - 8, r.left + r.width / 2)), transform: 'translateX(-50%)' });
    }
  };
  const showSoon = (e) => {
    if (e?.pointerType && e.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(place, 220);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setPos(null);
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return undefined;
    const onScrollOrKey = () => hide();
    window.addEventListener('scroll', onScrollOrKey, true);
    window.addEventListener('keydown', onScrollOrKey);
    window.addEventListener('resize', onScrollOrKey);
    return () => {
      window.removeEventListener('scroll', onScrollOrKey, true);
      window.removeEventListener('keydown', onScrollOrKey);
      window.removeEventListener('resize', onScrollOrKey);
    };
  }, [pos]);

  if (!content) return children;
  return (
    <>
      <span
        ref={triggerRef}
        className={cx('inline-flex', className)}
        onPointerEnter={showSoon}
        onPointerLeave={hide}
        onPointerDown={hide}
        onFocus={(e) => { if (e.target.matches?.(':focus-visible')) place(); }}
        onBlur={hide}
      >
        {children}
      </span>
      {pos && createPortal(
        <span
          id={id}
          role="tooltip"
          style={pos}
          className="anim-pop pointer-events-none fixed z-[140] inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-solid px-2 py-1 text-2xs font-medium text-white shadow-float"
        >
          <span>{content}</span>
          {shortcut && (
            <kbd className="rounded bg-white/15 px-1 py-0.5 font-mono text-2xs leading-none text-white/90">{shortcut}</kbd>
          )}
        </span>,
        document.body,
      )}
    </>
  );
}

export function Spinner({ label = 'Loading' }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted">
      <LogoLoader size="sm" />
      {label}
    </span>
  );
}

export function verdictTone(verdict) {
  return { works: 'success', tight: 'warning', fails: 'danger' }[verdict] ?? 'neutral';
}

export function scoreTone(score) {
  if (score >= 75) return 'success';
  if (score >= 55) return 'warning';
  return 'danger';
}
