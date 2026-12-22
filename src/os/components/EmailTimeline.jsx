import { useId, useState } from 'react';
import { Card, Tag, cx } from '../../components/ui.jsx';
import { emailText } from '../../lib/emailView.js';

const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

function Message({ message, selected, newest, children, attachments }) {
  const [expanded, setExpanded] = useState(selected || newest);
  const panelId = useId();
  const outgoing = message.direction === 'out';
  const queued = message.draft_status === 'queued';
  const recipients = (message.to_addresses || []).join(', ');
  const sender = message.from_name || message.from_address;
  return (
    <li className="relative min-w-0">
      <span aria-hidden="true" className={cx('absolute -left-[22px] top-5 h-3 w-3 rounded-full border-2 border-white ring-1',
        outgoing ? 'bg-brand ring-brand' : 'bg-slate-400 ring-slate-400')} />
      <Card>
        <button type="button" aria-expanded={expanded} aria-controls={panelId}
          onClick={() => setExpanded(value => !value)}
          className="block w-full rounded-md text-left hover:text-brand focus-visible:outline-brand">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span aria-hidden="true" className="text-brand">{expanded ? '▾' : '▸'}</span>
            <span className="min-w-0 break-words font-semibold">{outgoing ? 'You' : sender}</span>
            {outgoing && <Tag tone={queued ? 'warning' : 'success'}>{queued ? 'Queued' : 'Sent'}</Tag>}
            <time dateTime={message.received_at} className="ml-auto text-muted">{stamp.format(new Date(message.received_at))}</time>
          </span>
          <span className={cx('mt-1 block break-words font-display font-bold leading-snug tracking-tight',
            selected ? 'text-lg' : 'text-sm')}>{message.subject || '(no subject)'}</span>
          {!expanded && <span className="mt-1 block truncate text-xs text-muted">{message.body_text || '(no text)'}</span>}
        </button>
        <div id={panelId} hidden={!expanded} className="mt-2">
          {selected ? children : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="min-w-0 flex-1 break-words">
                {message.from_address || 'You'}{recipients && ' → ' + recipients}
              </span>
              {message.id && <a className="font-semibold text-brand hover:underline" href={'#/email/' + encodeURIComponent(message.id)}>Open email →</a>}
            </div>
          )}
          <div className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-paper p-3 text-sm leading-relaxed">{emailText(message.body_text) || '(no text)'}</div>
          {selected && attachments}
        </div>
      </Card>
    </li>
  );
}

export default function EmailTimeline({ email, timeline, children, attachments }) {
  return (
    <ol aria-label="Email conversation, newest first" className="relative ml-1 space-y-3 pl-4 before:absolute before:bottom-0 before:left-0 before:top-5 before:border-l-2 before:border-dotted before:border-slate-300">
      {(timeline || [email]).map((message, index) => (
        <Message key={message.draft_id ? 'draft-' + message.draft_id : message.id}
          message={message} selected={message.id === email.id} newest={index === 0} attachments={attachments}>
          {children}
        </Message>
      ))}
    </ol>
  );
}
