import { createPortal } from 'react-dom';
import { Info } from './Info.jsx';
import { keep, onOpenCard, readKept, useKept } from '../lib/remembered.js';
import { menuIcon } from '../lib/menuIcons.js';
import { dock, dockRow, PageOwner } from '../lib/dockedModals.js';
import { useDialogFocus } from '../lib/dialogFocus.js';

export { Info };
// Shared UI building blocks — ClickUp 3.0 inspired density, crisp micro-borders and mobile-friendly touch targets.
import { Children, createContext, forwardRef, isValidElement, memo, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

const HEADINGS = {
  page: 'min-w-0 break-words font-display text-base font-semibold leading-snug tracking-tight text-ink',
  title: 'min-w-0 break-words font-display text-base font-semibold leading-snug tracking-tight text-ink',
  section: 'min-w-0 text-sm font-semibold leading-snug tracking-tight text-ink',
  label: 'min-w-0 text-xs font-medium leading-snug text-muted',
};

/**
 * Every heading. page: the page or record name, one a page. title: the thing open in a panel or a
 * group of cards. section: a card or a part of one. label: quiet words over a short list.
 * `info` adds an (i) hint after it. `className` is for spacing only.
 */
export function Heading({ as: As = 'h3', size = 'section', info, className, children, ...props }) {
  if (!info) return <As className={cx(HEADINGS[size], className)} {...props}>{children}</As>;
  return <div className={cx('flex min-w-0 items-center gap-1.5', className)}><As className={HEADINGS[size]} {...props}>{children}</As><Info>{info}</Info></div>;
}

/** The look of one tab, for strips that need links or extras. Otherwise use Tabs. */
export const tabClass = (active) => cx('whitespace-nowrap border-b-2 px-2.5 py-2.5 text-sm font-medium leading-snug transition sm:px-2 sm:py-2',
  active ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink');

const FoldContext = createContext(null);

/**
 * A long settings page as a short list: every titled Card inside starts closed and opens in place.
 * The box at the top finds a card by its title or hint. Sections inside return their cards in a
 * fragment, not a spaced div, so this one gap sets the space between every card.
 */
export function FoldingCards({ children, placeholder = 'Find a setting', search = true }) {
  const [query, setQuery] = useState('');
  useEffect(() => onOpenCard(() => setQuery('')), []); // a card being opened by a search must not be filtered out
  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      {search && <Input type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} className="w-full sm:w-72" />}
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
      <div className="flex items-center gap-1.5 pr-3 sm:pr-4">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-paper/60 sm:min-h-[40px] sm:px-4">
          <Caret open={open} />
          <Heading as="h2" className="shrink-0">{title}</Heading>
          {subtitle && !open && <span className="min-w-0 truncate text-xs leading-snug text-muted">{subtitle}</span>}
        </button>
        {info && <Info>{info}</Info>}
        {open && actions}
      </div>
      {open && <FoldContext.Provider value={null}><div className={cx('border-t border-line', padded && 'p-3 sm:p-4')}>{children}</div></FoldContext.Provider>}
    </section>
  );
}

/** `fold` makes one closed row of it: set-up details and fine tuning that most visits don't need. Say what is inside in `subtitle`. */
export function Card(props) {
  const fold = useContext(FoldContext);
  if (props.fold !== false && (fold || props.fold) && typeof props.title === 'string' && !props.onHeaderClick) return <FoldedCard {...props} query={fold?.query} padded={props.padded !== false} />;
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
    <div ref={box}>
      {sections.map((s) => (s.main ? <div key={s.id} className="mb-3 sm:mb-4">{children(s.id)}</div> : (
        <section key={s.id} data-section={s.id} aria-label={s.label} className="scroll-mt-28 border-t border-line last:border-b lg:scroll-mt-14">
          <button type="button" aria-expanded={open.has(s.id)} onClick={() => toggle(s.id)} className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-paper/60 sm:min-h-[40px]">
            <Caret open={open.has(s.id)} />
            <Heading as="h2" className="shrink-0">{s.label}</Heading>
            {s.hint && !open.has(s.id) && <span className="min-w-0 truncate text-xs leading-snug text-muted">{s.hint}</span>}
          </button>
          {open.has(s.id) && <SectionLabel.Provider value={s.label.toLowerCase()}><div className="pb-4 pt-1.5">{children(s.id)}</div></SectionLabel.Provider>}
        </section>
      )))}
    </div>
  );
}

/** Controls for the top right corner of the next card down, such as Today's hide and move (F-413). Cards inside that card don't repeat them. A card headed by TableHeader shows them there. */
export const CardCorner = createContext(null);
/** A link for the same top bar that shows only while you point at the card. It goes before the card's own buttons, so while it is hidden they stay at the edge. */
export const CardLink = createContext(null);
/** Fold state for Today reports so every report on Today gets a chevron and matching title indent (F-631). */
export const TodayCardFold = createContext(null);
/** Inside the card that has shown them, nothing repeats them. */
export const CornerDone = ({ children }) => <CardLink.Provider value={null}><CardCorner.Provider value={null}>{children}</CardCorner.Provider></CardLink.Provider>;

/**
 * A card's own buttons, with the link floating beside them, or above them on a phone, where they can fill the line.
 * The link takes no room, so hidden or shown it never moves a title or a button (F-611). With no buttons it floats at
 * the end of the bar, which must be `relative`.
 */
export function CornerEnd({ link, className, children }) {
  if (!children) return link ? <span className="absolute right-0 top-1/2 z-10 -translate-y-1/2 rounded-md pointer-events-none hover:bg-surface">{link}</span> : null;
  return (
    <div className={cx(link && 'relative', className)}>
      {link && <span className="absolute right-0 z-10 rounded-md pointer-events-none hover:bg-surface max-sm:bottom-full sm:right-full sm:top-1/2 sm:-translate-y-1/2">{link}</span>}
      {children}
    </div>
  );
}

/** Where both go when a report has no Card or TableHeader to head it. */
export function CornerControls() {
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  return <CornerEnd link={link} className="flex shrink-0 items-center">{corner}</CornerEnd>;
}

/** A report made of several cards. `bar` and `actions` are its top row, which takes the corner controls once for all of them. */
export function CornerBar({ bar, actions, children }) {
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  const hasTop = Boolean(bar || actions || link || corner);
  return (
    <div className="space-y-3 sm:space-y-4" data-report="">
      {hasTop && (
        <div className={cx('relative flex flex-wrap items-center gap-2', !bar && !actions && !corner && 'h-0')}>
          {bar}
          <CornerEnd link={link} className="ml-auto flex items-center gap-2">{(actions || corner) && <>{actions}{corner}</>}</CornerEnd>
        </div>
      )}
      <CornerDone>{children}</CornerDone>
    </div>
  );
}

function PlainCard({ title, subtitle, info, actions, children, className, padded = true, onHeaderClick, collapsed }) {
  if (useSaidAbove(title)) title = null;
  const [link, corner, fold] = [useContext(CardLink), useContext(CardCorner), useContext(TodayCardFold)];
  const headed = Boolean(title || actions || info || subtitle);
  const isClosed = Boolean(collapsed || (fold && headed && fold.closed));
  const toggleFold = fold ? fold.toggle : undefined;
  const headerClick = onHeaderClick || (toggleFold ? (e) => { if (!e.target.closest('a,button,input,select')) toggleFold(); } : undefined);
  const wrappedTitle = title && (fold && !onHeaderClick
    ? (
      <button type="button" aria-expanded={!isClosed} onClick={toggleFold} className="flex min-h-6 w-full items-center gap-2 text-left">
        <span className="flex w-4 shrink-0 items-center justify-center"><Caret open={!isClosed} /></span>
        <Heading as="h2">{title}</Heading>
      </button>
    )
    : <Heading as="h2">{title}</Heading>);
  return (
    <section onClick={isClosed ? headerClick : undefined} className={cx('panel', isClosed && 'cursor-pointer self-start', padded && 'p-3 sm:p-4', className)}>
      {headed && (
        <header onClick={isClosed ? undefined : headerClick} className={cx('flex items-center gap-1', !isClosed && 'mb-2.5', headerClick && 'cursor-pointer')}>
          <div className="relative flex min-h-[28px] min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="min-w-0">
            {(title || info) && (
              <div className="flex items-center gap-1.5">
                {wrappedTitle}
                {info && <Info>{info}</Info>}
              </div>
            )}
            {!isClosed && subtitle && <p className="mt-0.5 text-xs leading-snug text-muted">{subtitle}</p>}
          </div>
          {!isClosed && <CornerEnd link={link} className="ml-auto max-w-full">{actions && <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">{actions}</div>}</CornerEnd>}
          </div>
          {corner && <div className="-mr-1.5 flex shrink-0 items-center">{corner}</div>}
        </header>
      )}
      {!isClosed && (
        <TodayCardFold.Provider value={null}>
          {(corner || link) && headed ? <CornerDone>{children}</CornerDone> : children}
        </TodayCardFold.Provider>
      )}
    </section>
  );
}

const TONES = {
  neutral: 'bg-paper text-ink/80',
  accent: 'bg-brand-soft text-brand',
  success: 'bg-status-good-soft text-status-good-ink',
  warning: 'bg-status-warn-soft text-status-warn-ink',
  danger: 'bg-status-bad-soft text-status-bad-ink',
  info: 'bg-status-info-soft text-status-info-ink',
  purple: 'bg-indigo-50 text-indigo-700',
  solidDanger: 'bg-status-bad-soft text-status-bad-ink ring-1 ring-inset ring-rose-200',
};

// A status is a grey tag with a dot in its colour. The dot is told apart from the words, so nothing rests on colour alone.
const DOTS = { accent: 'bg-brand', success: 'bg-status-good', warning: 'bg-status-warn', danger: 'bg-status-bad', info: 'bg-status-info', purple: 'bg-indigo-500', neutral: 'bg-ink/30' };
export const Dot = memo(function Dot({ tone = 'neutral', className }) {
  return <span aria-hidden="true" className={cx('h-1.5 w-1.5 shrink-0 rounded-full', DOTS[tone] || DOTS.neutral, className)} />;
});

export const TONE_TEXT = {
  neutral: 'text-ink',
  success: 'text-status-good-ink',
  warning: 'text-status-warn-ink',
  danger: 'text-status-bad-ink',
  accent: 'text-brand',
  info: 'text-status-info-ink',
  purple: 'text-indigo-700',
};

const InRow = createContext(false);

/** Figures side by side in one box, split by thin lines. Put `Stat`s in it: they drop their own box and fill the width. `strip`: edge to edge over a list, with no box. `three`: three to a line, for six. */
export function FigureRow({ label = 'Figures', strip, three, children, className }) {
  return (
    <div role="group" aria-label={label} className={cx(strip ? 'border-b border-line' : 'panel', 'overflow-hidden', className)}>
      <FigureCells three={three}>{children}</FigureCells>
    </div>
  );
}

// Each figure draws the line above and to its left; the first of each kind falls outside the box, so none shows at the edge.
const FigureCells = ({ three, children }) => (
  <InRow.Provider value={three ? 3 : true}>
    <div className="-ml-px -mt-px flex flex-wrap">{children}</div>
  </InRow.Provider>
);

/** One headline figure, at most seven to a line. In a `FigureRow` or an `Answer` it is part of the row; by itself it has its own box (F-121). */
export function Stat({ label, value, hint, info, href, onClick, hintTone, dark: _dark, tone = 'neutral' }) {
  const inRow = useContext(InRow);
  const Box = href ? 'a' : onClick ? 'button' : 'div';
  return (
    <Box data-figure="" data-reads="" href={href} onClick={onClick} type={Box === 'button' ? 'button' : undefined} className={cx('min-w-0 text-left px-3 py-2.5', inRow ? 'grow basis-[40%] border-l border-t border-line bg-surface' : 'panel h-full', inRow && (inRow === 3 ? 'sm:basis-[30%]' : 'sm:basis-[max(8.5rem,14.28%)]'), (href || onClick) && 'block hover:bg-paper/60')}>
      <div className="flex items-center gap-1">
        <span className="truncate text-xs font-medium leading-snug text-muted">{label}</span>
        {info && <Info>{info}</Info>}
      </div>
      <div className={cx('mt-0.5 truncate font-display text-xl font-semibold leading-tight tabular-nums', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className={cx('mt-0.5 truncate text-xs leading-snug', (hintTone && TONE_TEXT[hintTone]) || 'text-muted')} title={typeof hint === 'string' ? hint : undefined}>{hint}</div>}
    </Box>
  );
}

const ANSWER_LOOK = {
  neutral: 'text-muted',
  success: 'text-emerald-700',
  warning: 'text-amber-800',
  danger: 'text-rose-700',
};

/**
 * What the page is for, said first and biggest: one figure or a few words, what it means in colour and in words, a
 * picture if that is quicker than reading, and what to do about it. One to a page. `figures` are the `Stat`s behind it.
 */
export function Answer({ label, tone = 'neutral', figure, unit, title, info, body, picture, actions, figures, children }) {
  const words = ANSWER_LOOK[tone] || ANSWER_LOOK.neutral;
  return (
    <section aria-label={label} data-answer="" className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 p-3 sm:p-4">
        <div className="min-w-0 grow basis-72">
          <div className="flex items-center gap-1 text-xs font-medium text-ink/70">{label}{info && <Info>{info}</Info>}</div>
          {figure != null && (
            <p className={cx('mt-0.5 break-words font-display text-4xl font-semibold leading-none tabular-nums tracking-tight text-ink')}>
              {figure}{unit && <span className="ml-1.5 text-base font-semibold tracking-normal">{unit}</span>}
            </p>
          )}
          {title && <p className={cx('font-display font-semibold leading-tight', figure != null ? cx('mt-2 text-sm', words) : 'mt-0.5 text-xl text-ink')}>{title}</p>}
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

/**
 * A status word straight from the server (“awaiting_approval”) is shown as words (“Awaiting approval”).
 * Grey, with a dot for its tone. `soft` colours the whole tag, for what kind of thing it is, not how it is doing.
 */
export const Tag = memo(function Tag({ tone = 'neutral', soft, children, className, title }) {
  const plain = !soft && tone !== 'solidDanger';
  return (
    <span title={title} className={cx('chip', plain ? TONES.neutral : TONES[tone] || TONES.neutral, className)}>
      {plain && tone !== 'neutral' && <Dot tone={tone} />}
      {typeof children === 'string' ? <span className="min-w-0 truncate">{/^[a-z][a-z_ ]*$/.test(children) ? children[0].toUpperCase() + children.slice(1).replaceAll('_', ' ') : children}</span> : children}
    </span>
  );
});

const FACES = ['bg-sky-100 text-sky-800', 'bg-violet-100 text-violet-800', 'bg-emerald-100 text-emerald-800', 'bg-amber-100 text-amber-900', 'bg-rose-100 text-rose-800', 'bg-indigo-100 text-indigo-800'];

/** A person's or company's letters, always in the same colour for the same name. People are round, companies square. */
export const Avatar = memo(function Avatar({ name, company, size = 'sm', className, title }) {
  const said = String(name || '').trim();
  const letters = said.split(/\s+/).filter(Boolean).slice(0, company ? 1 : 2).map((w) => w[0].toUpperCase()).join('');
  const face = said ? FACES[[...said].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 997, 7) % FACES.length] : 'bg-paper text-muted';
  return (
    <span aria-hidden="true" title={title} className={cx('inline-flex shrink-0 items-center justify-center font-semibold', company ? 'rounded-md' : 'rounded-full',
      size === 'lg' ? 'h-10 w-10 text-sm' : size === 'xs' ? 'h-5 w-5 text-2xs' : 'h-6 w-6 text-2xs', face, className)}>{letters || '–'}</span>
  );
});

const TILES = {
  portfolio: ['home', 'bg-sky-100 text-sky-800'], deals: ['board', 'bg-violet-100 text-violet-800'], projects: ['check', 'bg-emerald-100 text-emerald-800'],
  contacts: ['people', 'bg-amber-100 text-amber-900'], companies: ['folder', 'bg-indigo-100 text-indigo-800'],
};
/** The small coloured square that stands for one kind of record, the same in the menu, over its list and on its page. */
export const RecordTile = memo(function RecordTile({ kind, className }) {
  const [icon, look] = TILES[kind] || TILES.portfolio;
  return <span aria-hidden="true" className={cx('inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]', look, className)}><Glyph name={icon} className="!h-3 !w-3" /></span>;
});
export const hasTile = (kind) => kind in TILES;

export function Metric({ label, value, hint, tone = 'neutral', size = 'md' }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-surface px-3 py-2.5">
      <div className="truncate text-xs font-medium leading-snug text-muted">{label}</div>
      <div className={cx('mt-0.5 font-display font-semibold leading-tight tabular-nums', size === 'lg' ? 'text-xl' : 'text-base', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs leading-snug text-muted">{hint}</div>}
    </div>
  );
}

/** Everything you press, type in or pick from is this tall, on every page and in every popup. A thumb needs more on a phone. */
export const CONTROL = 'h-9 text-sm sm:h-7';
const SQUARE = 'h-9 w-9 sm:h-7 sm:w-7';

/** Inside a dropdown menu, where each button gets the picture for its words (lib/menuIcons.js, F-514). */
export const InMenu = createContext(false);
function withMenuIcon(children, danger) {
  const parts = Children.toArray(children);
  if (!parts.length || isValidElement(parts[0])) return children; // it already starts with one
  return <><Glyph name={menuIcon(parts.filter((c) => !isValidElement(c)).join(''))} className={danger ? undefined : 'text-muted'} /><span className="min-w-0 flex-1 text-left">{children}</span></>;
}

const BUTTON_STYLES = {
  solid: 'bg-paper text-ink border-edge hover:bg-line/70 font-semibold',
  primary: 'bg-brand-soft text-brand border-brand/30 hover:bg-brand/15 hover:border-brand/50',
  secondary: 'bg-surface text-ink hover:bg-paper border-edge',
  danger: 'bg-surface text-status-bad-ink hover:bg-status-bad-soft border-rose-200',
  dangerSolid: 'bg-status-bad-soft text-status-bad-ink border-rose-300 hover:bg-rose-100 font-semibold',
  inverse: 'bg-white/10 text-white hover:bg-white/20 border-white/10',
};

/** Every button. Pass `href` for one that goes somewhere, so it is a real link that looks the same. */
export function Button({ variant = 'secondary', className, children, href, ...props }) {
  const inner = useContext(InMenu) ? withMenuIcon(children, variant === 'danger') : children;
  const look = cx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 font-medium transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100', CONTROL, BUTTON_STYLES[variant], className);
  if (href) return <a href={href} className={look} {...props}>{inner}</a>;
  return <button type="button" className={look} {...props}>{inner}</button>;
}

const GLYPHS = {
  expand: 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4',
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
  undo: 'M5.5 3 2.5 6l3 3M2.8 6H9a4 4 0 0 1 0 8H6',
  redo: 'm10.5 3 3 3-3 3M13.2 6H7a4 4 0 0 0 0 8h3',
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
  mic: 'M8 2.2a2.2 2.2 0 0 0-2.2 2.2v3.2a2.2 2.2 0 0 0 4.4 0V4.4A2.2 2.2 0 0 0 8 2.2ZM4 7.6a4 4 0 0 0 8 0M8 11.6V14M5.8 14h4.4',
  volume: 'M3 6.3h2.4L8.8 3.6v8.8L5.4 9.7H3ZM11 5.6a3.4 3.4 0 0 1 0 4.8M12.8 3.9a5.8 5.8 0 0 1 0 8.2',
  stop: 'M4.2 4.2h7.6v7.6H4.2Z',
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
  bellOff: 'M12 5.8a4 4 0 0 0-6.2-3.3M4 5.8c0 4.2-1.8 5.5-1.8 5.5h9.1M9.2 13.5a1.4 1.4 0 0 1-2.4 0M2 2l12 12',
  alert: 'M8 2.8v6.2M8 12.2h.01',
  help: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM6.3 6.3a1.7 1.7 0 0 1 3.3.5c0 1.2-1.6 1.5-1.6 2.5M8 11.4h.01',
  sun: 'M8 10.7a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4ZM8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.8 3.8l.9.9M11.3 11.3l.9.9M3.8 12.2l.9-.9M11.3 4.7l.9-.9',
  moon: 'M13.3 9.7A5.6 5.6 0 0 1 6.3 2.7a5.6 5.6 0 1 0 7 7Z',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.5v3.4M8 5.1h.01',
  percent: 'm12 4-8 8M4.6 6.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2ZM11.4 13a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Z',
  tag: 'M2.5 3.5v4.2l5.8 5.8 4.9-4.9-5.8-5.8H3.2a.7.7 0 0 0-.7.7ZM5.3 5.6h.01',
  number: 'M6.2 2.8 4.8 13.2M11.2 2.8 9.8 13.2M2.8 6h10.8M2.4 10h10.8',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  table: 'M2 3h12v10H2ZM2 6.3h12M2 9.7h12M6.2 3v10',
  board: 'M2.5 3h3v10h-3ZM6.8 3h3v6.5h-3ZM11 3h3v8.5h-3Z',
  gantt: 'M2 3.5h5.5v2H2ZM5 7h6v2H5ZM8.5 10.5H14v2H8.5Z',
  map: 'm2 4 4-1.5 4 1.5 4-1.5V12l-4 1.5L6 12l-4 1.5ZM6 2.5V12M10 4v9.5',
  cards: 'M2.5 2.5h4.5V7H2.5ZM9 2.5h4.5V7H9ZM2.5 9H7v4.5H2.5ZM9 9h4.5v4.5H9Z',
  sort: 'M4.5 13V3M2 5.5 4.5 3 7 5.5M11.5 3v10M9 10.5l2.5 2.5 2.5-2.5',
  chart: 'M2.5 13.5h11M4.3 11V7.5M8 11V3M11.7 11V5.5',
};

export const Glyph = memo(function Glyph({ name, filled, className }) {
  return (
    <svg viewBox="0 0 16 16" className={cx('h-3.5 w-3.5 shrink-0', className)} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'more' || name === 'grip' ? 2.2 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
    </svg>
  );
});

/** A star that turns on and off: core team, pinned fields, followed people. */
export function StarButton({ on, label, className, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} className={cx('inline-flex shrink-0 p-0.5 disabled:cursor-default', on ? 'text-ink' : 'text-muted/50 hover:text-muted', className)} {...props}>
      <Glyph name="star" filled={on} className="!h-4 !w-4" />
    </button>
  );
}

/** The arrow on anything that opens in place: right when closed, down when open. */
export function Caret({ open, className }) {
  return <Glyph name="right" className={cx('!h-3 !w-3 text-muted transition', open && 'rotate-90', className)} />;
}

/**
 * A button that is only an icon. `label` says what it does. `boxed` gives it a border where it
 * stands beside boxed buttons. `busy` spins it. `href` makes it a link. `active` gives a subtle tint.
 */
export function IconButton({ icon = 'close', label, tone = 'neutral', active, boxed, busy, href, className, ...props }) {
  const look = cx('icon-button inline-flex shrink-0 items-center justify-center transition disabled:cursor-not-allowed disabled:opacity-40',
    SQUARE, 'rounded-lg', boxed && 'border border-edge bg-surface',
    active && tone === 'danger' ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
      : active ? 'bg-brand-soft text-brand hover:bg-brand/15'
        : tone === 'danger' ? 'text-muted hover:bg-rose-50 hover:text-rose-700'
          : 'text-muted hover:bg-paper hover:text-ink', className);
  const inner = <Glyph name={icon} className={cx(boxed && '!h-4 !w-4', busy && 'animate-spin')} />;
  if (href) return <a href={href} aria-label={label} title={label} className={look} {...props}>{inner}</a>;
  return <button type="button" aria-label={label} title={label} aria-pressed={active !== undefined ? Boolean(active) : undefined} className={look} {...props}>{inner}</button>;
}

/** Read something again: always this icon, never a word, so it looks the same on every page. Say what is read when the page has two. */
export const RefreshButton = ({ label = 'Refresh', busy, disabled, ...props }) => (
  <IconButton boxed icon="refresh" label={busy ? 'Refreshing…' : label} busy={busy} disabled={busy || disabled} {...props} />
);

/** A small action inside text, a card or a list row that doesn't deserve a box. `inherit` for notices. */
export function TextButton({ tone = 'brand', className, children, href, ...props }) {
  const tones = {
    brand: 'text-xs text-ink/80 hover:text-ink',
    muted: 'text-xs text-muted hover:text-ink',
    danger: 'text-xs text-rose-700',
    inherit: 'underline',
  };
  const look = cx('inline-flex min-h-6 min-w-6 items-center gap-1 font-medium leading-snug hover:underline disabled:cursor-not-allowed disabled:opacity-40', tones[tone], className);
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
          <Button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{count ? `Filters (${count})` : 'Filters'}</Button>
          {onClear && <Button onClick={onClear}>Clear</Button>}
        </div>
      </div>
      <div id={id} hidden={!open} className="border-t border-line pt-2">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{children}</div>
      </div>
    </div>
  );
}

export function Segmented({ value, onChange, options, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="no-scrollbar inline-flex h-9 max-w-full items-center overflow-x-auto rounded-lg border border-line bg-paper p-0.5 sm:h-7">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex h-full items-center justify-center whitespace-nowrap rounded-md px-2.5 text-sm font-medium leading-none transition',
            value === o.value ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink',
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
    <div className={cx('flex flex-col gap-1', className)}>
      {label && (
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="text-xs font-medium leading-snug text-muted">{label}</label>
          {info && <Info>{info}</Info>}
          {action && <span className="-my-1 ml-auto flex">{action}</span>}
        </div>
      )}
      {typeof children === 'function' ? children(id) : children}
      {hint && <p className="text-xs leading-snug text-muted">{hint}</p>}
    </div>
  );
}

const FIELD = 'rounded-lg border text-ink placeholder:text-muted focus:border-ink/40 focus:outline-none focus:ring-2 focus:ring-ink/10 disabled:text-muted';
export const fieldClass = ({ size, look = 'plain', tall } = {}) => look === 'bare' ? 'focus:outline-none focus:ring-2 focus:ring-brand-soft' : cx(FIELD,
  look === 'quiet' ? 'border-transparent bg-transparent hover:border-line focus:bg-surface disabled:hover:border-transparent' : 'border-edge bg-surface disabled:bg-paper',
  'px-2.5', tall ? 'py-2 text-sm sm:py-1' : CONTROL, size === 'title' && 'font-semibold');
const inputClass = cx(fieldClass(), 'w-full');

/**
 * The box you type in or pick from, without a label. With a label use TextInput, Select or TextArea.
 * size title: a record's name or its one big figure, in bold. look quiet: edit in place, no border until you point at it. look bare:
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
 * grid: fine lines between columns. On unless it is flush or tight.
 * It scrolls sideways by itself when the screen is too narrow, with subtle edge shadows.
 */
export function DataTable({ flush, tight, sticky, grid = !flush && !tight, className, label = 'Table', availableFields=[], onAddField, onSort, ...props }) {
  const tableRef = useRef(null);
  const [menu, setMenu] = useState(null);
  const [hiddenCols, setHiddenCols] = useState([]);

  useEffect(() => {
    const tbl = tableRef.current;
    if (!tbl) return;
    const set = new Set(hiddenCols);
    tbl.querySelectorAll('tr').forEach((tr) => {
      Array.from(tr.children).forEach((cell, idx) => {
        cell.style.display = set.has(idx) ? 'none' : '';
      });
    });
  }, [hiddenCols, props.children]);

  useEffect(() => {
    if (!menu) return;
    const close = (e) => {if(!e.target?.closest?.('[aria-label="Column options"]'))setMenu(null);};
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const handleContextMenu = (e) => {
    const th = e.target.closest('thead th');
    if (!th || !tableRef.current?.contains(th)) return;
    e.preventDefault();
    const cells = Array.from(th.parentElement?.children || []);
    const colIdx = cells.indexOf(th);
    if (colIdx < 0) return;
    setMenu({ x: e.clientX, y: e.clientY, colIdx, labels:Array.from(th.parentElement.children,(cell,i)=>cell.textContent.trim() || 'Column '+(i+1)), colLabel: th.textContent?.trim() || `Column ${colIdx + 1}` });
  };

  const sortCol = (colIdx, dir) => {
    if (onSort) {
      onSort(colIdx, dir);
      setMenu(null);
      return;
    }
    const tbody = tableRef.current?.querySelector('tbody');
    if (!tbody) return;
    const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
    const parseVal = (tr) => {
      const raw = (tr.children[colIdx]?.textContent || '').trim();
      const num = Number(raw.replace(/[£,$%,\s]/g, ''));
      return Number.isFinite(num) && raw !== '' && raw !== '—' ? num : raw.toLowerCase();
    };
    rows.sort((a, b) => {
      const va = parseVal(a);
      const vb = parseVal(b);
      if (typeof va === 'number' && typeof vb === 'number') return dir === 'asc' ? va - vb : vb - va;
      return dir === 'asc' ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });
    rows.forEach((r) => tbody.appendChild(r));
    setMenu(null);
  };

  return (
    <ScrollArea label={label} className="data-table-wrap rounded-xl border border-line">
      <table
        ref={tableRef}
        onContextMenu={handleContextMenu}
        className={cx('data-table', grid && 'table-grid', flush && 'table-flush', tight && 'table-tight', sticky && 'table-sticky', className)}
        {...props}
      />
      {menu && (
        <div
          role="dialog"
          aria-label="Column options"
          style={{ position: 'fixed', left: Math.min(menu.x, window.innerWidth - 220), top: Math.max(4,Math.min(menu.y, window.innerHeight - 410)),maxHeight:'95vh',overflowY:'auto', zIndex: 60 }}
          className="w-52 rounded-lg border border-edge bg-surface p-1 text-sm shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="truncate px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted">{menu.colLabel}</div>
          <button type="button" onClick={() => sortCol(menu.colIdx, 'asc')} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink hover:bg-paper">
            Sort ascending
          </button>
          <button type="button" onClick={() => sortCol(menu.colIdx, 'desc')} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink hover:bg-paper">
            Sort descending
          </button>
          <div className="my-1 border-t border-edge/60" />
          <button
            type="button"
            disabled={hiddenCols.length>=menu.labels.length-1}
            onClick={() => { setHiddenCols((prev) => (prev.includes(menu.colIdx) ? prev : [...prev, menu.colIdx])); setMenu(null); }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink hover:bg-paper"
          >
            Hide column
          </button>
          <details className="px-2 py-1.5">
            <summary className="cursor-pointer">Show column</summary>
            <div className="max-h-44 overflow-y-auto">
            {availableFields.map(field=><button key={field.key} type="button" className="block w-full py-1 text-left hover:text-brand"
              onClick={()=>{field.show();setMenu(null);}}>{field.label}</button>)}
            {menu.labels.map((label,i)=><button type="button" key={i} className="block w-full py-1 text-left disabled:text-muted"
              disabled={!hiddenCols.includes(i)} onClick={()=>{setHiddenCols(cols=>cols.filter(x=>x!==i));setMenu(null);}}>
              {hiddenCols.includes(i)?'':'✓ '}{label}</button>)}
            </div>
          </details>
          {hiddenCols.length > 0 && (
            <button
              type="button"
              onClick={() => { setHiddenCols([]); setMenu(null); }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink hover:bg-paper"
            >
              Show hidden columns ({hiddenCols.length})
            </button>
          )}
          <div className="my-1 border-t border-edge/60" />
          <button
            type="button"
            onClick={() => {
              setMenu(null);
              if (onAddField) onAddField();
              else window.location.hash = '#/settings/fields';
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink hover:bg-paper"
          >
            Add new field
          </button>
        </div>
      )}
    </ScrollArea>
  );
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
export function NumberInput({ label, hint, info, action, value, onChange, kind = 'number', step, min, max, className, suffix }) {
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
    <Field label={label} hint={hint} info={info} action={action} className={className}>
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
        className={cx(fieldClass({ look: 'bare' }), 'figure-input h-12 min-w-0 flex-1 rounded-lg bg-transparent text-center font-display text-4xl font-semibold tabular-nums tracking-tight placeholder:text-muted/70', className)}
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
  brand: 'border-ink/25 bg-paper text-ink',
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
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 font-medium transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100',
        CONTROL,
        active ? CHIP_ON[tone] : 'border-edge bg-surface text-muted hover:bg-paper hover:text-ink',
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
          className={cx(tabClass(active === t.id), 'flex items-center gap-1.5')}
        >
          {t.icon && <Glyph name={t.icon} className={active === t.id ? 'text-ink' : 'text-muted'} />}
          <span>{t.label}</span>
          {t.count > 0 && <span className="rounded bg-paper px-1 text-2xs tabular-nums text-muted">{t.count}</span>}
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
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-paper/60 sm:min-h-[40px] sm:px-4">
        <Caret open={open} />
        <span className="shrink-0 text-sm font-medium leading-snug text-ink">{label}</span>
        {hint && !open && <span className="min-w-0 truncate text-xs leading-snug text-muted">{hint}</span>}
      </button>
      {open && <div className="space-y-3 border-t border-line p-3 sm:space-y-4 sm:p-4">{children}</div>}
    </section>
  );
}

/** `as="h1"` when it takes the place of the whole page. */
export function EmptyState({ icon, title, body, action, as = 'h2' }) {
  return (
    <div className="panel-inset flex flex-col items-center bg-paper/40 p-6 text-center">
      {icon && (
        <span className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-surface text-muted shadow-card ring-1 ring-line">
          <Glyph name={icon} className="!h-5 !w-5" />
        </span>
      )}
      <Heading as={as}>{title}</Heading>
      {body && <p className="mt-1 max-w-md text-xs leading-snug text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

const NOTICE_STYLES = {
  neutral: 'border-line bg-paper text-ink/80',
  info: 'border-sky-200 bg-status-info-soft text-status-info-ink',
  warning: 'border-amber-200 bg-status-warn-soft text-status-warn-ink',
  danger: 'border-rose-200 bg-status-bad-soft text-status-bad-ink',
  success: 'border-emerald-200 bg-status-good-soft text-status-good-ink',
};

export const Notice = memo(function Notice({ tone = 'neutral', children }) {
  return <div className={cx('rounded-lg border px-3 py-2 text-sm leading-snug', NOTICE_STYLES[tone] || NOTICE_STYLES.neutral)}>{children}</div>;
});

export function Row({ label, value, strong, tone, hint, info }) {
  return (
    <div className={cx('flex items-center justify-between gap-3 border-t border-line py-1.5 text-sm leading-snug first:border-t-0', strong && 'font-semibold')}>
      <span className={cx('inline-flex min-w-0 items-center gap-1', strong ? 'text-ink' : 'text-muted')}>
        <span className="min-w-0 truncate">{label}</span>
        {hint && <span className="shrink-0 text-xs font-normal text-muted">{hint}</span>}
        {info && <Info>{info}</Info>}
      </span>
      <span className={cx('min-w-0 text-right tabular-nums', tone ? TONE_TEXT[tone] : 'text-ink')}>{value}</span>
    </div>
  );
}

/**
 * `above`: opened from the chat panel, which itself sits over other dialogs. With no `footer` it gets a Close button,
 * so every popup ends the same way. For anything you fill in, use FormModal. `corner`: sits before Minimise and Close.
 */
export function Modal({ fullMobile, open, title, onClose, children, footer = <Button onClick={onClose}>Close</Button>, wide, above, canFold = true, night = false, corner }) {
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
  // Keep one listener for the lifetime of the visible dialog, including live refreshes.
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (!open || folded) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, folded]);
  if (!open) return null;
  // A dialog opened from a menu is not in it.
  return <>{folded && createPortal(
    <button type="button" onClick={reopen} aria-label={`Open ${title} again`} title={`Open ${title} again`}
      className="panel-pop flex h-11 max-w-[13rem] shrink-0 items-center gap-2 px-3 text-sm font-semibold text-ink hover:border-brand">
      <Glyph name="up" className="text-muted" /><span className="truncate">{title}</span>
    </button>, dockRow())}{createPortal(
    <InMenu.Provider value={false}><div className={cx('modal-overlay fixed inset-0 flex items-end justify-center overflow-y-auto overscroll-contain pt-safe sm:items-start sm:p-6', night ? 'modal-overlay-night' : 'anim-fade bg-scrim/45 backdrop-blur-[1px]', above ? 'z-[120]' : 'z-[100]')} style={folded ? { display: 'none' } : undefined} onMouseDown={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role={folded ? undefined : 'dialog'}
        data-theme={night ? 'dark' : undefined}
        aria-modal={folded ? undefined : 'true'}
        aria-label={title}
        className={cx(fullMobile && 'max-sm:!max-h-dvh max-sm:h-dvh max-sm:!rounded-none', 'modal-panel-enter flex min-w-0 max-h-[92dvh] w-full flex-col rounded-t-2xl border border-line bg-elevated text-left shadow-float outline-none sm:mt-4 sm:max-h-[calc(100dvh-3rem)] sm:rounded-xl', night && 'ring-1 ring-white/10', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}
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
        <div data-dialog-body="" className={cx('min-h-0 min-w-0 flex-1 overflow-auto p-4', !footer && 'pb-safe')}>{children}</div>
        {footer && <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-paper/50 px-4 py-2.5 pb-safe sm:py-2.5">{footer}</footer>}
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
      {size !== 'sm' && <path d="M6.9 17.5 32 32l25.1-14.5M32 32v29M14.4 50.8V33.4l10.1 5.8v17.5" className="stroke-line" />}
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
