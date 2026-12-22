import { emailText } from '../../lib/emailView.js';
import { useEffect, useState } from 'react';
import { Button, Modal, TextInput } from '../../components/ui.jsx';
import { decisionPresets, decisionReason, decisionTime } from '../../lib/decisions.js';
import { ErrorNotice } from '../components.jsx';

export const decisionDate = (time) =>
  new Date(time).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function DecisionDetails({ item }) {
  const p = item.payload || {};
  const reason = decisionReason(item);
  const details = [
    ['Requested by', item.requested_by],
    ['Requested', item.created_at && decisionDate(item.created_at)],
    ['Executor', item.executor],
    ['Step', p.stepId],
    ['From', p.mailbox || p.account],
    ['To', Array.isArray(p.to) ? p.to.join(', ') : p.to],
    ['Subject', p.subject],
    ['File', p.filename],
    ['Due', p.due_on],
    ['Destination', p.target],
    ['Suggested next step', p.review?.recommendation],
  ].filter(([, v]) => typeof v === 'string' && v);
  const paragraphs = [...new Set([item.summary, p.body, p.callOutput?.summary, p.review?.summary, p.source])].filter(
    (v) => typeof v === 'string' && v && v !== reason && v !== item.title && v !== p.question,
  );
  return (
    <div className="mt-1 min-w-0 break-words text-xs leading-relaxed">
      <p>
        <strong>Why this needs you</strong> · {reason}
      </p>
      {item.expires_at && <p className="font-medium text-amber-900">Expires {decisionDate(item.expires_at)} UK time</p>}
      <details className="mt-1">
        <summary className="w-fit cursor-pointer font-semibold text-brand">Details</summary>
        <div className="mt-2 space-y-2 rounded-lg bg-paper p-3">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            {details.map(([k, v]) => (
              <div className="contents" key={k}>
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {paragraphs.map((text, i) => (
            <p key={i} className="whitespace-pre-wrap border-t border-line pt-2">
              {item.kind === 'email' ? emailText(text) : text}
            </p>
          ))}
        </div>
      </details>
    </div>
  );
}

export function DecisionClock({ item, disabled, onClick }) {
  return (
    <button
      type="button"
      className="grid h-9 w-9 place-items-center rounded-full border border-line bg-white text-ink hover:bg-paper disabled:opacity-50"
      aria-label={'Snooze ' + item.title}
      title="Snooze until…"
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3.5 2" />
      </svg>
    </button>
  );
}

export function DecisionSnooze({ item, close, save, busy, error }) {
  const [now, setNow] = useState(Date.now);
  const [custom, setCustom] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);
  const expiry = item.expires_at ? Date.parse(item.expires_at) : Infinity;
  const allowed = (time) => time && time < expiry;
  const chosen = decisionTime(custom, now);
  return (
    <Modal
      open
      title="Snooze until"
      onClose={() => !busy && close()}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !allowed(chosen)} onClick={() => save(item, chosen)}>
            Use custom time
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="break-words font-medium">{item.title}</p>
        <p className="text-xs text-muted">Hidden only on your Today screen. Times are UK local time.</p>
        {item.expires_at && (
          <p className="text-xs text-amber-900">
            Choose a time before this decision expires on {decisionDate(expiry)}.
          </p>
        )}
        <div className="divide-y divide-line rounded-xl border border-line">
          {decisionPresets(now).map(({ label, time }) => (
            <button
              key={label}
              disabled={busy || !allowed(time)}
              onClick={() => save(item, time)}
              className="flex w-full flex-wrap items-center justify-between gap-1 px-3 py-3 text-left enabled:hover:bg-paper disabled:opacity-50"
            >
              <span className="font-semibold">{label}</span>
              <span className="text-xs">
                {!time ? 'Already passed' : time >= expiry ? 'After expiry' : decisionDate(time)}
              </span>
            </button>
          ))}
        </div>
        <TextInput type="datetime-local" label="Custom date and time" value={custom} onChange={setCustom} />
        {custom && !allowed(chosen) && (
          <p role="alert" className="text-xs text-rose-700">
            Choose a valid future UK time{item.expires_at ? ' before expiry' : ''}.
          </p>
        )}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}
