// Finance > Borrowing > Lender pack: what a lender or broker asks for, what is found,
// what is missing, and one download. Server: server/src/domain/lenderPack.js. Nothing is sent from here.
import { useRef, useState } from 'react';
import { Button, Card, Chip, DataTable, Input, Notice, Picker, Select, Tag, TextButton, Answer, LinePicture } from '../../components/ui.jsx';
import { hashQuery, navigate } from '../../router.js';
import { api, openAttachment, saveFile, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer, TableHeader } from '../components.jsx';
import ShareLinksPanel from '../components/ShareLinksPanel.jsx';
import { useSession } from '../session.jsx';
import { coverage, periodName } from '../../lib/packPeriods.js';

const ukDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const address = (entity, property) => `/lender-pack?${new URLSearchParams({ entity, ...(property ? { property } : {}) })}`;
const FOUND = { chosen: 'you chose this', name: 'found by its name', record: 'newest file on the record' };

export default function LenderPackPage() {
  return <RequireServer title="Lender pack"><Pack /></RequireServer>;
}

function Pack() {
  const session = useSession();
  const q = hashQuery();
  const entity = q.entity || session.entity?.id || (session.entities.length === 1 ? session.entities[0].id : '');
  const property = q.property || '';
  const picker = (
    <Select label="Who is borrowing" value={entity} className="min-w-0 flex-1 sm:max-w-xs" onChange={(v) => navigate(v ? address(v) : '/lender-pack')}
      options={[...(entity ? [] : [{ value: '', label: 'Choose an owner' }]), ...session.entities.map((e) => ({ value: e.id, label: e.name }))]} />
  );
  // ID, tax papers and bank statements are for the owner. Members keep the figures.
  if (!session.isOwner || !entity) {
    return (
      <>
        <PageHeader title="Lender pack" />
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            {picker}
            {!session.isOwner && entity && <Button variant="primary" href={`#/lender-pack/print?entity=${encodeURIComponent(entity)}`}>View the figures</Button>}
          </div>
          <p className="mt-3 text-sm text-muted">{session.isOwner ? 'A pack covers one owner at a time, so papers are never mixed.' : 'Only the owner can gather the documents.'}</p>
        </Card>
      </>
    );
  }
  return <Checklist key={`${entity}:${property}`} entity={entity} property={property} picker={picker} />;
}

function Checklist({ entity, property, picker }) {
  const query = { entity_id: entity, ...(property ? { property_id: property } : {}) };
  const r = useLoad(() => api.get('/api/lender-pack', query), `lender-pack:${entity}:${property}`);
  const [left, setLeft] = useState(() => new Set()); // files the owner has unticked
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [allGaps, setAllGaps] = useState(false);
  const pack = r.data;
  if (r.loading && !pack) return <><PageHeader title="Lender pack" /><Loading /></>;
  if (!pack) return <><PageHeader title="Lender pack" /><Card>{picker}</Card><ErrorNotice error={r.error} onRetry={r.reload} /></>;

  const run = async (what, work) => {
    setBusy(what);
    setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusy(''); }
  };
  const sending = (f) => !f.googleOnly && !left.has(f.id);
  const files = [...new Set(pack.documents.flatMap((d) => d.files.filter(sending).map((f) => f.id)))];
  const ready = pack.documents.filter((d) => coverage(d, d.files.filter(sending)).have >= d.need && !d.problem).length;
  const asked = pack.documents.length;
  const must = pack.gaps.filter((g) => g.must).length;
  const download = () => run('download', async () => {
    setSaved(false);
    await saveFile('/api/lender-pack/download', { ...query, at: pack.at, files }, 'Lender pack.zip');
    setSaved(true);
  });
  const mark = (d, id, remove) => run(d.key, async () => {
    await api.post('/api/lender-pack/files', { ...query, key: d.key, file_id: id, remove });
    await r.reload();
  });
  const cover = (d, id, periods) => run(d.key, async () => {
    await api.post('/api/lender-pack/files', { ...query, key: d.key, file_id: id, periods });
    await r.reload();
  });
  const upload = (d, list) => run(d.key, async () => {
    const form = new FormData();
    for (const f of list) form.append('file', f, f.name);
    await api.post(`/api/attachments/${d.upload.type}/${encodeURIComponent(d.upload.id)}?tags=${encodeURIComponent(d.upload.tag)}`, form);
    await r.reload();
  });
  const tick = (id) => setLeft((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  const groups = [...new Set(pack.documents.map((d) => d.who))].map((who) => [who, pack.documents.filter((d) => d.who === who)]);

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="Lender pack" info="Fixed rules find these files and gaps, not AI. Change what is asked for in Settings › Rules and thresholds."
        actions={<Button href={`#/lender-pack/print?entity=${encodeURIComponent(entity)}`}>View figures</Button>}
        main={{ label: busy === 'download' ? 'Preparing…' : 'Download pack', disabled: busy === 'download', onClick: download }} />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          {picker}
          <Select label="Documents for" className="min-w-0 flex-1 sm:max-w-xs" value={property} onChange={(v) => navigate(address(entity, v))}
            options={[{ value: '', label: 'All properties' }, ...pack.properties.map((p) => ({ value: p.id, label: p.name }))]} />
        </div>
        <p className="mt-3 text-xs text-muted">The schedule always lists every property {pack.entity.name} owns.</p>
      </Card>
      <ErrorNotice error={error || r.error} />
      {saved && <Notice tone="success">Downloaded. Delete “FOR YOU ONLY - still to sort” before you send it on.</Notice>}
      {pack.property?.fix && <Refinance p={pack.property} on={pack.at} />}
      <Answer label="Documents ready" figure={`${ready} of ${asked}`} tone={must ? 'danger' : ready < asked ? 'warning' : 'success'}
        title={must ? `${must} figure${must === 1 ? '' : 's'} to put right before you send it` : ready < asked ? `${asked - ready} still to find` : 'Ready to download and send'}
        body="Nothing is sent from here: you download the pack and send it."
        picture={asked > 0 && <LinePicture max={asked} fill={ready} says={`${ready} of ${asked} documents are ready.`} />} />
      <ShareLinksPanel entityId={pack.entity.id} kind="lender_pack" defaultTitle={`${pack.entity.name} lender pack`} />
      {pack.gaps.length > 0 && (
        <Card title="Check the figures" subtitle="A lender is likely to ask about these">
          <ul className="divide-y divide-line/80">
            {(allGaps ? pack.gaps : pack.gaps.slice(0, 5)).map((g, i) => (
              <li key={i}>
                <a href={g.href} className="group flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0"><span className="font-medium text-ink group-hover:text-brand">{g.who}</span> <span className="text-muted">{g.text}</span></span>
                  <Tag tone={g.must ? 'danger' : 'warning'} className="shrink-0">{g.must ? 'Put right' : 'Check'}</Tag>
                </a>
              </li>
            ))}
          </ul>
          {pack.gaps.length > 5 && <TextButton className="mt-1" onClick={() => setAllGaps((v) => !v)}>{allGaps ? 'Show fewer' : `Show all ${pack.gaps.length}`}</TextButton>}
        </Card>
      )}
      {groups.map(([who, docs]) => (
        <Card key={who} padded={false}>
          <TableHeader title={who} />
          <ul className="divide-y divide-line/80 border-t border-line">
            {docs.map((d) => <Request key={d.key} d={d} busy={busy === d.key} sending={sending} onTick={tick} onMark={mark} onCover={cover} onUpload={upload} onError={setError} />)}
          </ul>
        </Card>
      ))}
      {!pack.documents.length && <Notice>No documents are on the list. Add some in <a className="underline" href="#/settings/rules">Settings</a>.</Notice>}
    </div>
  );
}

function Request({ d, busy, sending, onTick, onMark, onCover, onUpload, onError }) {
  const input = useRef(null);
  const { have, missing } = coverage(d, d.files.filter(sending));
  const status = have < d.need ? (d.need > 1 ? `${have} of ${d.need}` : d.files.length ? 'Left out' : 'Missing') : d.problem ? 'Check' : 'Ready';
  return (
    <li className="px-3 py-2.5 sm:px-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <span className="font-medium text-ink">{d.label}</span>{d.note && <span className="text-muted"> · {d.note}</span>}
          {missing.length > 0 && <span className="block text-xs text-muted">Still needs {missing.map(periodName).reverse().join(', ')}</span>}
          {d.period === 'tax_year' && have < d.need && <span className="block text-xs text-muted">Needs {d.need} different tax years</span>}
          {d.problem && <a href={d.href} className="block text-xs text-amber-800 underline">{d.problem}</a>}
        </div>
        <Tag tone={status === 'Ready' ? 'success' : status === 'Missing' ? 'danger' : 'warning'} className="shrink-0">{status}</Tag>
      </div>
      {d.files.map((f) => (
        <div key={f.id} className="mt-1.5 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 shrink-0 accent-ink" aria-label={`Include ${f.filename}`} disabled={f.googleOnly} checked={sending(f)} onChange={() => onTick(f.id)} />
          <div className="min-w-0 flex-1">
            <TextButton className="max-w-full break-all text-left" onClick={() => openAttachment(f).catch(onError)}>{f.filename}</TextButton>
            <p className="text-2xs text-muted">{f.googleOnly ? 'A Google file. Save it as a PDF and upload that.' : `Added ${ukDate(f.added)}, ${FOUND[f.how]}`}</p>
            {d.period && <Covers d={d} f={f} busy={busy} onCover={onCover} />}
          </div>
          {f.how === 'chosen' && <TextButton tone="muted" disabled={busy} onClick={() => onMark(d, f.id, true)}>Not this one</TextButton>}
        </div>
      ))}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Working…' : 'Upload'}</Button>
        <input ref={input} type="file" multiple className="hidden" aria-label={`Upload ${d.label}`} onChange={(e) => { const list = [...e.target.files]; e.target.value = ''; if (list.length) onUpload(d, list); }} />
        {d.others.length > 0 && (
          <Picker size="sm" aria-label={`Use a saved file for ${d.label}`} className="min-w-0 max-w-full flex-1 sm:max-w-xs" disabled={busy} value="" onChange={(e) => e.target.value && onMark(d, e.target.value, false)}>
            <option value="">Use a saved file</option>
            {d.others.map((f) => <option key={f.id} value={f.id}>{f.filename}</option>)}
          </Picker>
        )}
      </div>
    </li>
  );
}

/** The months or tax years one file covers. Open until something is ticked, then one line with Change. */
function Covers({ d, f, busy, onCover }) {
  const [open, setOpen] = useState(!f.periods.length);
  const toggle = (p) => onCover(d, f.id, f.periods.includes(p) ? f.periods.filter((x) => x !== p) : [...f.periods, p]);
  const year = d.period === 'tax_year';
  if (!open) return <p className="mt-0.5 text-xs text-ink">For {f.periods.map(periodName).join(', ')} <TextButton className="ml-1" onClick={() => setOpen(true)}>Change</TextButton></p>;
  return (
    <div role="group" aria-label={`${year ? 'Tax years' : 'Months'} ${f.filename} covers`} className="mt-1.5">
      <p className="mb-1 text-xs text-muted">{year ? 'Which tax year is it for?' : 'Which months does it cover? Tick all that apply.'}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {[...new Set([...d.choices, ...f.periods])].map((p) => <Chip key={p} active={f.periods.includes(p)} disabled={busy} onClick={() => toggle(p)}>{periodName(p)}</Chip>)}
        {f.periods.length > 0 && <TextButton onClick={() => setOpen(false)}>Done</TextButton>}
      </div>
    </div>
  );
}

const COVERS = [['', 'Not dated'], ['month', 'Latest months'], ['tax_year', 'Tax years']];

/** Why you are here when a fixed rate is ending: the date, and what a new mortgage is worth. */
function Refinance({ p, on }) {
  const advice = useLoad(() => api.get(`/api/properties/${encodeURIComponent(p.id)}/advice`), `advice:${p.id}`);
  const option = advice.data?.options?.find((o) => o.key === 'refinance');
  return (
    <Card title={p.fix.until < on ? `The ${p.fix.lender} fixed rate has ended` : `The ${p.fix.lender} fixed rate ends on ${ukDate(p.fix.until)}`}
      actions={<Button href={`#/property/${encodeURIComponent(p.id)}/sell`}>Compare options</Button>}>
      <p className="text-sm text-ink">
        {advice.loading && !advice.data ? 'Working out what a new mortgage is worth…' : option ? <>{option.gain != null && <strong>{option.gain >= 0 ? 'About ' : 'About −'}£{Math.abs(option.gain).toLocaleString('en-GB')} {option.gain >= 0 ? 'better' : 'worse'} over {advice.data.years} years. </strong>}{option.note}</> : 'Add the missing figures to compare a new mortgage.'}
      </p>
      {option?.gain != null && advice.data.figures?.newRateAssumed && <p className="mt-1 text-xs text-muted">This uses your lender stress rate. <a className="underline" href="#/settings/rules">Add a rate you have been quoted</a> under What to do with a property.</p>}
      {p.fix.erc && p.fix.until >= on && <p className="mt-1 text-xs text-muted">Early repayment charge until then: {p.fix.erc}</p>}
    </Card>
  );
}

const PLACES = [['company', 'The company'], ['entity', 'Any owner'], ['person', 'Each person'], ['property', 'Each property'], ['loan', 'Each loan'], ['tenancy', 'Each tenancy'], ['insurance', 'Insurance'], ['certificate', 'Certificate']];

/** Settings > Rules: the documents a pack asks for. */
export function LenderPackRules({ value, rules, canEdit, onSave }) {
  const [draft, setDraft] = useState(value);
  const rows = draft.documents || [];
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  const set = (i, patch) => setDraft((d) => ({ ...d, documents: d.documents.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const add = () => {
    let n = rows.length + 1;
    while (rows.some((r) => r.key === `document-${n}`)) n++;
    setDraft((d) => ({ ...d, documents: [...rows, { key: `document-${n}`, label: '', place: 'property', count: 1, months: 0, words: [] }] }));
  };
  const number = (i, key, label, min) => <Input type="number" min={min} aria-label={label} disabled={!canEdit} className="w-20" value={rows[i][key] ?? min} onChange={(e) => set(i, { [key]: Math.max(min, Math.round(Number(e.target.value)) || min) })} />;
  return (
    <Card title="Lender pack documents" info="What Finance › Borrowing › Lender pack looks for"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave({ ...draft, documents: rows.filter((r) => r.label.trim()).map((r) => ({ ...r, words: (r.words || []).map((w) => w.trim()).filter(Boolean) })) })}>Save documents</Button>}>
      <DataTable flush>
        <thead><tr><th>Document</th><th>For</th><th>Covers</th><th>How many</th><th>Flag after (months, 0: never)</th><th>Words in the file name</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key}>
              <td><Input aria-label="Document" disabled={!canEdit} className="w-44" value={r.label} onChange={(e) => set(i, { label: e.target.value })} /></td>
              <td>
                <Picker aria-label="For" disabled={!canEdit} className="w-36" value={r.place} onChange={(e) => set(i, { place: e.target.value, ...(e.target.value === 'certificate' ? { rule: r.rule || rules[0]?.key } : {}) })}>{PLACES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Picker>
                {r.place === 'certificate' && <Picker aria-label="Certificate" disabled={!canEdit} className="mt-1 w-36" value={r.rule || ''} onChange={(e) => set(i, { rule: e.target.value })}>{rules.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Picker>}
              </td>
              <td><Picker aria-label="Covers" disabled={!canEdit} className="w-36" value={r.period || ''} onChange={(e) => set(i, { period: e.target.value || undefined })}>{COVERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Picker></td>
              <td>{number(i, 'count', 'How many', 1)}</td>
              <td>{number(i, 'months', 'Flag after months', 0)}</td>
              <td><Input aria-label="Words in the file name" disabled={!canEdit} className="w-52" value={(r.words || []).join(',')} onChange={(e) => set(i, { words: e.target.value.split(',') })} /></td>
              <td>{canEdit && <TextButton tone="muted" onClick={() => setDraft((d) => ({ ...d, documents: rows.filter((_, j) => j !== i) }))}>Remove</TextButton>}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      {canEdit && <TextButton className="mt-2" onClick={add}>Add a document</TextButton>}
      <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">Flag valuations older than (months, 0: never)
        <Input type="number" min={0} disabled={!canEdit} className="w-20" value={draft.valuationMonths ?? 12} onChange={(e) => setDraft((d) => ({ ...d, valuationMonths: Math.max(0, Math.round(Number(e.target.value)) || 0) }))} />
      </label>
    </Card>
  );
}
