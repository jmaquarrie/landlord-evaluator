// Project stage box: lists the project's stages while you type, and offers to create the name
// when no stage has it. A stage exists once a task uses it, so "create" only fills the box.
import { useState } from 'react';
import { Field, cx } from '../../components/ui.jsx';
import { stageMatches } from '../../lib/projectStages.js';

export default function StageInput({ label = 'Project stage', stages = [], value, onChange }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false); // before typing, show every stage, not just the current one
  const [active, setActive] = useState(-1);
  const { matches, create } = stageMatches(stages, typed ? value : '');
  const options = [...matches.map((name) => ({ name })), ...(create ? [{ name: create, isNew: true }] : [])];
  const show = open && options.length > 0;

  const pick = (name) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };
  const close = () => {
    setOpen(false);
    setActive(-1);
    // "damp works" means the existing "Damp works".
    const { exact } = stageMatches(stages, value);
    if (exact && exact !== value) onChange(exact);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!show) { setOpen(true); return; }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === 'Enter' && show) {
      e.preventDefault();
      if (options[active]) pick(options[active].name); else close();
    } else if (e.key === 'Escape' && show) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setOpen(false);
    }
  };

  return (
    <Field label={label} className="min-w-0">
      {(id) => <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={show}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `${id}-${active}` : undefined}
        autoComplete="off"
        placeholder="Pick a stage or type a new one"
        className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-[13px] text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft sm:h-8"
        value={value}
        onFocus={() => { setTyped(false); setOpen(true); }}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); setActive(-1); }}
      />
      {show && (
        <ul id={`${id}-list`} role="listbox" aria-label={label}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-float">
          {options.map((o, i) => (
            <li key={(o.isNew ? 'new:' : '') + o.name} id={`${id}-${i}`} role="option" aria-selected={o.name === value}
              // Keep focus in the box, so the pick lands before the list closes.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o.name)}
              onMouseEnter={() => setActive(i)}
              className={cx('cursor-pointer truncate rounded-md px-2 py-1.5 text-sm', i === active ? 'bg-paper' : '', o.isNew ? 'font-medium text-brand' : o.name === value ? 'font-semibold text-ink' : 'text-ink')}>
              {o.isNew ? `+ Create “${o.name}”` : o.name}
            </li>
          ))}
        </ul>
      )}
      </div>}
    </Field>
  );
}
