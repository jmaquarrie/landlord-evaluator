// Scans: photograph or upload something, check what was read, and save it to the right record.
// Server: server/src/domain/captures.js. Nothing changes on a record until the main button is pressed.
import { useEffect, useMemo, useRef, useState } from 'react';
import LinkedText from '../components/LinkedText.jsx';
import { BackLink, Button, Card, DataTable, EmptyState, Heading, Input, Notice, Segmented, Select, Tag, TextButton, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { KINDS, KIND_FIELDS, changeLabel, reminderFor } from '../../lib/captures.js';
import { shrinkPhoto } from '../../lib/shrinkPhoto.js';
import { navigate } from '../../router.js';
import { api, fileBlob, openAttachment, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { dayMonth, todayIso } from '../format.js';

const ACCEPT = 'image/*,application/pdf,.pdf,.docx,.xlsx';

export default function ScanPage({ id }) {
  return <RequireServer title="Scans">{id ? <Scan key={id} id={id} /> : <Scans />}</RequireServer>;
}

function Scans() {
  const [view, setView] = useState('open');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const camera = useRef(null);
  const picker = useRef(null);
  const list = useLoad(() => api.get('/api/captures', { status: view }), `captures:${view}`);
  const waiting = (list.data || []).some((c) => c.status === 'reading');
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(list.reload, 2500);
    return () => clearInterval(t);
  }, [waiting, list.reload]);

  const send = async (input) => {
    const files = [...(input.files || [])];
    input.value = '';
    if (!files.length) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      if (note.trim()) form.append('note', note.trim());
      for (const f of files) form.append('files', await shrinkPhoto(f));
      const made = await api.post('/api/captures', form);
      setNote('');
      navigate(`/scan/${made.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Scans" info="Take a photo of a certificate, letter, bill, policy or meter, or add a file. It is read, matched to a property, and you check the update before anything is saved. Certificates that arrive by email show here too." />
      <ListFrame>
        <div className="list-top border-b border-line px-3 py-2.5 sm:px-5">
          <ErrorNotice error={error} />
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <Segmented value={view} onChange={setView} options={[{ value: 'open', label: 'To check' }, { value: 'done', label: 'Done' }]} />
            <Input aria-label="Note" placeholder="Note, such as the property (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-w-0 flex-1" />
            <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
              <Button disabled={busy} onClick={() => picker.current.click()}>Choose files</Button>
              <Button variant="primary" disabled={busy} onClick={() => camera.current.click()}>{busy ? 'Sending…' : 'Take photo'}</Button>
            </div>
          </div>
          <p className="mt-1.5 text-xs leading-snug text-muted">Pages sent together are read as one document.</p>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Take photo" onChange={(e) => send(e.target)} />
          <input ref={picker} type="file" accept={ACCEPT} multiple className="hidden" aria-label="Choose files" onChange={(e) => send(e.target)} />
        </div>
        <ErrorNotice error={list.error} onRetry={list.reload} />
        {list.loading ? <div className="p-4"><Loading /></div> : !list.data?.length ? (
          <div className="px-3 py-8 sm:px-5">
            <EmptyState title={view === 'open' ? 'Nothing to check' : 'Nothing saved yet'} body={view === 'open' ? 'Photos and files you add, and certificates that arrive by email, wait here for you.' : 'Scans you have saved or removed show here.'} />
          </div>
        ) : (
          <ul className="divide-y divide-line border-b border-line">
            {list.data.map((c) => (
              <li key={c.id}>
                <a href={`#/scan/${c.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 transition hover:bg-paper/60 sm:px-5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{c.status === 'reading' ? 'Reading…' : KINDS[c.kind]?.label || c.filename || 'File'}</span>
                    <span className="block truncate text-xs leading-snug text-muted">{[c.property_name || (c.status === 'review' ? 'No property yet' : null), c.summary || c.note || c.filename].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {c.status === 'filed' ? <Tag tone="success">Saved</Tag> : c.status === 'dismissed' ? <Tag>Removed</Tag> : c.source === 'email' ? <Tag>Email</Tag> : null}
                    <span className="text-xs tabular-nums text-muted">{dayMonth(c.created_at)}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </ListFrame>
    </>
  );
}

function Scan({ id }) {
  const scan = useLoad(() => api.get(`/api/captures/${id}`), `capture:${id}`);
  const s = scan.data;
  useEffect(() => {
    if (s?.status !== 'reading') return undefined;
    const t = setInterval(scan.reload, 1500);
    return () => clearInterval(t);
  }, [s?.status, scan.reload]);
  if (scan.loading && !s) return <><BackLink href="#/scan">Scans</BackLink><Loading /></>;
  if (!s) return <><BackLink href="#/scan">Scans</BackLink><ErrorNotice error={scan.error} onRetry={scan.reload} /></>;
  return (
    <div className="lg:-mx-5 lg:-my-4 lg:grid lg:min-h-[calc(100dvh-49px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="min-w-0 space-y-3 pb-3 lg:border-r lg:border-line lg:p-5">
        <BackLink href="#/scan">Scans</BackLink>
        <Pages files={s.files} />
      </div>
      <div className="min-w-0 lg:p-5">
        {s.status === 'reading' ? <Card title="Reading…"><p role="status" className="text-sm text-muted">Working out what this is. You can leave this page: it will wait in Scans and on Today.</p></Card>
          : s.status === 'review' ? <Review key={s.updated_at} scan={s} reload={scan.reload} />
            : <Done scan={s} />}
      </div>
    </div>
  );
}

function Pages({ files }) {
  if (!files.length) return <Card title="File"><p className="text-sm text-muted">The file was removed.</p></Card>;
  return <div className="space-y-2">{files.map((f) => <Page key={f.id} file={f} />)}</div>;
}
function Page({ file }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  const [large, setLarge] = useState(false);
  const image = /^image\//.test(file.mime || '');
  useEffect(() => {
    if (!image) return undefined;
    let live = true, made = null;
    fileBlob(file.id).then((b) => { if (live) { made = URL.createObjectURL(b); setUrl(made); } }).catch((e) => live && setError(e));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [file.id, image]);
  return (
    <div className="panel overflow-hidden">
      {url && <img src={url} alt={file.filename} className={cx('mx-auto w-full bg-paper object-contain', large ? '' : 'max-h-64 lg:max-h-[70vh]')} />}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="min-w-0 truncate text-xs text-muted">{file.filename}</span>
        <span className="flex gap-3">
          {url && <TextButton onClick={() => setLarge((v) => !v)}>{large ? 'Fit page' : 'Full size'}</TextButton>}
          <TextButton onClick={() => openAttachment(file).catch(setError)}>Open file</TextButton>
        </span>
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}

function Review({ scan, reload }) {
  const properties = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'scan-properties');
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const rules = settings.data?.compliance_rules || [];
  const [r, setR] = useState(() => ({ ...scan.plan.reading, actions: scan.reading.actions || [] }));
  const [plan, setPlan] = useState(scan.plan);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const suggested = useMemo(() => reminderFor(scan.reading, Number(settings.data?.capture?.reminderDaysBefore ?? 7)), [scan.reading, settings.data]);
  const [remind, setRemind] = useState(null); // null: not touched, so follow the suggestion's text but stay off
  const checks = scan.reading.checks || {};
  const edited = useRef(false);

  // Any edit is planned again on the server, so the list below is always what will be saved.
  useEffect(() => {
    if (!edited.current) return undefined;
    let live = true;
    setChecking(true);
    const t = setTimeout(() => {
      api.post(`/api/captures/${scan.id}/plan`, { reading: r }).then((p) => { if (live) { setPlan(p); setError(null); } }, (e) => live && setError(e)).finally(() => live && setChecking(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [r, scan.id]);
  const change = (patch) => { edited.current = true; setR((now) => ({ ...now, ...patch })); };
  const setField = (key, value) => change({ fields: { ...r.fields, [key]: value } });

  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); } catch (e) { setError(e); setBusy(null); if (e.status === 409) edited.current = true; if (e.status === 409) setR((now) => ({ ...now })); }
  };
  const save = (fileOnly) => run(fileOnly ? 'file' : 'save', async () => {
    await api.post(`/api/captures/${scan.id}/apply`, { reading: r, key: plan.key, fileOnly, reminder: remind });
    reload();
  });
  const remove = async () => {
    const uploaded = scan.source === 'upload';
    if (!await confirmDialog({ title: 'Remove this scan?', message: uploaded ? 'The photo or file is deleted. This can’t be undone.' : 'Nothing is saved to a record. The file stays with its email.', confirmLabel: uploaded ? 'Delete' : 'Remove', danger: uploaded })) return;
    run('remove', async () => { await api.post(`/api/captures/${scan.id}/dismiss`, {}); navigate('/scan'); });
  };

  const updates = plan.change;
  const canSave = !!plan.property && !plan.missing.length && !checking && !busy;
  const mainLabel = busy === 'save' || busy === 'file' ? 'Saving…' : updates ? 'Save and update' : 'Save file';
  const badReminder = remind && (!remind.text.trim() || !remind.on);
  return (
    <Card title="Check this" actions={<ActionsMenu items={[
      { label: 'Read again', onClick: () => run('read', async () => { await api.post(`/api/captures/${scan.id}/read`, {}); reload(); }) },
      ...(scan.email_id ? [{ label: 'Open email', onClick: () => navigate(`/email/${scan.email_id}`) }] : []),
      'divider', { label: 'Remove', danger: true, onClick: remove }]} />}>
      <div className="space-y-3">
        {scan.problem && <Notice tone="warning">{scan.problem}</Notice>}
        {scan.reading.summary && <p className="text-sm text-ink"><LinkedText>{scan.reading.summary}</LinkedText></p>}
        {scan.note && <p className="text-xs text-muted">Your note: {scan.note}</p>}
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Select label="What is it?" value={r.kind} onChange={(kind) => change({ kind, fields: r.kind === kind ? r.fields : { ...scan.reading.fields } })} options={Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label }))} />
          <Select label="Property" value={r.property_id || ''} onChange={(v) => change({ property_id: v || null })} options={[{ value: '', label: 'Choose…' }, ...(properties.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
          {r.kind === 'certificate' && <Select label="Certificate" value={r.rule_key || ''} onChange={(v) => change({ rule_key: v || null })} options={[{ value: '', label: 'Choose…' }, ...rules.map((x) => ({ value: x.key, label: x.label }))]} />}
          {KIND_FIELDS[r.kind].map((f) => (
            <ReadField key={f.key} def={f} value={r.fields[f.key]} onChange={(v) => setField(f.key, v)}
              check={r.fields[f.key] !== undefined && r.fields[f.key] === scan.reading.fields?.[f.key] && r.kind === scan.reading.kind ? checks[f.key] : undefined} />
          ))}
        </div>

        <section aria-label="What will change" className={cx('panel-inset p-3', checking && 'opacity-60')}>
          <Heading size="label" className="mb-1.5">What will change</Heading>
          {plan.missing.length > 0 && <p className="text-sm text-amber-800">Still needed: {plan.missing.join(', ')}.</p>}
          {updates && !plan.missing.length && (
            <>
              <p className="mb-1.5 text-sm text-ink">{updates.operation === 'update' ? 'Update' : 'Add'} <strong>{updates.label}</strong> at {plan.property?.name}</p>
              <DataTable flush>
                <thead><tr><th>Field</th>{updates.operation === 'update' && <th>Now</th>}<th>New</th></tr></thead>
                <tbody>{updates.changes.filter((c) => !['entity_id', 'rule_key'].includes(c.field)).map((c) => (
                  <tr key={c.field}><td>{changeLabel(c.field)}</td>{updates.operation === 'update' && <td className="text-muted">{shown(c.from)}</td>}<td className="font-medium">{shown(c.to)}</td></tr>
                ))}</tbody>
              </DataTable>
            </>
          )}
          {!updates && !plan.missing.length && <p className="text-sm text-ink">The file is saved on {plan.property?.name}. No figures or dates change.</p>}
          {plan.warnings.map((w) => <p key={w} className="mt-1.5 text-xs text-amber-800">{w}</p>)}
        </section>

        {r.actions.length > 0 && (
          <div>
            <Heading size="label" className="mb-1">To do</Heading>
            <ul className="list-disc pl-4 text-sm">{r.actions.map((a, i) => <li key={i}>{a.text}{a.due_on && ` (by ${dayMonth(a.due_on)})`}</li>)}</ul>
          </div>
        )}
        <Toggle checked={!!remind} onChange={(on) => setRemind(on ? { text: suggested?.text || '', on: suggested?.on || '' } : null)} label="Add a reminder" hint="Goes in your calendar at 9am" />
        {remind && (
          <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
            <TextInput label="Reminder" value={remind.text} onChange={(text) => setRemind({ ...remind, text })} />
            <TextInput label="On" type="date" min={todayIso()} value={remind.on} onChange={(on) => setRemind({ ...remind, on })} />
          </div>
        )}
        <ErrorNotice error={error} />
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          {(updates || plan.missing.some((m) => m !== 'the property')) && <Button disabled={!plan.property || !!busy || !!badReminder} onClick={() => save(true)}>Save file only</Button>}
          <Button variant="primary" disabled={!canSave || !!badReminder} onClick={() => save(false)}>{mainLabel}</Button>
        </div>
        {scan.reading.by && scan.reading.by !== 'rules' && <p className="text-2xs text-muted">Read by {scan.reading.by}. Check it against the file.{scan.reading.partial ? ' This is a long file, so only the first part was read.' : ''}</p>}
      </div>
    </Card>
  );
}

const shown = (v) => (v === null || v === undefined || v === '' ? '—' : /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayMonth(v) : Array.isArray(v) ? v.join(', ') : typeof v === 'number' ? v.toLocaleString('en-GB') : v === 'ok' ? 'OK' : String(v).replace(/_/g, ' '));

function ReadField({ def, value, onChange, check }) {
  // Not in the text word for word, or read from the photo alone.
  const hint = check === false ? 'Not in the text exactly as shown. Check it.' : check === null && value !== undefined ? 'Read from the photo. Check it.' : undefined;
  const shared = { label: def.label, hint };
  if (def.type === 'select') return <Select {...shared} value={value || ''} onChange={(v) => onChange(v || undefined)} options={[{ value: '', label: 'Not set' }, ...def.options]} />;
  if (def.type === 'date') return <TextInput {...shared} type="date" value={value || ''} onChange={(v) => onChange(v || undefined)} />;
  if (def.type === 'number') return <TextInput {...shared} inputMode="decimal" value={value ?? ''} onChange={(v) => onChange(v === '' ? undefined : v)} />;
  return <TextInput {...shared} value={Array.isArray(value) ? value.join(', ') : value || ''} onChange={(v) => onChange(v || undefined)} />;
}

const TABS = { compliance: 'compliance', insurance: 'insurance', loans: 'loans', tenancies: 'tenancy', valuations: 'value' };
function Done({ scan }) {
  const res = scan.result || {};
  if (scan.status === 'dismissed') return <Card title="Removed"><p className="text-sm text-muted">Nothing was saved to a record.</p></Card>;
  const tab = TABS[res.type];
  return (
    <Card title="Saved">
      <ul className="space-y-1 text-sm text-ink">
        <li>The file is in the property’s documents.</li>
        {res.label && <li>{res.label} {res.operation === 'update' ? 'updated' : 'added'}.</li>}
        {res.chasers_stopped > 0 && <li>The email asking for this certificate was taken off your approvals. If it listed others, a new one is drafted for those.</li>}
        {res.reminder_id && <li>Reminder added to your calendar.</li>}
      </ul>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button href={`#/property/${res.property_id}/${tab || 'documents'}`}>Open property</Button>
        <Button variant="primary" href="#/scan">Next scan</Button>
      </div>
    </Card>
  );
}
