import { useEffect, useRef, useState } from 'react';
import { Button, Modal, TextInput, IconButton, Picker, Glyph } from '../components/ui.jsx';
import { useSession } from './session.jsx';
import { api } from './api.js';
import { ErrorNotice } from './components.jsx';
import { toastSaved } from './toast.js';
import FormModal from './components/FormModal.jsx';

export function PasswordButton({ className, menuItem = false }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ current: '', next: '' });
  const [error, setError] = useState(null);
  if (!session.me?.user) return null;
  const start = () => {
    setForm({ current: '', next: '' });
    setOpen(true);
    setError(null);
  };
  const save = async () => {
    try {
      await api.post('/api/auth/password', form);
      setOpen(false);
      toastSaved('Password changed');
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      {menuItem ? (
        <button
          type="button"
          className={className}
          onClick={start}
        >
          <Glyph name="shield" className="text-muted" />
          Change password
        </button>
      ) : (
        <Button className={className} onClick={start}>
          Change password
        </Button>
      )}
      {open && (
        <FormModal title="Change password" onClose={() => setOpen(false)} save={save} error={error}
          needs={[!form.current && 'your current password', form.next.length < 10 && 'a new one of 10 characters or more']}>
          <TextInput label="Current password" type="password" value={form.current} onChange={(v) => setForm({ ...form, current: v })} autoComplete="current-password" />
          <TextInput label="New password" type="password" value={form.next} onChange={(v) => setForm({ ...form, next: v })} autoComplete="new-password" />
        </FormModal>
      )}
    </>
  );
}

function SwitchAccountModal({ onClose }) {
  const { me, savedAccounts, removeSavedAccount, switchAccount } = useSession();
  const currentEmail = me?.user?.email?.toLowerCase() || '';
  const otherAccounts = (savedAccounts || []).filter((a) => a.email !== currentEmail);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(null); // asked for only when the account has two-step on
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef(null);

  const pickAccount = (accountEmail) => {
    setEmail(accountEmail);
    setPassword('');
    setCode(null);
    setError(null);
    setTimeout(() => formRef.current?.querySelector('input[type="password"]')?.focus(), 0);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await switchAccount(email.trim(), password, code || undefined);
      onClose();
    } catch (err) {
      if (err.details?.twoStep && code === null) setCode('');
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Switch account"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="switch-account-form"
            variant="primary"
            disabled={busy || !email.trim() || !password}
          >
            {busy ? 'Switching…' : 'Switch account'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-muted">
          You are {me?.user?.name}, and stay signed in unless the new sign-in works.
        </p>
        {otherAccounts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted">Saved accounts</div>
            <div className="divide-y divide-line">
              {otherAccounts.map((a) => {
                const selected = email.trim().toLowerCase() === a.email;
                return (
                  <div
                    key={a.email}
                    className={
                      'flex items-center justify-between gap-2 px-3 py-2 text-sm ' +
                      (selected ? 'bg-brand-soft/50' : 'hover:bg-paper')
                    }
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => pickAccount(a.email)}
                    >
                      <div className="truncate font-medium text-ink">{a.name}</div>
                      <div className="truncate text-xs text-muted">
                        {a.email} · {a.role === 'owner' ? 'Owner' : 'Member'}
                      </div>
                    </button>
                    <IconButton icon="close" label={`Remove ${a.email} from saved accounts`} onClick={() => removeSavedAccount(a.email)} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <form id="switch-account-form" ref={formRef} className="space-y-3" onSubmit={submit}>
          <ErrorNotice error={error} />
          <TextInput
            label="Email"
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="email"
            autoFocus={!otherAccounts.length}
          />
          <TextInput
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
          />
          {code !== null && <TextInput label="Code from your authenticator app" autoComplete="one-time-code" autoFocus value={code} onChange={setCode} />}
        </form>
      </div>
    </Modal>
  );
}

/** `up`: from the foot of the side menu, so it opens above and to the right. */
export function AccountMenu({ up }) {
  const { me, role, canWrite, signOut, status, entities } = useSession();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [switching, setSwitching] = useState(false);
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
        className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 text-2xs font-semibold text-indigo-800 lg:h-7 lg:w-7"
        aria-label="Account menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {initials}
      </button>
      {open && (
        <div className={`absolute z-50 w-60 max-w-[calc(100vw-1.5rem)] ${up ? 'bottom-full left-0 pb-1' : 'right-0 top-full pt-1'}`}>
          <div className="panel-pop action-menu p-1.5 text-left">
            <div className="mb-1 break-words border-b border-line px-2.5 py-2 text-sm font-semibold leading-snug text-ink">{user.name}</div>
            <a
              href="#/settings/account"
              onClick={() => setOpen(false)}
            >
              <Glyph name="settings" className="text-muted" />
              Account settings
            </a>
            <a
              href="#/settings/appearance"
              onClick={() => setOpen(false)}
            >
              <Glyph name="home" className="text-muted" />
              Appearance and mobile menu
            </a>
            <button
              type="button"
              onClick={() => {
                setDetails(true);
                setOpen(false);
              }}
            >
              <Glyph name="people" className="text-muted" />
              Account details
            </button>
            <PasswordButton menuItem />
            <button
              type="button"
              onClick={() => {
                setSwitching(true);
                setOpen(false);
              }}
            >
              <Glyph name="refresh" className="text-muted" />
              Switch account
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                signOut();
              }}
            >
              <Glyph name="external" className="text-muted" />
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
              {{ owner: 'Owner', manager: 'Manager', member: 'Member' }[role]} · {entities.length} visible{' '}
              {entities.length === 1 ? 'entity' : 'entities'}
            </p>
            <ul>
              {entities.map((e) => (
                <li key={e.id}>
                  {e.name} · {canWrite(e.id) ? 'Can edit' : 'Read only'}
                </li>
              ))}
            </ul>
            <div className="border-t border-line pt-2.5">
              <a
                href="#/settings/appearance"
                onClick={() => setDetails(false)}
                className="text-xs font-medium text-ink hover:underline"
              >
                Edit mobile menu
              </a>
            </div>
          </div>
        </Modal>
      )}
      {switching && <SwitchAccountModal onClose={() => setSwitching(false)} />}
    </div>
  );
}

export function WorkspaceSwitcher({ mobile = false, onSelect }) {
  const s = useSession();
  if (s.status !== 'ready' || !s.entities.length) return null;
  const value = s.property ? 'p:' + s.property.id : s.entity ? 'e:' + s.entity.id : 'household';
  const change = (key) => {
    if (key.startsWith('p:')) s.setPropertyId(key.slice(2));
    else s.setEntityId(key === 'household' ? key : key.slice(2));
    onSelect?.();
  };
  return (
    <Picker
      aria-label="Household, entity or property"
      value={value}
      onChange={(e) => change(e.target.value)}
      className={
        'min-w-0 ' +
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
    </Picker>
  );
}
