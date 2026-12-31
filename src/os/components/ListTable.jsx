// A list that fills the page: a table with a sum under any column you choose, and simple rows on a phone.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useKept } from '../../lib/remembered.js';
import { CALCULATIONS, calculate, calculationsFor } from '../../lib/columnTotals.js';
import { applyColumnOrder, isTypingTarget, nextGridIndex, reorderColumns } from '../../lib/gridKeys.js';
import { usePhone } from '../../lib/phone.js';
import { Glyph, TextButton, cx } from '../../components/ui.jsx';
import { ActionsMenu, Table } from '../components.jsx';
import { money } from '../fields.js';

const FORMATS = {
  money: (n) => `${n < 0 ? '−' : ''}${money(Math.abs(n))}`,
  percent: (n) => `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`,
  number: (n) => n.toLocaleString('en-GB', { maximumFractionDigits: 1 }),
};

/** What a column holds for a row: its own `value`, or what is saved under its key. */
const valueOf = (column) => column.value || ((row) => row[column.key]);

function Total({ column, rows, kind, onPick }) {
  const values = rows.map(valueOf(column));
  const chosen = CALCULATIONS.find((c) => c.value === kind);
  const answer = chosen ? calculate(kind, values) : null;
  const words = answer == null ? null : (chosen.figures ? FORMATS[column.format || 'number'] : FORMATS.number)(answer);
  return (
    <ActionsMenu label={`Calculation for ${column.label}`} items={[
      ...calculationsFor(values).map((c) => ({ label: c.label, icon: c.figures ? 'number' : 'list', selected: c.value === kind, onClick: () => onPick(c.value) })),
      ...(chosen ? ['divider', { label: 'No calculation', icon: 'close', onClick: () => onPick('none') }] : []),
    ]} trigger={({ open, toggle }) => (
      <button type="button" aria-expanded={open} aria-haspopup="true" aria-label={words ? `${column.label}: ${words} ${chosen.says}. Change calculation` : `Add a calculation for ${column.label}`} onClick={toggle}
        className={cx('inline-flex min-h-[24px] items-center gap-1 whitespace-nowrap text-xs text-muted hover:text-ink', !words && !open && 'opacity-0 focus:opacity-100 group-hover/total:opacity-100 [@media(hover:none)]:opacity-60')}>
        {words ? <><span className="font-medium tabular-nums text-ink">{words}</span> {chosen.says}</> : <><Glyph name="add" className="!h-3 !w-3" />Calculation</>}
      </button>
    )} />
  );
}

/**
 * @param {string} name  keeps the calculations you chose apart from another list's
 * @param {object[]} [allRows]  what the sums are worked out from, when only the first rows are on screen
 * @param {(row) => {lead?, title, sub?, right?, actions?, tick?}} [phone]  one simple row on a phone
 * @param {(row) => void} [onPeek]  opens a quick side drawer when pressing Space on a focused row
 * @param {{ label: string, onClick: () => void }} [quickAdd]  inline add row pinned under the table
 * `onOpen` opens a row there when the table itself has its own links in place of `onRowClick`.
 * The columns are Table's, with `value(row)`, `format` ('money' or 'percent') and `total` (the calculation shown to start with).
 */
export default function ListTable({ name, columns, additional=[], availableFields=[], rows, groups, allRows, phone, onRowClick, onOpen = onRowClick, onPeek, quickAdd, rowKey = (r) => r.id, rowProps, empty, ...props }) {
  const [picked, setPicked] = useKept(`totals:${name}`, {});
  const [wide, setWide] = useKept(`wide:${name}`, false);
  const [widths, setWidths] = useKept(`widths:${name}`, {});
  const [order, setOrder] = useKept(`order:${name}`, []);
  const [focusedIndex, setFocusedIndex] = useState(null);
  const wrapRef = useRef(null);
  const small = usePhone();

  const every = allRows || rows || (groups || []).flatMap((g) => g.rows);
  const parts = groups?.filter((g) => g.rows.length) || (rows?.length ? [{ id: 'all', rows }] : []);
  const flatRows = useMemo(() => parts.flatMap((p) => p.rows), [parts]);
  const [extras,showExtras]=useKept('extra-fields:'+name,[]);
  const orderedColumns = useMemo(() => applyColumnOrder([...columns,...additional.filter(c=>extras.includes(c.key))], order), [columns, order,additional,extras]);

  useEffect(() => {
    if (focusedIndex != null && focusedIndex >= flatRows.length) {
      setFocusedIndex(flatRows.length ? flatRows.length - 1 : null);
    }
  }, [flatRows.length, focusedIndex]);

  useEffect(() => {
    if (!flatRows.length || small) return undefined;
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || document.querySelector('[role="dialog"]')) return; // an open popup has the keys
      if (e.key === 'f') {
        const search = wrapRef.current?.closest('.list-frame')?.querySelector('input[type="search"]');
        if (search) {
          e.preventDefault();
          search.focus();
        }
        return;
      }
      if (e.key === 'c' && quickAdd?.onClick) {
        e.preventDefault();
        quickAdd.onClick();
        return;
      }
      const next = nextGridIndex(focusedIndex, e.key, flatRows.length);
      if (next != null) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
        }
        setFocusedIndex(next);
        return;
      }
      if (focusedIndex != null && flatRows[focusedIndex]) {
        const row = flatRows[focusedIndex];
        if (e.key === 'Enter' && onOpen) {
          if (e.target.closest?.('a, button')) return;
          e.preventDefault();
          onOpen(row);
        } else if (e.key === ' ' && onPeek) {
          if (e.target.closest?.('a, button')) return;
          e.preventDefault();
          onPeek(row);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flatRows, focusedIndex, onOpen, onPeek, quickAdd, small]);

  if (!parts.length) return empty ?? null;

  const handleResize = (key, nextWidth) => {
    setWidths((now) => {
      const next = { ...(now || {}) };
      if (nextWidth == null) delete next[key];
      else next[key] = nextWidth;
      return next;
    });
  };

  const handleReorder = (fromKey, toKey) => {
    const baseKeys = orderedColumns.map((c) => c.key);
    const nextOrder = reorderColumns(baseKeys, fromKey, toKey);
    setOrder(nextOrder);
  };

  const focusedKey = focusedIndex != null && flatRows[focusedIndex] ? rowKey(flatRows[focusedIndex]) : null;
  const mergedRowProps = (r) => {
    const base = rowProps?.(r) || {};
    if (focusedKey != null && rowKey(r) === focusedKey) {
      return { ...base, 'data-focused': 'true' };
    }
    return base;
  };

  const swap = phone && small && (
    <div className="flex items-center justify-between px-3 py-2 text-xs text-muted">
      <span className="tabular-nums">{every.length} in all</span>
      <TextButton onClick={() => setWide(!wide)}>{wide ? 'Show simple rows' : 'Show every column'}</TextButton>
    </div>
  );

  const quickAddRow = quickAdd && (
    <button
      type="button"
      onClick={quickAdd.onClick}
      className="flex min-h-[36px] w-full items-center gap-1.5 border-b border-line px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-paper hover:text-ink"
    >
      <Glyph name="add" className="!h-3.5 !w-3.5" />
      <span>{quickAdd.label}</span>
    </button>
  );

  if (phone && small && !wide) {
    return (
      <div ref={wrapRef}>
        {parts.map((part) => (
          <section key={part.id}>
            {part.head && <div className="flex min-h-[36px] items-center gap-2 border-b border-line bg-paper/70 px-3 py-1.5">{part.head}</div>}
            <ul>
              {part.rows.map((r) => {
                const { lead, title, sub, right, actions, tick } = phone(r);
                const { className, ...rest } = mergedRowProps(r);
                return (
                  <li key={rowKey(r)} {...rest} className={cx('flex min-h-[52px] items-center gap-2.5 border-b border-line px-3 py-2.5', className)}>
                    {tick}
                    <button type="button" onClick={() => onOpen?.(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      {lead}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{title}</span>
                        {sub && <span className="block truncate text-xs text-muted">{sub}</span>}
                      </span>
                      {right && <span className="shrink-0 text-right text-sm tabular-nums text-ink">{right}</span>}
                    </button>
                    {actions}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {quickAddRow}
        {swap}
      </div>
    );
  }
  const first = orderedColumns.find((c) => c.label)?.key;
  const kindFor = (c) => picked[c.key] || c.total || (c.key === first ? 'count' : 'none');
  return (
    <div ref={wrapRef}>
      <Table
        grid
        availableFields={[...availableFields,...additional.filter(c=>!extras.includes(c.key)).map(c=>({...c,show:()=>showExtras([...extras,c.key])}))]}
        columns={orderedColumns}
        rows={rows}
        groups={groups}
        onRowClick={onRowClick}
        rowKey={rowKey}
        rowProps={mergedRowProps}
        widths={widths}
        onResize={handleResize}
        onReorder={handleReorder}
        {...props}
        foot={
          <tfoot>
            <tr>
              {orderedColumns.map((c) => (
                <td key={c.key} className={cx('group/total', c.align === 'right' && 'text-right', c.className)}>
                  {c.label && c.total !== false && <Total column={c} rows={every} kind={kindFor(c)} onPick={(kind) => setPicked((now) => ({ ...now, [c.key]: kind }))} />}
                </td>
              ))}
            </tr>
          </tfoot>
        }
      />
      {quickAddRow}
      {swap}
    </div>
  );
}
