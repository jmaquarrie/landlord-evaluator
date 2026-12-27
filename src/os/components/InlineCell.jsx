// Click-to-edit cell for tables. Stops row-click propagation while editing so parent navigation doesn't trigger.
import { useEffect, useState } from 'react';
import { Glyph, Input, Picker, cx } from '../../components/ui.jsx';
import { buildInlinePatch } from '../../lib/inlineEdit.js';
import { showToast } from '../toast.js';

export default function InlineCell({
  value,
  display,
  field,
  type = 'text',
  options = [],
  placeholder = '—',
  canEdit = true,
  label,
  onSave,
  emptyAsString = false,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value ?? '');
  }, [value, editing]);

  const shown = display ?? (value === null || value === undefined || value === '' ? placeholder : value);
  const isEmpty = value === null || value === undefined || value === '';

  if (!canEdit || !onSave) {
    return <span className={cx(isEmpty && 'text-muted')}>{shown}</span>;
  }

  const cancel = () => {
    setDraft(value ?? '');
    setEditing(false);
  };

  const commitValue = async (nextVal) => {
    if (saving) return;
    let patch;
    try {
      patch = buildInlinePatch(field, value, nextVal, type, { emptyAsString });
    } catch (err) {
      showToast(err?.message || 'Invalid value.', { tone: 'danger' });
      cancel();
      return;
    }
    if (!patch) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(patch);
      setEditing(false);
    } catch (err) {
      showToast(err?.message || 'Could not save change.', { tone: 'danger' });
      setDraft(value ?? '');
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Enter' && type !== 'select') {
      e.preventDefault();
      commitValue(draft);
    }
  };

  if (editing) {
    return (
      <span
        className="inline-flex min-w-[7rem] max-w-[16rem] items-center"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {type === 'select' ? (
          <Picker
            size="sm"
            aria-label={label || field}
            value={draft}
            autoFocus
            disabled={saving}
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              commitValue(next);
            }}
            onBlur={cancel}
            onKeyDown={onKeyDown}
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </Picker>
        ) : (
          <Input
            size="sm"
            type={type}
            aria-label={label || field}
            value={draft}
            autoFocus
            disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => commitValue(draft)}
            onKeyDown={onKeyDown}
          />
        )}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setDraft(value ?? '');
        setEditing(true);
      }}
      aria-label={`Edit ${label || field}`}
      className="group/cell -mx-1 inline-flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-left transition hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
    >
      <span className={cx('min-w-0 truncate', isEmpty && 'text-muted')}>{shown}</span>
      <Glyph
        name="edit"
        className="!h-3 !w-3 shrink-0 text-muted opacity-0 transition group-hover/cell:opacity-80 group-focus-visible/cell:opacity-80"
      />
    </button>
  );
}
