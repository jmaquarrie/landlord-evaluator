import { useEffect, useState } from 'react';
import { Button, Card, Modal, TextArea, TextInput, cx, Heading, Picker, Glyph } from '../../components/ui.jsx';
import {
  findOpening,
  locationName,
  openingKey,
  overlaps,
  removeItem,
  unplacedTasks,
  validOpenings,
  wallKey,
  wallLength,
  withOpeningIds,
} from '../../lib/floorPlan.js';
import { uid } from '../../lib/format.js';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { endpoint, Maintenance, TaskDialog } from './Maintenance.jsx';
import PlanCanvas from './PlanCanvas.jsx';

const tools = {
  select: ['Select', 'M5 3l15 10-7 1-4 7Z', 'Choose a wall, door, window or square for finishes and maintenance. Drag to pan, scroll to zoom, right-click a door to open it the other way.'],
  pan: [
    'Pan',
    'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
    'Drag the grid to move. Fit brings the plan back into view.',
  ],
  wall: [
    'Wall',
    'M3 18V4h18v4H7v10Z',
    'Tap two points or drag to draw. Continue from the last corner or finish the run.',
  ],
  door: ['Door', 'M2 20h4V5a15 15 0 0 1 15 15h-2', 'Tap a wall to add a door. Right-click a door to open it the other way.'],
  window: ['Window', 'M2 12h20M6 8h12v8H6Z', 'Tap a wall to add a window.'],
  room: ['Room', 'M4 6V4h16v2M12 4v16M8 20h8', 'Tap inside a room to name it, or tap its name to edit it.'],
  bulldoze: [
    'Bulldoze',
    'M4 16h11v-5h-3l-2-5H5v10M15 14h3M18 9c0 5 1 8 4 10h-4V9M5 11h5M6 21a2.5 2.5 0 0 1 0-5h7a2.5 2.5 0 0 1 0 5Z',
    'Tap a wall, door, window or room label to remove it. Open maintenance moves to the left edge. Undo brings it back.',
  ],
};
const blank = (name) => ({ id: uid(), name, walls: [], rooms: [], notes: {} });
function restore(key) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(key));
    return saved && withOpeningIds(saved);
  } catch {
    return null;
  }
}
export default function PropertyPlan({ property, canWrite, historyOnly }) {
  const load = useLoad(() => api.get(endpoint(property.id)), property.id);
  if (load.error) return <ErrorNotice error={load.error} />;
  if (!load.data) return <Loading />;
  const props = { property, canWrite, data: load.data, refresh: load.reload };
  if (historyOnly)
    return (
      <Card
        title="Property maintenance"
        actions={
          <a className="text-sm font-semibold text-brand" href={'#/property/' + property.id + '/floor-plan'}>
            Floor plan
          </a>
        }
      >
        <Maintenance {...props} />
      </Card>
    );
  return <Editor {...props} updated={(res) => load.setData((prev) => ({ ...prev, ...res }))} />;
}

function Editor({ property, canWrite: mayWrite, data, refresh, updated }) {
  const { me } = useSession();
  const query = hashQuery();
  const [revision, setRevision] = useState(data.revision);
  const draftKey = ['plan', me?.user?.id, property.id, revision].join('/');
  const [baseline, setBaseline] = useState(() => (data.floors.length ? data.floors : [blank('Ground floor')]));
  const [draft] = useState(() => (mayWrite ? restore(draftKey) : null));
  const [floors, setFloors] = useState(() => draft || baseline);
  // A saved plan opens to look at, with the drawing tools put away until Edit is pressed (F-396).
  // A new plan, or one with changes you haven't saved, opens ready to draw.
  const [editing, setEditing] = useState(mayWrite && (!data.revision || !!draft));
  const canWrite = mayWrite && editing;
  const [floorId, setFloorId] = useState(query.floor);
  const floor = floors.find((f) => f.id === floorId) || floors[0];
  const [tool, setMode] = useState(floor.walls.length || !canWrite || query.spot ? 'select' : 'wall');
  const [selection, select] = useState(() => (query.spot && locationName(floor, query.spot) ? query.spot : null));
  const [start, setStart] = useState(null);
  const [step, setStep] = useState(1);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [dialog, show] = useState(null);
  const [task, setTask] = useState(false);
  const [expanded, expand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dirty = floors !== baseline && JSON.stringify(floors) !== JSON.stringify(baseline);
  const spot = selection && {
    floorId: floor.id,
    key: selection,
    label: floor.name + ' · ' + locationName(floor, selection),
  };
  const found = findOpening(floor, selection);
  const wall = found?.wall || floor.walls.find((w) => wallKey(w.id) === selection);
  const waiting = unplacedTasks(floor, data.tasks);
  const markers = {};
  for (const { location: l } of data.repairs) if (l.floorId === floor.id) markers[l.key] = 0;
  for (const { plan_location: l, done_at } of data.tasks)
    if (!done_at && l?.floorId === floor.id) markers[l.key] = (markers[l.key] || 0) + 1;

  useEffect(() => {
    try {
      if (dirty) window.sessionStorage.setItem(draftKey, JSON.stringify(floors));
      else window.sessionStorage.removeItem(draftKey);
    } catch {
      /* The explicit save works even without browser storage. */
    }
  }, [draftKey, dirty, floors]);
  useEffect(() => {
    function escape(e) {
      if (e.key === 'Escape' && !dialog && !task) {
        if (start || tool !== 'select') choose('select');
        else expand(false);
      }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [dialog, task, start, tool]);
  function choose(next) {
    setMode(next);
    setStart(null);
    setError(null);
    if (next !== 'select') select(null);
  }
  function change(next) {
    if (!canWrite || busy) return;
    setPast([...past.slice(-49), floors]);
    setFuture([]);
    setFloors(next);
    setError(null);
  }
  function edit(values) {
    change(floors.map((f) => (f === floor ? { ...f, ...values } : f)));
  }
  function travel(back) {
    const stack = back ? past : future;
    (back ? setFuture : setPast)([...(back ? future : past), floors]);
    (back ? setPast : setFuture)(stack.slice(0, -1));
    setFloors(stack.at(-1));
    select(null);
    choose('select');
  }
  function switchFloor(id) {
    setFloorId(id);
    select(null);
    choose('select');
  }
  async function done() {
    if (dirty && !(await confirmDialog({
      title: 'Discard changes',
      message: 'Go back to the saved plan? Everything you changed since then is lost.',
      confirmLabel: 'Discard changes',
      danger: true,
    }))) return;
    setFloors(baseline);
    if (!baseline.some((f) => f.id === floor.id)) setFloorId(baseline[0].id);
    setPast([]);
    setFuture([]);
    choose('select');
    select(null);
    setEditing(false);
  }
  // Returns the saved plan, or null when it could not be saved.
  async function save(createTask = false) {
    setBusy(true);
    try {
      const result = await api.put(endpoint(property.id), { revision, floors });
      try {
        window.sessionStorage.removeItem(draftKey);
      } catch {}
      updated(result);
      setRevision(result.revision);
      setBaseline(result.floors);
      setFloors(result.floors);
      setPast([]);
      setFuture([]);
      choose('select');
      if (createTask) setTask(true);
      return result;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(false);
    }
  }
  // Attach a waiting job to a square, wall, door or window. Anything newly drawn has to be saved first.
  async function place(item, key) {
    const stored = baseline.find((f) => f.id === floor.id);
    let current = revision;
    if (!stored || !locationName(stored, key)) {
      const result = await save();
      if (!result) return false;
      current = result.revision;
    }
    setBusy(true);
    try {
      const { plan_location } = await api.patch(endpoint(property.id) + '/tasks/' + item.id, {
        floorId: floor.id,
        key,
        revision: current,
      });
      updated({ tasks: data.tasks.map((t) => (t.id === item.id ? { ...t, plan_location } : t)) });
      choose('select');
      select(key);
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function draw(a, b) {
    const next = { id: uid(), a, b, openings: [] };
    if (floor.walls.some((w) => overlaps(next, w)))
      return setError(new Error('That overlaps another wall. Pick another point or finish the run.'));
    edit({ walls: [...floor.walls, next] });
    setStart(b);
  }
  function openings(w, list) {
    const next = { ...w, openings: list };
    if (!validOpenings(next)) {
      setError(new Error('Leave enough wall space between openings and corners.'));
      return false;
    }
    edit({ walls: floor.walls.map((item) => (item === w ? next : item)) });
    return true;
  }
  function flip({ wall: w, opening }) {
    openings(
      w,
      w.openings.map((o) => (o === opening ? { ...o, flip: !o.flip } : o)),
    );
  }
  function remove(key) {
    change(floors.map((f) => (f === floor ? removeItem(floor, key) : f)));
    if (key === selection || !locationName(removeItem(floor, key), selection || '')) select(null);
  }
  function pick(hit) {
    if (tool === 'bulldoze') {
      if (!hit) return setError(new Error('Tap a wall, door, window or room label to remove it.'));
      if (hit.key) remove(hit.key);
      else edit({ rooms: floor.rooms.filter((_, i) => i !== hit.room) });
      return;
    }
    if (tool === 'room') return show({ title: 'Room name', ...hit, name: floor.rooms[hit.room]?.name || '' });
    if (tool === 'door' || tool === 'window') {
      if (!hit?.wall) return setError(new Error('Choose a wall for this ' + tool + '.'));
      const w = hit.wall;
      const width = tool === 'door' ? 0.9 : 1.2;
      const margin = width / 2 / wallLength(w);
      const t = Math.max(margin, Math.min(hit.t, 1 - margin));
      const id = uid();
      if (!openings(w, [...w.openings, { id, type: tool, t, width }])) return;
      choose('select');
      return select(openingKey(id));
    }
    select(hit?.key || null);
    setError(null);
  }
  function nameItem(remove = false) {
    const { room, point, add } = dialog;
    const name = dialog.name.trim();
    if (point) {
      const rooms = floor.rooms.slice();
      if (remove) rooms.splice(room, 1);
      else if (room < 0) rooms.push({ ...point, name });
      else rooms[room] = { ...rooms[room], name };
      edit({ rooms });
      choose('select');
    } else if (add) {
      const next = blank(name);
      change([...floors, next]);
      switchFloor(next.id);
      choose('wall');
    } else edit({ name });
    show(null);
  }
  function finish(values) {
    const notes = { ...floor.notes };
    const note = { colour: null, description: '', ...notes[selection], ...values };
    if (!note.description && !note.colour) delete notes[selection];
    else notes[selection] = note;
    edit({ notes });
  }

  return (
    <div
      className={cx(
        'panel overflow-hidden',
        expanded && 'fixed inset-0 z-[60] overflow-y-auto overscroll-contain',
      )}
    >
      <fieldset disabled={busy} className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="flex flex-wrap items-center gap-1">
            <Picker
              aria-label="Floor"
              className="max-w-[180px] font-semibold"
              value={floor.id}
              onChange={(e) => switchFloor(e.target.value)}
            >
              {floors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Picker>
            {canWrite && (
              <>
                <Button size="sm" variant="ghost" onClick={() => show({ title: 'Rename floor', name: floor.name })}>
                  Rename
                </Button>
                <Button size="sm" onClick={() => show({ title: 'Add floor', add: true, name: '' })}>
                  Add floor
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(canWrite || dirty) && (
              <span className="text-xs text-muted">
                {busy ? 'Saving…' : dirty ? 'Unsaved changes' : revision ? 'Saved' : 'New plan'}
              </span>
            )}
            <Button size="sm" onClick={() => expand(!expanded)}>
              {expanded ? 'Exit full screen' : 'Full screen'}
            </Button>
            {mayWrite && !editing && <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>}
            {canWrite && !!revision && <Button size="sm" onClick={done}>{dirty ? 'Discard changes' : 'Done'}</Button>}
            {canWrite && (
              <Button size="sm" variant="primary" disabled={!dirty && !!revision} onClick={async () => { if (await save()) setEditing(false); }}>
                Save plan
              </Button>
            )}
          </div>
        </div>
        {canWrite && <div className="flex flex-wrap items-center gap-1 border-y border-line bg-paper px-3 py-2">
          {Object.entries(tools).map(
            ([key, [name, path]]) => (
                <button
                  key={key}
                  aria-pressed={key === tool}
                  onClick={() => choose(key)}
                  className="flex items-center gap-1 rounded-lg px-2 py-2 text-xs font-semibold hover:bg-surface aria-pressed:bg-brand aria-pressed:text-surface"
                >
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                    fill="none"
                  >
                    <path d={path} />
                  </svg>
                  {name}
                </button>
              ),
          )}
          {tool === 'wall' && (
            <Picker size="sm"
              
              aria-label="Snap distance"
              value={step}
              onChange={(e) => setStep(+e.target.value)}
            >
              <option value={1}>Snap 1 m</option>
              <option value={0.25}>Snap 25 cm</option>
            </Picker>
          )}
          {start && (
            <Button size="sm" variant="primary" onClick={() => choose('select')}>
              Finish walls
            </Button>
          )}
          <div className="ml-auto flex gap-1">
            <Button size="sm" disabled={!past.length} onClick={() => travel(true)}>
              Undo
            </Button>
            <Button size="sm" disabled={!future.length} onClick={() => travel(false)}>
              Redo
            </Button>
          </div>
        </div>}
        {(canWrite || error) && <div className="px-3 py-2 text-xs text-muted">
          {canWrite && tools[tool][2]}
          <ErrorNotice error={error} />
        </div>}
        <div
          className="grid border-t border-line lg:grid-cols-[minmax(0,1fr)_280px]"
          style={{ '--plan-height': expanded ? 'max(420px, calc(100dvh - 158px))' : 'max(440px, 62vh)' }}
        >
          <div className={cx('min-w-0 lg:h-[var(--plan-height)]', expanded ? 'h-[64vh]' : 'h-[48vh]')}>
            <PlanCanvas
              below={floors[floors.indexOf(floor) - 1]}
              onMoveRoom={(index, position) => edit({ rooms: floor.rooms.map((r,i) => i === index ? { ...r, ...position } : r) })}
              key={floor.id}
              {...{ floor, tool, selection, start, setStart, step, markers, waiting, busy, canWrite, canPlace: mayWrite }}
              focus={query.floor === floor.id ? selection : null}
              onDraw={draw}
              onPick={pick}
              onFlip={flip}
              onPlace={place}
            />
          </div>
          <aside className="min-w-0 space-y-4 overflow-auto border-line p-4 text-sm lg:max-h-[var(--plan-height)] lg:border-l">
            {spot ? (
              <Inspector
                {...{ wall, finish, canWrite, openings, remove, select }}
                opening={found?.opening}
                linked={markers[selection] > 0}
                label={locationName(floor, selection)}
                note={floor.notes[selection]}
              />
            ) : (
              <div className="space-y-3">
                <Heading>{floor.name}</Heading>
                <p className="text-xs text-muted">
                  {floor.walls.length} walls · {floor.rooms.length} rooms
                </p>
                {floor.rooms.map((room, i) => (
                  <button
                    key={i}
                    disabled={!canWrite}
                    className="block w-full break-words border-b border-line pb-2 text-left"
                    onClick={() => show({ title: 'Room name', room: i, point: room, name: room.name })}
                  >
                    {room.name}
                  </button>
                ))}
                <p className="text-sm text-muted">Select a wall, door, window or square to see paint colours, notes and repairs.</p>
                <p className="text-xs">
                  <span className="mr-3 text-amber-800">● Open work</span><span className="text-emerald-700"><Glyph name="check" className="mr-0.5 inline !h-3 !w-3" />Fixed</span>
                </p>
              </div>
            )}
            {waiting.length > 0 && (
              <section className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs">
                <Heading>Not placed · {waiting.length}</Heading>
                <p className="mb-1">
                  {mayWrite
                    ? 'Drag each ! from the left edge onto a square, wall, door or window.'
                    : 'The wall, door or window was removed.'}
                </p>
                {waiting.map((t) => (
                  <a
                    key={t.id}
                    className="block break-words py-0.5 font-semibold text-brand hover:underline"
                    href={'#/tasks/' + t.project_id + '/' + t.id}
                  >
                    {t.name}
                  </a>
                ))}
              </section>
            )}
            {spot && (
              <>
                {mayWrite && (
                  <Button
                    className="w-full"
                    variant="primary"
                    onClick={() => (dirty || !revision ? save(true) : setTask(true))}
                  >
                    {dirty || !revision ? 'Save & add maintenance task' : 'Maintenance task'}
                  </Button>
                )}
                <Maintenance {...{ data, canWrite: mayWrite, refresh, spot }} />
              </>
            )}
            <a href={'#/property/' + property.id + '/maintenance'} className="block text-sm font-semibold text-brand">
              Property maintenance
            </a>
          </aside>
        </div>
      </fieldset>
      {task && (
        <TaskDialog
          property={property}
          projects={data.projects}
          location={spot}
          revision={revision}
          close={() => setTask(false)}
          refresh={refresh}
        />
      )}
      {dialog && (
        <Modal
          open
          title={dialog.title}
          onClose={() => show(null)}
          footer={
            <>
              {dialog.room >= 0 && (
                <Button variant="danger" onClick={() => nameItem(true)}>
                  Remove label
                </Button>
              )}
              <Button variant="primary" disabled={!dialog.name.trim()} onClick={() => nameItem()}>
                Apply
              </Button>
            </>
          }
        >
          <TextInput
            autoFocus
            label="Name"
            maxLength={100}
            value={dialog.name}
            onChange={(name) => show({ ...dialog, name })}
          />
        </Modal>
      )}
    </div>
  );
}

function Inspector({ label, note, wall, opening, linked, canWrite, finish, openings, remove, select }) {
  return (
    <>
      <Heading>{label}</Heading>
      <fieldset disabled={!canWrite} className="min-w-0 space-y-3">
        <TextArea
          label="Description"
          style={{ minHeight: 76 }}
          value={note?.description || ''}
          maxLength={4000}
          rows={3}
          onChange={(description) => finish({ description })}
          placeholder="Paint brand, shade, finish or materials…"
        />
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs">
            Colour
            <input
              className="h-8 w-9 cursor-pointer bg-surface"
              type="color"
              value={note?.colour || '#ffffff'}
              onChange={(e) => finish({ colour: e.target.value })}
            />
            {note?.colour || 'None'}
          </label>
          {note?.colour && (
            <Button size="sm" variant="ghost" onClick={() => finish({ colour: null })}>
              Clear
            </Button>
          )}
        </div>
        {canWrite && (
          <div className="flex gap-2">
            {['#ffffff', '#efe5ce', '#d6c8be', '#b9c8b1', '#98b4cc', '#575f68', '#bc7d68'].map((colour) => (
              <button
                key={colour}
                aria-label={'Set colour ' + colour}
                className="h-6 w-6 rounded-full border border-black/15"
                style={{ backgroundColor: colour }}
                onClick={() => finish({ colour })}
              />
            ))}
          </div>
        )}
        {(opening ? [opening] : wall?.openings || []).map((o) => {
          const update = (patch) =>
            openings(
              wall,
              wall.openings.map((v) => (v === o ? { ...o, ...patch } : v)),
            );
          return (
            <div key={o.id} className="space-y-2 rounded-lg bg-paper p-2 text-xs">
              <div className="flex items-center justify-between">
                <strong className="first-letter:uppercase">
                  {o.type} · {o.width} m
                </strong>
                {canWrite && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => remove(openingKey(o.id))}
                  >
                    Remove
                  </Button>
                )}
              </div>
              {canWrite && (
                <>
                  <input
                    className="w-full"
                    aria-label={o.type + ' width'}
                    type="range"
                    min=".3"
                    max={Math.min(wallLength(wall), 5)}
                    step=".05"
                    value={o.width}
                    onChange={(e) => update({ width: +e.target.value })}
                  />
                  {o.type === 'door' && (
                    <div className="flex gap-1">
                      <Button size="sm" onClick={() => update({ flip: !o.flip })}>
                        Flip swing
                      </Button>
                      <Button size="sm" onClick={() => update({ reverse: !o.reverse })}>
                        Swap hinge
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
        {opening && (
          <Button size="sm" onClick={() => select(wallKey(wall.id))}>
            Show wall
          </Button>
        )}
        {wall && !opening && canWrite && (
          <Button variant="danger" size="sm" onClick={() => remove(wallKey(wall.id))}>
            Remove wall
          </Button>
        )}
        {wall && canWrite && linked && (
          <p className="text-xs text-muted">If you remove this, its open maintenance moves to the left edge.</p>
        )}
      </fieldset>
    </>
  );
}
