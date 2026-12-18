import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Notice, TextInput } from '../components/ui.jsx';
import { useSession } from './session.jsx';
import { api } from './api.js';
import { ErrorNotice } from './components.jsx';

export function PasswordButton({ className }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ current: '', next: '' });
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  if (!session.me?.user) return null;
  const save = async () => {
    try {
      await api.post('/api/auth/password', form);
      setDone(true);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <Button
        className={className}
        onClick={() => {
          setForm({ current: '', next: '' });
          setOpen(true);
          setDone(false);
          setError(null);
        }}
      >
        Change password
      </Button>
      {open && (
        <Modal
          open
          title="Change password"
          onClose={() => setOpen(false)}
          footer={
            done ? (
              <Button onClick={() => setOpen(false)}>Close</Button>
            ) : (
              <>
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" onClick={save}>
                  Save
                </Button>
              </>
            )
          }
        >
          {done ? (
            <Notice tone="success">Password changed.</Notice>
          ) : (
            <div className="space-y-3">
              <ErrorNotice error={error} />
              <TextInput
                label="Current password"
                type="password"
                value={form.current}
                onChange={(v) => setForm({ ...form, current: v })}
                autoComplete="current-password"
              />
              <TextInput
                label="New password"
                type="password"
                hint="At least 10 characters"
                value={form.next}
                onChange={(v) => setForm({ ...form, next: v })}
                autoComplete="new-password"
              />
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

export function AccountMenu() {
  const { me, signOut, status, entities } = useSession();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const panel = useRef(null);
  const button = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e) => {
      if (!panel.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e) => {
      if (e.key === 'Escape' && !panel.current?.querySelector('[role="dialog"]')) {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const user = me?.user;
  if (!user || status !== 'ready') return null;
  const initials = user.name
    .split(/\s+/)
    .map((s) => s[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <div
      ref={panel}
      className="relative text-sm text-ink"
      onMouseEnter={(e) => {
        if (window.matchMedia('(hover: hover)').matches) setOpen(true);
      }}
      onMouseLeave={() => {
        if (!panel.current?.querySelector('[role="dialog"]') && !panel.current?.contains(document.activeElement))
          setOpen(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !panel.current?.querySelector('[role="dialog"]'))
          setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-soft text-xs font-bold text-teal"
        aria-label="Account menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {initials}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 w-60 pt-1">
          <div className="space-y-1 rounded-lg border border-line bg-white p-2 text-left shadow-lg">
            <div className="break-words px-2 py-1 font-semibold">{user.name}</div>
            <button
              type="button"
              className="w-full rounded px-2 py-2 text-left hover:bg-paper"
              onClick={() => {
                setDetails(true);
                setOpen(false);
              }}
            >
              Account details
            </button>
            <PasswordButton className="w-full justify-start !border-0 !px-2 !font-normal" />
            <button
              type="button"
              className="w-full rounded px-2 py-2 text-left hover:bg-paper"
              onClick={() => {
                setOpen(false);
                signOut();
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      )}
      {details && (
        <Modal open title="Account details" onClose={() => setDetails(false)}>
          <div className="space-y-3 break-words text-sm">
            <div>
              <strong>{user.name}</strong>
              <br />
              {user.email}
            </div>
            <p>
              {me.isOwner ? 'Owner' : 'Member'} · {entities.length} visible{' '}
              {entities.length === 1 ? 'entity' : 'entities'}
            </p>
            <ul>
              {entities.map((e) => (
                <li key={e.id}>
                  {e.name} · {me.isOwner || me.write.includes(e.id) ? 'Can edit' : 'Read only'}
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function WorkspaceSwitcher({ mobile = false }) {
  const s = useSession();
  if (s.status !== 'ready' || !s.entities.length) return null;
  const value = s.property ? 'p:' + s.property.id : s.entity ? 'e:' + s.entity.id : 'household';
  const change = (key) => {
    if (key.startsWith('p:')) s.setPropertyId(key.slice(2));
    else s.setEntityId(key === 'household' ? key : key.slice(2));
  };
  return (
    <select
      aria-label="Household, entity or property"
      value={value}
      onChange={(e) => change(e.target.value)}
      className={
        'h-8 min-w-0 rounded-md border border-line bg-white px-2 text-sm font-medium text-ink ' +
        (mobile ? 'w-full' : 'max-w-[min(24vw,18rem)]')
      }
    >
      <option value="household">Household</option>
      <optgroup label="Owning entities">
        {s.entities.map((e) => (
          <option key={e.id} value={'e:' + e.id}>
            {e.name}
          </option>
        ))}
      </optgroup>
      {!!s.properties.length && (
        <optgroup label="Properties">
          {s.properties.map((p) => (
            <option key={p.id} value={'p:' + p.id}>
              {p.name} · {s.entityById[p.entity_id]?.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
