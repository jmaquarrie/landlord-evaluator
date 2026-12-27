// Files on an email: open one, view its text, or have AI pull out what matters. Details are kept
// with the file, so opening them again costs nothing.
import { useState } from 'react';
import LinkedText from './LinkedText.jsx';
import { Button, Notice, Tag, cx, Heading } from '../../components/ui.jsx';
import { api, openAttachment } from '../api.js';
import { ErrorNotice, Insights } from '../components.jsx';
import { navigate } from '../../router.js';

export default function EmailFiles({ emailId, files, onInvoice, invoiceBusy, onStatement, statementBusy, onRead }) {
  if (!files.length) return null;
  return (
    <section className="mt-3" aria-label="Attachments">
      <Heading size="label" className="mb-1.5">{files.length} attachment{files.length === 1 ? '' : 's'}</Heading>
      <ul className="space-y-1.5">
        {files.map((f) => <EmailFile key={f.id} emailId={emailId} file={f} onInvoice={onInvoice} invoiceBusy={invoiceBusy} onStatement={onStatement} statementBusy={statementBusy} onRead={onRead} />)}
      </ul>
    </section>
  );
}

function EmailFile({ emailId, file, onInvoice, invoiceBusy, onStatement, statementBusy, onRead }) {
  const [view, setView] = useState(null); // 'details' | 'text'
  const [text, setText] = useState(null); // { text, problem }
  const [details, setDetails] = useState(file.details || null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const path = `/api/email/${emailId}/files/${file.id}`;
  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  // Files read before statements were told apart only have their type to go on.
  const isStatement = details?.statement ?? /(rent|landlord|agent|letting|owner).*statement/i.test(details?.type || '');
  const showText = () => {
    if (view === 'text') return setView(null);
    setView('text');
    return text || run('text', async () => setText(await api.get(`${path}/text`)));
  };
  const read = (refresh) => run('details', async () => {
    const out = await api.post(`${path}/details`, { refresh });
    setDetails(out.details);
    setView('details');
    onRead?.();
  });
  const showDetails = () => {
    if (view === 'details') return setView(null);
    return details ? setView('details') : read(false);
  };

  return (
    <li className="panel-inset">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-2.5 py-1.5">
        <button type="button" title={`Open ${file.filename}`} onClick={() => { setError(null); openAttachment(file).catch(setError); }}
          className="min-w-0 max-w-full truncate text-left text-sm font-medium text-ink hover:text-brand hover:underline">{file.filename}</button>
        {file.record_type === 'property' && <Tag tone="success">Filed</Tag>}
        {details && <Tag tone="accent">{details.type}</Tag>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="ghost" aria-expanded={view === 'text'} disabled={busy === 'text'} onClick={showText}>{busy === 'text' ? 'Opening…' : view === 'text' ? 'Hide text' : 'View text'}</Button>
          <Button size="sm" aria-expanded={view === 'details'} disabled={!!busy} onClick={showDetails}>
            {busy === 'details' ? 'Reading…' : view === 'details' ? 'Hide details' : details ? 'Details' : 'Read with AI'}
          </Button>
        </span>
      </div>
      {error && <div className="px-2.5 pb-2"><ErrorNotice error={error} /></div>}
      {view === 'text' && text && (
        <div className="border-t border-line p-2.5">
          {text.problem ? <Notice tone="warning">{text.problem}</Notice>
            : <pre tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-ink">{text.text}</pre>}
        </div>
      )}
      {view === 'details' && details && (
        <div className="space-y-2.5 border-t border-line p-2.5 text-sm">
          {details.summary && <p className="text-sm text-ink"><LinkedText>{details.summary}</LinkedText></p>}
          {details.fields.length > 0 && (
            <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              {details.fields.map((f, i) => (
                <div key={i} className="min-w-0 border-b border-line/70 pb-1">
                  <dt className="text-2xs text-muted">{f.label}</dt>
                  <dd className={cx('break-words text-sm font-medium', f.found ? 'text-ink' : 'text-amber-800')}>
                    {f.value}{!f.found && <span className="ml-1.5 text-2xs font-normal" title="These words are not in the file exactly as shown">check this</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {details.actions.length > 0 && (
            <div>
              <p className="text-2xs text-muted">To do</p>
              <ul className="list-disc pl-4 text-sm">{details.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </div>
          )}
          {details.partial && <p className="text-xs text-amber-800">This is a long file. Only the first part was read.</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {details.invoice || isStatement || <Button size="sm" disabled={!!busy} onClick={() => run('scan', async () => { const made = await api.post('/api/captures/email', { emailId, fileId: file.id }); navigate(`/scan/${made.id}`); })}>{busy === 'scan' ? 'Opening…' : 'Update records'}</Button>}
            {(details.invoice || isStatement) && <Button size="sm" variant={isStatement ? 'secondary' : 'primary'} disabled={invoiceBusy} onClick={() => onInvoice(file.id)}>{invoiceBusy ? 'Reading invoice…' : 'Save as invoice'}</Button>}
            {(details.invoice || isStatement) && <Button size="sm" variant={isStatement ? 'primary' : 'secondary'} disabled={statementBusy} onClick={() => onStatement(file.id)}>{statementBusy ? 'Reading statement…' : 'Save as statement'}</Button>}
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => read(true)}>Read again</Button>
            <span className="text-2xs text-muted">Read by {details.model}. Check it against the file.</span>
          </div>
          <Insights attachment={file.id} />
        </div>
      )}
    </li>
  );
}
