import {ActivityButton} from './components/Activity.jsx';
// A generic list + add/edit form for any record type, driven by a field list.
// Used for loans, insurance, compliance items, ledger lines, tasks and more.
import { lazy, Suspense, useRef, useState } from 'react';
import { Button, Card, Select, TextArea, TextInput, Heading, TextButton } from '../components/ui.jsx';
import { toastSaved } from './toast.js';
import { api, useLoad } from './api.js';
import { RecordFiles } from './DriveFiles.jsx';
import { confirmDialog } from './ConfirmDialog.jsx';
import { useNewLink } from '../router.js';
import { hasOwner } from '../lib/recordOwners.js';
import { filledIn, needsOwnFields, thingIn } from '../lib/formWords.js';
import FormModal, { Fields, More, Rows } from './components/FormModal.jsx';
import { useSession } from './session.jsx';
import { CustomFieldInputs, ErrorNotice, Loading, Table, TableHeader, formatCustom, useFieldDefs } from './components.jsx';

/**
 * fields: [{ key, label, type: 'text'|'date'|'number'|'money'|'percent'|'select'|'textarea'|'list', options?, required?, hint? }]
 * 'percent' is stored as a number like 5.25 (rate %), 'list' as a text[] edited comma-separated.
 * Keep the boxes most people fill in at the top. `more: true` puts one behind "More details", `group: 'Deposit'` behind
 * a closed row of that name, and `when: (form, record) => bool` shows one only when it matters. `need` is how a
 * required one is named beside Save: 'a lender'. `full` takes the whole line.
 */
const TenantContactModal=lazy(()=>import('./pages/ContactsPage.jsx').then(m=>({default:m.ContactModal})));
function TenantPicker({value,onChange,picked,onPick}) {
  const [adding,add]=useState(false);
  const contacts=useLoad(()=>api.get('/api/contacts',{limit:5000,sort:'name'}),'tenant-contacts');
  const [query,search]=useState('');
  const names=value || [];
  const choose=c=>{
    if (!names.includes(c.name)) onChange([...names,c.name]);
    onPick([...picked.filter(x=>x.id!==c.id),c]);
  };
  const remove=name=>{
    onChange(names.filter(n=>n!==name));
    onPick(picked.filter(c=>c.name!==name));
  };
  const matches=(contacts.data||[]).filter(c=>[c.name,c.email,c.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-2 sm:col-span-2">
    <TextInput label="Search contacts" value={query} onChange={search} placeholder="Name, phone or email"/>
    <div className="flex flex-wrap gap-1">{names.map(name=><Button key={name} onClick={()=>remove(name)}>{name} ×</Button>)}</div>
    <div className="max-h-44 overflow-y-auto">
      {matches.map(c=><label key={c.id} className="flex items-center gap-2 py-1 text-sm">
        <input type="checkbox" checked={names.includes(c.name)} onChange={e=>e.target.checked?choose(c):remove(c.name)}/>
        {[c.name,c.email||c.phone].filter(Boolean).join(' · ')}
      </label>)}
      {!matches.length && <p>{contacts.error?.message || (contacts.data?'No matching contacts':'Loading contacts…')}</p>}
    </div>
    <Button onClick={()=>add(true)}>New tenant contact</Button>
    {adding && <Suspense fallback={null}><TenantContactModal contact={{kind:'Tenant'}} onClose={()=>add(false)} onSaved={c=>{choose(c);add(false);contacts.reload();}}/></Suspense>}
  </div>;
}
export function RecordModal({ title, path, record, fields, defaults = {}, customType, fileType, onClose, onSaved, onDelete }) {
  const defs = useFieldDefs(customType || null);
  const [picked,onPick]=useState([]);
  const mayLink=useSession().can('contacts');
  const owned = hasOwner(path);
  const [owner, setOwner] = useState(record ? record.owner_user_id ?? null : defaults.owner_user_id);
  const [form, setForm] = useState(() => {
    const f = {};
    for (const fd of fields) {
      // A new record keeps the choice its list opens on, or it would show one and save none.
      const first = fd.type === 'select' && !record?.id ? fd.options?.[0]?.value : undefined;
      const v = record?.[fd.key] ?? defaults[fd.key] ?? first;
      f[fd.key] = path==='tenancies' && fd.key==='tenants' && mayLink ? (v||[]) : fd.type === 'list' ? (v || []).join(', ') : v ?? '';
    }
    return { ...f, custom: record?.custom || {} };
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]); // chosen before the record exists, sent once it does
  const [made, setMade] = useState(null); // saved, but a file failed: Save again must not make a second one
  const picker = useRef(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const toBody = () => {
    const body = record?.id ? {} : { ...defaults };
    for (const fd of fields) {
      const v = form[fd.key];
      if (Array.isArray(v)) body[fd.key]=v;
      else if (fd.type === 'list') body[fd.key] = String(v).split(',').map((x) => x.trim()).filter(Boolean);
      else if (['number', 'money', 'percent'].includes(fd.type)) body[fd.key] = v === '' || v === null ? null : Number(String(v).replace(/[^0-9.-]/g, ''));
      else body[fd.key] = v === '' ? null : v;
    }
    if (customType) body.custom = form.custom;
    if (owned) body.owner_user_id = owner;
    return body;
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = toBody();
      const id = record?.id || made?.id;
      const saved = id ? await api.patch(`/api/${path}/${id}`, body) : await api.post(`/api/${path}`, body);
      if (path==='tenancies' && picked.length) {
        setMade(saved);
        for(const c of picked.filter(c=>body.tenants.includes(c.name))) {
          const home=saved.property_id || defaults.property_id;
          const links=await api.get('/api/record-links',{contact_id:c.id});
          if(!links.some(l=>l.record_type==='property' && l.record_id===home))
            await api.post('/api/record-links',{contact_id:c.id,record_type:'property',record_id:home,role:'Tenant'});
        }
      }
      if (files.length) {
        setMade(saved);
        const parts = new FormData();
        for (const f of files) parts.append('file', f, f.name);
        await api.post(`/api/attachments/${fileType}/${saved.id}`, parts);
      }
      toastSaved();
      onSaved(saved);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const thing = thingIn(title);
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete this ${thing}?`, message: 'You can’t undo this.', confirmLabel: 'Delete' }))) return;
    try {
      await api.del(`/api/${path}/${record.id}`);
      toastSaved('Deleted');
      onDelete?.();
    } catch (e) {
      setError(e);
    }
  };
  const { accounts } = useSession();
  const empty = (f) => !filledIn([form[f.key]]);
  // A box that only matters sometimes still shows when it holds something.
  const shown = fields.filter((f) => !f.when || !empty(f) || f.when(form, record));
  const own = (defs.data || []).filter((d) => !d.archived);
  const ownRest = own.filter((d) => !d.required);
  const rest = shown.filter((f) => f.more);
  const groups = [...new Set(shown.map((f) => f.group).filter(Boolean))];
  const showOwner = owned && accounts.length > 0;
  const words = (list) => list.map((f) => f.short || f.label.replace(/ \(.*\)$/, '')).join(', ');
  const boxes = (list) => list.map((fd) => {
    const field = fd.optionsFor ? { ...fd, options: fd.optionsFor(form) } : fd;
    const change = (v) => {
      if (fd.clears && v !== form[fd.key]) set(fd.clears, '');
      set(fd.key, v);
    };
    if(path==='tenancies' && fd.key==='tenants' && !mayLink && !record?.id) return <p key={fd.key}>Contact access is needed to select tenants.</p>;
    if(path==='tenancies' && fd.key==='tenants' && mayLink) return <TenantPicker key={fd.key} value={form.tenants||''} onChange={change} picked={picked} onPick={onPick}/>;
    return <RecordField key={fd.key} field={field} value={form[fd.key]} onChange={change} />;
  });

  return (
    <FormModal title={title} owner={showOwner ? { value: owner, onChange: setOwner } : undefined} onClose={onClose} save={save} busy={busy} error={error}
      needs={[...fields.filter((f) => f.required && empty(f)).map((f) => f.need || `the ${words([f]).toLowerCase()}`), ...(record?.id ? [] : needsOwnFields(own, form.custom))]}
      left={record?.id && <>{onDelete && <Button variant="danger" onClick={remove}>Delete</Button>}<ActivityButton type={path} id={record.id} /></>}>
      <Fields>{boxes(shown.filter((f) => !f.more && !f.group))}</Fields>
      <CustomFieldInputs only="needed" defs={own} value={form.custom} onChange={(custom) => set('custom', custom)} />
      {fileType && (record?.id ? <RecordFiles compact recordType={fileType} recordId={record.id} /> : (
        <div className="space-y-1.5">
          <Heading size="label">Files</Heading>
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map((f, i) => (
                <li key={`${f.name}${i}`} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">{f.name}</span>
                  <TextButton tone="muted" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}>Remove</TextButton>
                </li>
              ))}
            </ul>
          )}
          <Button onClick={() => picker.current?.click()}>Choose files</Button>
          <input ref={picker} type="file" multiple className="hidden" aria-label="Choose files" onChange={(e) => { setFiles([...files, ...e.target.files]); e.target.value = ''; }} />
        </div>
      ))}
      <Rows>
        {groups.map((g) => {
          const list = shown.filter((f) => f.group === g);
          return <More key={g} name={`${path}:${g}`} label={g} hint={words(list)} values={list.map((f) => form[f.key])}><Fields>{boxes(list)}</Fields></More>;
        })}
        {(rest.length > 0 || ownRest.length > 0) && (
          <More name={path} hint={words([...rest, ...ownRest])}
            values={record?.id ? [...rest.map((f) => form[f.key]), ...ownRest.map((d) => form.custom[d.key])] : []}>
            <Fields>{boxes(rest)}</Fields>
            <CustomFieldInputs only="rest" defs={own} value={form.custom} onChange={(custom) => set('custom', custom)} />
          </More>
        )}
      </Rows>
    </FormModal>
  );
}

/** One box, by its type. */
function RecordField({ field: fd, value, onChange }) {
  if (fd.type === 'select') return <Select label={fd.label} info={fd.hint} value={value} onChange={onChange} options={fd.options} />;
  if (fd.type === 'textarea') return <TextArea label={fd.label} info={fd.hint} className="sm:col-span-2" rows={3} value={value} onChange={onChange} />;
  return (
    <TextInput label={fd.label} info={fd.hint} className={fd.full ? 'sm:col-span-2' : undefined}
      placeholder={fd.type === 'list' ? 'Separate names with commas' : undefined}
      type={fd.type === 'date' ? 'date' : 'text'}
      inputMode={['number', 'money', 'percent'].includes(fd.type) ? 'decimal' : undefined}
      value={value} onChange={onChange} />
  );
}

/**
 * A card listing records from /api/<path> with a filter, plus add and edit.
 * columns: Table columns. Custom fields for `customType` are added as extra columns automatically
 * when `showCustom` is true.
 */
/** `newKind`: a link ending ?new=<newKind>&field=value opens the form with those fields filled in. */
export function RecordSection({ newKind, title, subtitle, info, path, query, fields, defaults, customType, fileType, columns, canWrite = true, canEditRow, addLabel = 'Add', showCustom = false, empty = 'Nothing yet.', onChange }) {
  const list = useLoad(() => api.get(`/api/${path}`, query), JSON.stringify([path, query]));
  const defs = useFieldDefs(showCustom && customType ? customType : null);
  const [editing, setEditing] = useState(null);
  const [start, setStart] = useState(null);
  const fieldsFor = (record) => (typeof fields === 'function' ? fields(record) : fields);
  useNewLink(newKind, (q) => {
    setStart(Object.fromEntries(Object.entries(q).filter(([k]) => fieldsFor({}).some((f) => f.key === k))));
    setEditing({});
  });
  const customCols = showCustom
    ? (defs.data || []).filter((d) => !d.archived).map((d) => ({ key: `custom.${d.key}`, label: d.label, render: (r) => formatCustom(d, r.custom?.[d.key]) }))
    : [];
  const done = () => {
    setEditing(null);
    list.reload();
    onChange?.();
  };
  return (
    <Card padded={false}>
      <TableHeader title={title} subtitle={subtitle} info={info} actions={canWrite && <Button onClick={() => { setStart(null); setEditing({}); }}>{addLabel}</Button>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={list.error} onRetry={list.reload} /></div>
      {list.loading ? <Loading /> : (
        <Table rows={list.data} onRowClick={canEditRow ? (row) => canEditRow(row) && setEditing(row) : canWrite ? setEditing : undefined} columns={[...columns, ...customCols]}
          empty={<p className="px-3 sm:px-4 pb-3 text-sm text-muted">{empty}</p>} />
      )}
      {editing && (
        <RecordModal
          title={editing.id ? `Edit ${thingIn(addLabel)}` : addLabel}
          path={path}
          record={editing.id ? editing : null}
          fields={fieldsFor(editing)}
          defaults={start ? { ...defaults, ...start } : defaults}
          customType={customType}
          fileType={fileType}
          onClose={() => setEditing(null)}
          onSaved={done}
          onDelete={done}
        />
      )}
    </Card>
  );
}
