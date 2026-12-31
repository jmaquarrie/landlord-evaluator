import { Fragment, useId, useState } from 'react';
import { Card, Tag, cx, Caret } from '../../components/ui.jsx';
import { InlineNote } from './Activity.jsx';
import { Step, useSteps } from './StepsTaken.jsx';
import { emailText } from '../../lib/emailView.js';

const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
});

function Message({ message, selected, newest, renderMessage }) {
  const [expanded, setExpanded] = useState(selected || newest || message.status === 'new'); // what you haven't read is open too
  const [opened, setOpened] = useState(expanded); // stays loaded once it has been open

  const panelId = useId();
  const outgoing = message.direction === 'out';
  const queued = message.draft_status === 'queued';
  const recipients = (message.to_addresses || []).join(', ');
  const sender = message.from_name || message.from_address;
  const body = <div className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-paper p-3 text-sm leading-relaxed">{emailText(message.body_text) || '(no text)'}</div>;
  return (
    <li className="relative min-w-0">
      <span aria-hidden="true" className={cx('absolute -left-[22px] top-5 h-3 w-3 rounded-full border-2 border-surface ring-1',
        outgoing ? 'bg-brand ring-brand' : 'bg-slate-400 ring-slate-400')} />
      <Card>
        <button type="button" aria-expanded={expanded} aria-controls={panelId}
          onClick={() => { setExpanded(value => !value); setOpened(true); }}
          className="block w-full rounded-md text-left hover:text-brand focus-visible:outline-brand">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <Caret open={expanded} />
            <span className="min-w-0 break-words font-semibold">{outgoing ? 'You' : sender}</span>
            {outgoing && <Tag tone={queued ? 'warning' : 'success'}>{queued ? 'Queued' : 'Sent'}</Tag>}
            <time dateTime={message.received_at} className="ml-auto text-muted">{stamp.format(new Date(message.received_at))}</time>
          </span>
          <span className={cx('mt-1 block break-words font-display font-semibold leading-snug tracking-tight',
            selected ? 'text-base' : 'text-sm')}>{message.subject || '(no subject)'}</span>
          {!expanded && <span className="mt-1 block truncate text-xs text-muted">{message.body_text || '(no text)'}</span>}
        </button>
        <div id={panelId} hidden={!expanded} className="mt-2">
          {/* A reply still on its way out is not an email yet, so there is nothing to do with it. */}
          {!message.id ? <>
            <p className="break-words text-xs text-muted">{message.from_address || 'You'}{recipients && ' to ' + recipients}</p>
            {body}
          </> : opened && renderMessage(message, body)}
        </div>
      </Card>
    </li>
  );
}

/** The messages with what you did about them in between, newest first (F-563). renderMessage(message, body) draws an expanded email: its actions and details around the text. */
export default function EmailTimeline({ email, timeline, renderMessage, afterFirst = null }) {
  const steps = useSteps('email', email.id);
  const messages = timeline || [email];
  const rows = [...messages.map((message, index) => ({ message, index, at: message.received_at })), ...(steps.data || []).map((step) => ({ step, at: step.at }))]
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  const firstMsgIdx = rows.findIndex((r) => !r.step);
  return (
    <ol aria-label="Email conversation, newest first" className="relative ml-1 space-y-3 pl-4 before:absolute before:bottom-0 before:left-0 before:top-5 before:border-l-2 before:border-dotted before:border-slate-300">
      <li><InlineNote type="email" id={messages.filter(m => m.id && !m.draft_id).at(-1)?.id || email.id} /></li>
      {rows.map(({ message, index, step }, rowIdx) => (step ? <Step key={step.key} step={step} mark="-left-7" /> : (
        <Fragment key={message.draft_id ? 'draft-' + message.draft_id : message.id}>
          <Message message={message} selected={message.id === email.id} newest={index === 0} renderMessage={renderMessage} />
          {afterFirst && rowIdx === firstMsgIdx && <li className="min-w-0 list-none">{afterFirst}</li>}
        </Fragment>
      )))}
      {afterFirst && firstMsgIdx < 0 && <li className="min-w-0 list-none">{afterFirst}</li>}
    </ol>
  );
}
