// Task rows of one project that can be dragged up or down, the same way as rows on the Gantt chart:
// a task moves among those under the same parent, takes its subtasks with it, and an orange slot marks
// where it will land. The order is shared with the Gantt chart (task.data.ganttOrder).
import { useRef, useState } from 'react';
import { cx, Glyph } from '../../components/ui.jsx';
import { rankOf, reorderRanks } from '../../lib/reorder.js';
import { measure, useDragSort } from '../useDragSort.js';

/**
 * @param {object} props
 * @param {Array<{task: object, depth: number, count: number}>} props.rows  from outline(), in rank order
 * @param {boolean} props.canMove
 * @param {(task: object, patch: object) => Promise<void>} props.onUpdateTask
 * @param {(error: Error|null) => void} props.onError
 * @param {(task: object) => string} props.rowClass  the row's look, such as red when it is overdue
 * @param {(row: object, handle: JSX.Element|null) => JSX.Element} props.renderRow
 */
export default function SortableTaskRows({ rows, canMove, onUpdateTask, onError, rowClass, renderRow }) {
  const box = useRef(null);
  const [saving, setSaving] = useState(false);
  const visible = new Set(rows.map((r) => r.task.id));
  const parentOf = (task) => (visible.has(task.parent_id) ? task.parent_id : '');
  const peersOf = (task) => rows.map((r) => r.task).filter((t) => parentOf(t) === parentOf(task));
  // A task and the subtasks shown under it.
  const blockOf = (id) => {
    const at = rows.findIndex((r) => r.task.id === id);
    if (at < 0) return [];
    let end = at + 1;
    while (end < rows.length && rows[end].depth > rows[at].depth) end += 1;
    return rows.slice(at, end).map((r) => r.task.id);
  };

  const reorder = async (peers, from, to) => {
    const changes = reorderRanks(peers.map(rankOf), from, to);
    if (!changes.size) return;
    setSaving(true);
    onError(null);
    try {
      for (const [i, ganttOrder] of changes) await onUpdateTask(peers[i], { data: { ...peers[i].data, ganttOrder } });
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };
  const sort = useDragSort({
    onDrop: (from, to, ids) => reorder(ids.map((id) => rows.find((r) => r.task.id === id)?.task).filter(Boolean), from, to),
  });

  const start = (event, task) => {
    const peers = peersOf(task);
    const top = box.current.getBoundingClientRect().top;
    const byId = new Map([...box.current.querySelectorAll('[data-task-row]')].map((el) => [el.dataset.taskRow, el]));
    const blocks = peers.map((p) => {
      const els = measure(blockOf(p.id).map((id) => byId.get(id)));
      const last = els[els.length - 1];
      return { start: els[0].start - top, size: last.start + last.size - els[0].start };
    });
    sort.start(event, { ids: peers.map((p) => p.id), id: task.id, blocks });
  };
  const nudge = (event, task) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const peers = peersOf(task);
    const from = peers.indexOf(task);
    if (!saving && peers[from + step]) reorder(peers, from, from + step);
  };

  const { drag } = sort;
  const moved = new Map(); // row id -> pixels, subtasks move with their parent
  if (drag) for (const id of drag.ids) for (const child of blockOf(id)) moved.set(child, sort.shift(id));
  const held = new Set(drag ? blockOf(drag.id) : []);
  let slot = null;
  if (drag) {
    const { blocks, from, to } = drag;
    const { size } = blocks[from];
    slot = { height: size, top: to > from ? blocks[to].start + blocks[to].size - size : blocks[to].start };
  }

  return (
    <div ref={box} className={cx('relative', drag && 'select-none')}>
      {slot && <div aria-hidden="true" data-drop-slot className="pointer-events-none absolute inset-x-0 border-y-2 border-brand bg-brand-soft" style={slot} />}
      {rows.map((row) => {
        const { task } = row;
        const mine = held.has(task.id);
        return (
          <div
            key={task.id}
            data-task-row={task.id}
            style={drag ? { transform: `translateY(${moved.get(task.id) || 0}px)` } : undefined}
            className={cx(rowClass(task), drag
              ? mine ? 'relative z-10 bg-surface/95 shadow-float ring-1 ring-brand' : 'relative bg-surface transition-transform duration-150'
              : '')}
          >
            {renderRow(row, canMove ? (
              <button
                type="button"
                aria-label={`Move ${task.name}`}
                title="Drag to move this task (or use the up and down keys)"
                disabled={saving}
                className={cx('-ml-1.5 shrink-0 touch-none rounded-md px-1 text-muted hover:text-ink', mine ? 'cursor-grabbing text-brand' : 'cursor-grab')}
                onKeyDown={(e) => nudge(e, task)}
                onPointerDown={(e) => start(e, task)}
              ><Glyph name="grip" /></button>
            ) : null)}
          </div>
        );
      })}
    </div>
  );
}
