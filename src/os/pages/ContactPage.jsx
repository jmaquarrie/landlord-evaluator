import {ActivityList} from '../components/Activity.jsx';
import { PropertyEdit } from './PropertyPage.jsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button, Card, Modal, Notice, Row, Select, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { FINISHED_RUN, contactRecipes } from '../../lib/contactRecipes.js';
import { useSession } from '../session.jsx';
import { ActionsMenu, AttachmentsPanel, ErrorNotice, Loading, RequireServer, formatCustom, useFieldDefs } from '../components.jsx';
import { navigate } from '../../router.js';
import { dayMonth, initials } from '../format.js';
import { ContactModal, companyHref, resolveCompany } from './ContactsPage.jsx';
import { AllFieldsModal } from './ContactFields.jsx';

const PREFERRED_CHANNEL_LABELS = { email: 'Email', sms: 'SMS', call: 'Phone call' };

// Records a contact can be linked to, and how to list them.
const LINKABLE = {
  property: { path: 'properties', label: 'Property', href: (id) => `#/property/${id}` },
  project: { path: 'projects', label: 'Project', href: (id) => `#/project/${id}` },
  deal: { path: 'deals', label: 'Deal', href: (id) => `#/deal/${id}`, name: (r) => r.data?.address || r.data?.title || r.id },
  entity: { path: 'entities', label: 'Entity', href: (id) => `#/entity/${id}` },
  task: { path: 'tasks', label: 'Task', pickable: false, href: (id, r) => (r?.project_id ? `#/project/${r.project_id}?task=${encodeURIComponent(id)}` : '#/tasks') },
};

export default function ContactPage({ id }) {
  return (
    <RequireServer title="Contact">
      <Contact id={id} />
    </RequireServer>
  );
}

const StartRunModal = lazy(() => import('./RecipesPage.jsx').then((m) => ({ default: m.StartRunModal })));

const RUN_TONE = {
  running: 'accent',
  waiting: 'warning',
  awaiting_approval: 'warning',
  paused: 'neutral',
  completed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'danger',
};

function RecipeRow({ item, busy, onRun, onRemove }) {
  const { recipe, run } = item;
  const oneShot = recipe?.is_one_shot || run?.one_shot;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0">
        <a href={run ? `#/recipes/runs/${encodeURIComponent(run.id)}` : `#/recipes/${encodeURIComponent(recipe.id)}`} className="block truncate font-medium text-brand hover:underline">
          {recipe?.name || run?.recipe_name || run?.recipe_slug || 'Recipe run'}
        </a>
        <span className="text-xs text-muted">
          {[run?.dry_run && 'Dry run', oneShot ? 'One shot' : !run && 'Attached recipe', run?.started_at && dayMonth(run.started_at.slice(0, 10))].filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        {run
          ? <Tag tone={RUN_TONE[run.status] || 'neutral'}>{String(run.status || 'running').replace(/_/g, ' ')}</Tag>
          : <Tag tone={recipe.enabled ? 'accent' : 'neutral'}>{!recipe.enabled ? 'Paused' : oneShot ? 'Not run yet' : 'Attached'}</Tag>}
        {onRun && <Button size="sm" variant="ghost" onClick={onRun}>Run</Button>}
        {onRemove && <Button size="sm" variant="ghost" disabled={busy} onClick={onRemove} aria-label={`Remove from ${recipe?.name || run?.recipe_name || 'recipe'}`}>Remove</Button>}
      </div>
    </li>
  );
}

function ActiveRecipesCard({ contact, companyLabel }) {
  const session = useSession();
  const [attachOpen, setAttachOpen] = useState(false);
  const [selectedRecipeId, setSelectedRecipeId] = useState(null);

  const recipesData = useLoad(async () => {
    const runsPromise = api.get('/api/recipes/runs', { record_type: 'contact', record_id: contact.id })
      .catch(() => api.get('/api/runs', { recordType: 'contact', recordId: contact.id, limit: 20 }))
      .catch(() => []);
    const attachedPromise = api.get('/api/recipes', { attached_record_type: 'contact', attached_record_id: contact.id })
      .catch(() => []);
    const [runsRaw, attachedRaw] = await Promise.all([runsPromise, attachedPromise]);
    const runs = (Array.isArray(runsRaw) ? runsRaw : []).filter(
      (r) => r.record_id === contact.id || r.inputs?.recordId === contact.id || r.inputs?.contactId === contact.id,
    );
    const attached = (Array.isArray(attachedRaw) ? attachedRaw : []).filter(
      (r) => r.attached_record_type === 'contact' && r.attached_record_id === contact.id,
    );
    return { runs, attached };
  }, `contact-recipes:${contact.id}`);

  const { active, complete } = contactRecipes(recipesData.data?.attached, recipesData.data?.runs);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const canEdit = session.isOwner && !contact.deleted_at;
  // Takes this contact off a recipe: anything it still has running for them stops, and the recipe itself stays.
  const remove = async ({ recipe, runs = [] }) => {
    const live = runs.filter((r) => !FINISHED_RUN.has(r.status));
    const name = recipe?.name || runs[0]?.recipe_name || 'this recipe';
    if (!(await confirmDialog({
      title: 'Remove from recipe',
      message: `Remove ${contact.name} from “${name}”?${live.length ? ' The run in progress stops.' : ''} The recipe itself is kept.`,
      confirmLabel: 'Remove',
    }))) return;
    setBusy(true);
    setError(null);
    try {
      for (const r of live) await api.post(`/api/runs/${encodeURIComponent(r.id)}/cancel`);
      if (recipe) await api.patch(`/api/recipes/${encodeURIComponent(recipe.id)}`, { attached_record_type: null, attached_record_id: null });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      recipesData.reload();
    }
  };
  const prefilledRecord = { ...contact, company: companyLabel || contact.company || '' };
  const initialInputs = {
    recordType: 'contact',
    recordId: contact.id,
    contactId: contact.id,
    name: contact.name || '',
    email: contact.email || '',
    phone: contact.phone || '',
    company: companyLabel || contact.company || '',
    notes: contact.notes || '',
  };

  return (
    <>
      <Card
        title="Active recipes"
        actions={!contact.deleted_at && (
          <Button size="sm" onClick={() => { setSelectedRecipeId(null); setAttachOpen(true); }}>
            + Attach recipe
          </Button>
        )}
      >
        <ErrorNotice error={error} />
        {recipesData.loading ? (
          <Loading />
        ) : (
          <>
            {active.length === 0 ? (
              <p className="text-sm text-muted">{complete.length ? 'Nothing running.' : 'No recipes attached to this contact yet.'}</p>
            ) : (
              <ul className="divide-y divide-line">
                {active.map((item) => (
                  <RecipeRow key={item.key} item={item} busy={busy}
                    onRun={!contact.deleted_at && item.recipe && !item.run ? () => { setSelectedRecipeId(item.recipe.id); setAttachOpen(true); } : null}
                    onRemove={canEdit ? () => remove(item) : null} />
                ))}
              </ul>
            )}
            {complete.length > 0 && (
              <details className="mt-2 border-t border-line pt-2">
                <summary className="cursor-pointer text-xs font-semibold text-muted hover:text-ink">Complete recipes ({complete.length})</summary>
                <ul className="mt-1 divide-y divide-line">
                  {complete.map((item) => (
                    <RecipeRow key={item.key} item={item} />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </Card>
      {attachOpen && (
        <Suspense fallback={<Card><Loading /></Card>}>
          <StartRunModal
            key={`${contact.id}:${selectedRecipeId || 'pick'}`}
            recipeId={selectedRecipeId || undefined}
            record={prefilledRecord}
            initialInputs={initialInputs}
            onClose={() => { setAttachOpen(false); setSelectedRecipeId(null); }}
            onStarted={() => { setAttachOpen(false); setSelectedRecipeId(null); recipesData.reload(); }}
          />
        </Suspense>
      )}
    </>
  );
}

function Contact({ id }) {
  const [compose,setCompose]=useState(false);
  const session = useSession();
  const contact = useLoad(() => api.get(`/api/contacts/${id}`), id);
  const companyId = contact.data?.company_id;
  const legacyCompany = !companyId && contact.data?.company?.trim();
  const companies = useLoad(async () => {
    if (companyId) return [await api.get('/api/companies/'+companyId)];
    if (legacyCompany) return api.get('/api/companies', {sort:'name', limit:5000});
    return [];
  }, JSON.stringify([companyId, legacyCompany]));
  const defs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const links = useLoad(() => api.get('/api/record-links', { contact_id: id }), id);

  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [allFields, setAllFields] = useState(false);
  const [recipeModal, setRecipeModal] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [companyToast, setCompanyToast] = useState('');
  const followUrl = `/api/email/follow/${id}`;
  const followList = useLoad(() => (session.isOwner ? api.get(followUrl).catch(() => []) : Promise.resolve([])), `follow:${id}:${session.isOwner}`);
  useEffect(() => {
    try {
      const msg = sessionStorage.getItem('nectaros:contact-toast');
      if (msg) {
        sessionStorage.removeItem('nectaros:contact-toast');
        setCompanyToast(msg);
      }
    } catch { /* ignore */ }
  }, [id]);
  const canWrite = session.isOwner || session.me?.write?.length > 0;

  if (contact.loading) return <Loading />;
  if (contact.error) return <ErrorNotice error={contact.error} />;
  const c = contact.data;
  const linkedCompany = resolveCompany(c, companies.data || []);
  const companyLabel = linkedCompany?.name || c.company;
  const removeLink = async (l) => {
    await api.del(`/api/record-links/${l.id}`);
    links.reload();
  };
  const act = async (fn) => {
    setBusy(true);
    setErr(null);
    try { await fn(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!(await confirmDialog({
      title: 'Delete contact',
      message: `Delete ${c.name}? It goes to the Contacts archive and can be restored for 90 days.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    act(async () => { await api.del(`/api/contacts/${c.id}`); navigate('/contacts'); });
  };
  const followRows = Array.isArray(followList.data) ? followList.data : [];
  const primaryFollow = followRows.find((r) => r.address?.toLowerCase() === c.email?.toLowerCase()) || followRows[0] || null;
  const isFollowingEmail = Boolean(primaryFollow?.follow);
  const toggleFollow = async () => {
    if (followBusy || !primaryFollow) return;
    setFollowBusy(true);
    setErr(null);
    try {
      const next = await api.put(followUrl, { address: primaryFollow.address, follow: !isFollowingEmail });
      followList.setData(next);
    } catch (e) {
      setErr(e);
    } finally {
      setFollowBusy(false);
    }
  };
  const canEmail=session.isOwner && c.email && !c.deleted_at;
  const mailLink=canEmail ? <button className="text-brand underline" onClick={()=>setCompose(true)}>{c.email}</button> : c.email;
  const editCore=canWrite && !c.deleted_at ? ()=>setEditing(true) : null;
  const quick = [
    { label: 'Email', icon: '✉', onClick: canEmail ? ()=>setCompose(true) : null },
    { label: 'Call', icon: '☎', href: c.phone && !c.do_not_call ? `tel:${c.phone}` : null },
    { label: 'Log', icon: '✎', onClick: () => document.getElementById('contact-timeline')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'Link', icon: '⧉', onClick: () => setLinking(true), hide: !canWrite },
    {
      label: 'Follow',
      icon: '★',
      active: isFollowingEmail,
      title: isFollowingEmail ? `Following emails from ${primaryFollow?.address || c.email} (click to unfollow)` : `Follow emails from ${primaryFollow?.address || c.email}`,
      onClick: primaryFollow && !followBusy ? toggleFollow : null,
      hide: !canEmail,
    },
  ].filter((q) => !q.hide);
  const toggleDnc = () => {
    if (busy || !canWrite || c.deleted_at) return;
    act(async () => {
      await api.patch(`/api/contacts/${c.id}`, { do_not_call: !c.do_not_call });
      contact.reload();
    });
  };
  const recipeInitialInputs = {
    recordType: 'contact',
    recordId: c.id,
    contactId: c.id,
    name: c.name || '',
    email: c.email || '',
    phone: c.phone || '',
    company: companyLabel || c.company || '',
    notes: c.notes || '',
  };
  // HubSpot-style record: profile and properties left, activity in the middle, associations right.
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <a href="#/contacts" className="text-sm font-medium text-brand hover:underline">‹ Contacts</a>
        {canWrite && !c.deleted_at && (
          <ActionsMenu items={[
            { label: 'Edit details', onClick: () => setEditing(true) },
            { label: 'Edit custom fields', onClick: () => setAllFields(true) },
            ...(session.isOwner ? [
              'divider',
              { label: 'Add recipe (attach existing)', onClick: () => setRecipeModal(true) },

              { label: 'New one-shot', onClick: () => navigate(`/recipes/new?once=contact&target=${encodeURIComponent(c.id)}`) },
              'divider',
            ] : []),
            { label: c.core_team ? 'Remove from core team' : 'Add to core team', onClick: () => act(async () => { await api.patch(`/api/contacts/${c.id}`, { core_team: !c.core_team }); contact.reload(); }) },
            { label: c.do_not_call ? 'Allow calls (remove DNC)' : 'Mark Do not call', onClick: toggleDnc },
            { label: 'Link to a record', onClick: () => setLinking(true) },
            'divider',
            { label: 'Delete', danger: true, onClick: remove },
          ]} />
        )}
      </div>
      <ErrorNotice error={err} />
      {compose && <ContactEmail contact={c} close={()=>setCompose(false)}/>}
      {recipeModal && (
        <Suspense fallback={<Card><Loading /></Card>}>
          <StartRunModal
            key={`menu:${c.id}`}
            record={{ ...c, company: companyLabel || c.company || '' }}
            recordType="contact"
            initialInputs={recipeInitialInputs}
            onClose={() => setRecipeModal(false)}
          />
        </Suspense>
      )}
      {companyToast && (
        <div className="mb-3">
          <Notice tone="success">
            <div className="flex items-center justify-between gap-2">
              <span>{companyToast}</span>
              <button type="button" onClick={() => setCompanyToast('')} aria-label="Dismiss" className="text-xs font-semibold opacity-70 hover:opacity-100">✕</button>
            </div>
          </Notice>
        </div>
      )}
      {c.deleted_at && (
        <div className="mb-4"><Notice tone="warning">
          This contact was deleted on {dayMonth(c.deleted_at.slice(0, 10))} and is in the archive.
          {canWrite && <button type="button" disabled={busy} className="ml-2 font-medium underline" onClick={() => act(async () => { await api.post(`/api/contacts/${c.id}/restore`); contact.reload(); })}>Restore</button>}
        </Notice></div>
      )}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_300px]">
        <div className="space-y-4">
          <section className="rounded-lg border border-line bg-white p-3 sm:p-4 text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-xl font-bold text-brand">{initials(c.name)}</span>
            <h1 className="mt-3 flex flex-wrap items-center justify-center gap-1.5 font-display text-xl font-bold text-ink">
              <span>{c.name}</span>
              {c.core_team && <span title="Core team">★</span>}
              {c.do_not_call && <Tag tone="danger" title="Do not call (hard block)">DNC</Tag>}
            </h1>
            <p className="text-sm text-muted">
              {c.kind}
              {c.kind && companyLabel ? ' · ' : ''}
              {companyLabel && (linkedCompany?.id
                ? <a href={companyHref(linkedCompany)} className="text-brand hover:underline">{companyLabel}</a>
                : companyLabel)}
            </p>
            {c.email && <p className="mt-1 truncate text-sm">{mailLink}</p>}
            <div className="mt-4 flex flex-wrap justify-center gap-2.5">
              {quick.map((q) => {
                const circleCls = q.active
                  ? 'border-brand/40 bg-brand-soft text-brand'
                  : q.label === 'Follow'
                    ? 'border-line bg-paper text-muted group-hover:border-brand group-hover:text-brand'
                    : 'border-line bg-paper text-ink group-hover:border-brand group-hover:text-brand';
                const inner = (
                  <>
                    <span className={`flex h-9 w-9 items-center justify-center rounded-full border text-base transition ${circleCls}`} aria-hidden="true">
                      {q.icon}
                    </span>
                    <span className={`mt-1 text-[11px] ${q.active ? 'font-semibold text-brand' : 'text-muted'}`}>{q.label}</span>
                  </>
                );
                return q.href || q.onClick ? (
                  q.href ? <a key={q.label} href={q.href} title={q.title} className="group flex flex-col items-center">{inner}</a>
                    : <button key={q.label} type="button" onClick={q.onClick} title={q.title} aria-pressed={q.label === 'Follow' ? Boolean(q.active) : undefined} className="group flex flex-col items-center">{inner}</button>
                ) : <span key={q.label} className="flex flex-col items-center opacity-40" title={q.title || (q.label === 'Call' && c.do_not_call ? 'Do not call' : `No ${q.label === 'Email' ? 'email' : 'phone'}`)}>{inner}</span>;
              })}
            </div>
          </section>
          <Card title="About this contact">
            <ContactField edit={editCore} label="Company" value={companyLabel ? (linkedCompany?.id ? <a className="text-brand underline" href={companyHref(linkedCompany)}>{companyLabel}</a> : companyLabel) : '—'} />
            <ContactField edit={editCore} label="Email" value={c.email ? mailLink : '—'} />
            <ContactField edit={editCore} label="Phone" value={c.do_not_call ? c.phone || '—' : c.phone ? <a className="text-brand underline" href={`tel:${c.phone}`}>{c.phone}</a> : '—'} />
            <ContactField edit={editCore} label="Preferred channel" value={PREFERRED_CHANNEL_LABELS[c.preferred_channel] || 'No preference'} />
            <ContactField edit={editCore}
              label="Do not call"
              value={c.do_not_call ? <Tag tone="danger" title="Do not call (hard block)">DNC</Tag> : 'Allowed'}
            />

            <ContactField edit={editCore} label="Trades" value={c.trades?.length ? <span className="flex flex-wrap justify-end gap-1">{c.trades.map((t) => <Tag key={t} tone="warning">{t}</Tag>)}</span> : '—'} />
            <ContactField edit={editCore} label="Tags" value={c.tags?.length ? <span className="flex flex-wrap justify-end gap-1">{c.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—'} />
            {(defs.data || []).filter((d) => !d.archived && d.starred).map((d) => <ContactField edit={editCore && (()=>setAllFields(true))} key={d.key} label={d.label} value={formatCustom(d, c.custom?.[d.key])} />)}
            <ContactField edit={editCore} label="Follow up" value={c.next_follow_up_on ? `On ${dayMonth(c.next_follow_up_on)}` : c.follow_up_days ? `Every ${c.follow_up_days} days` : 'Cadence for the type'} />
            <Row label="Added" value={dayMonth(c.created_at?.slice(0, 10))} />
            <button type="button" onClick={() => setAllFields(true)} className="mt-3 text-sm font-medium text-brand hover:underline">View all properties</button>
          </Card>
        </div>
        <div className="space-y-4" id="contact-timeline">
          <Timeline contactId={c.id} canWrite={canWrite} kinds={lists.data?.activity_kinds} onLogged={contact.reload} />
        </div>
        <div className="space-y-4 lg:col-start-2 xl:col-start-3">
          <Card title="Works on" actions={canWrite && <Button size="sm" onClick={() => setLinking(true)}>+ Add</Button>}>
            <ErrorNotice error={links.error} />
            {(links.data || []).length === 0 ? <p className="text-sm text-muted">Not linked to anything yet.</p> : (
              <ul className="divide-y divide-line">
                {links.data.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <Tag>{LINKABLE[l.record_type]?.label ?? l.record_type}</Tag>
                    <LinkedName link={l} />
                    {l.role && <span className="text-muted">as {l.role}</span>}
                    {canWrite && <button type="button" onClick={() => removeLink(l)} className="ml-auto text-xs text-muted underline">Remove</button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {session.isOwner && <ActiveRecipesCard contact={c} companyLabel={companyLabel} />}
          <AttachmentsPanel recordType="contact" recordId={c.id} canWrite={canWrite} title="Attachments" compact />
          {session.isOwner && (
            <Card title="Activity">
              <ActivityList key={id} type="contact" id={id}/>
            </Card>
          )}
        </div>
      </div>
      {editing && (
        <ContactModal
          contact={c}
          lists={lists.data}
          defs={(defs.data || []).filter((d) => !d.archived)}
          companies={legacyCompany && companies.data ? companies.data : undefined}
          onClose={() => setEditing(false)}
          onSaved={(_saved, meta) => {
            setEditing(false);
            if (meta?.createdCompany) setCompanyToast(`Created company '${meta.createdCompany.name}'`);
            contact.reload();
            companies.reload();
          }}
        />
      )}
      {allFields && <AllFieldsModal contact={c} canWrite={canWrite && !c.deleted_at} onEdit={()=>{setAllFields(false);setEditing(true);}} onClose={() => { setAllFields(false); defs.reload(); }} onSaved={() => { contact.reload(); defs.reload(); }} />}
      {linking && <LinkModal contactId={c.id} onClose={() => setLinking(false)} onSaved={() => { setLinking(false); links.reload(); }} />}
    </>
  );
}

function LinkedName({ link }) {
  const def = LINKABLE[link.record_type];
  const rec = useLoad(() => (def ? api.get(`/api/${def.path}/${link.record_id}`) : Promise.resolve(null)), link.record_id);
  const name = rec.data ? (def.name ? def.name(rec.data) : rec.data.name) : rec.error ? '(no access)' : '…';
  return def ? <span className="inline-flex items-center gap-2"><a className="font-medium text-brand hover:underline" href={def.href(link.record_id, rec.data)}>{name}</a>
    {link.record_type==='property' && <PropertyEdit property={rec.data} onSaved={rec.reload}/>}</span> : <span>{link.record_id}</span>;
}

function LinkModal({ contactId, onClose, onSaved }) {
  const { isOwner } = useSession();
  const [type, setType] = useState('property');
  const def = LINKABLE[type];
  const options = useLoad(() => api.get(`/api/${def.path}`, { limit: 1000 }), type);
  const [recordId, setRecordId] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api.post('/api/record-links', { contact_id: contactId, record_type: type, record_id: recordId, role: role || null });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open title="Link to a record" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!recordId} onClick={save}>Link</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error || options.error} />
        <Select label="Type" value={type} onChange={(v) => { setType(v); setRecordId(''); }} options={Object.entries(LINKABLE).filter(([key, v]) => v.pickable !== false && (key !== 'deal' || isOwner)).map(([k, v]) => ({ value: k, label: v.label }))} />
        <Select label={def.label} value={recordId} onChange={setRecordId}
          options={[{ value: '', label: 'Choose…' }, ...(options.data || []).map((r) => ({ value: r.id, label: def.name ? def.name(r) : r.name }))]} />
        <Select label="Role" value={role} onChange={setRole}
          options={[{ value: '', label: '—' }, ...['Selling agent', 'Letting agent', 'Builder', 'Electrician', 'Plumber', 'Gas Safe engineer', 'Solicitor', 'Broker', 'Surveyor', 'Accountant', 'Vendor', 'JV partner'].map((r) => ({ value: r, label: r }))]} />
      </div>
    </Modal>
  );
}

const KIND_ICON = { call: '☎', email: '✉', meeting: '◎', viewing: '⌂', offer: '£', message: '✎', note: '•' };

/** Calls, emails, meetings, viewings and notes, newest first, with a quick log form. */
function Timeline({ contactId, canWrite, kinds, onLogged }) {
  const list = useLoad(() => api.get('/api/contact-activities', { contact_id: contactId, sort: 'happened_at', dir: 'desc', limit: 100 }), contactId);
  const [form, setForm] = useState({ kind: 'call', summary: '', direction: 'out', next: '' });
  const [error, setError] = useState(null);
  const log = async () => {
    if (!form.summary.trim()) return;
    setError(null);
    try {
      await api.post('/api/contact-activities', { contact_id: contactId, kind: form.kind, summary: form.summary.trim(), direction: ['note'].includes(form.kind) ? null : form.direction });
      // Logging a contact clears a one-off follow-up date unless a new one is given.
      await api.patch(`/api/contacts/${contactId}`, { next_follow_up_on: form.next || null });
      setForm((f) => ({ ...f, summary: '', next: '' }));
      list.reload();
      onLogged?.();
    } catch (e) {
      setError(e);
    }
  };
  const remove = async (a) => {
    await api.del(`/api/contact-activities/${a.id}`);
    list.reload();
  };
  return (
    <Card title="Timeline">
      {canWrite && (
        <div className="mb-4 space-y-2 rounded-lg bg-paper p-3">
          <ErrorNotice error={error} />
          <div className="flex flex-wrap gap-2">
            <select aria-label="Kind" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {(kinds || Object.keys(KIND_ICON)).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
            </select>
            {form.kind !== 'note' && (
              <select aria-label="Direction" className="h-9 rounded-lg border border-line bg-white px-2 text-sm" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}>
                <option value="out">I contacted them</option>
                <option value="in">They contacted me</option>
              </select>
            )}
            <label className="flex items-center gap-1 text-xs text-muted">Next follow-up
              <input type="date" className="h-9 rounded-lg border border-line bg-white px-2 text-sm text-ink" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
            </label>
          </div>
          <div className="flex gap-2">
            <input aria-label="What happened" placeholder="What happened?" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-white px-3 text-sm" value={form.summary}
              onChange={(e) => setForm({ ...form, summary: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && log()} />
            <Button variant="primary" onClick={log} disabled={!form.summary.trim()}>Log</Button>
          </div>
        </div>
      )}
      <ErrorNotice error={list.error} onRetry={list.reload} />
      {(list.data || []).length === 0 ? <p className="text-sm text-muted">Nothing logged yet.</p> : (
        <ol className="space-y-3">
          {list.data.map((a) => (
            <li key={a.id} className="flex gap-3 text-sm">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand" aria-hidden="true">{KIND_ICON[a.kind] || '•'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{a.kind[0].toUpperCase() + a.kind.slice(1)}{a.direction === 'in' ? ', from them' : a.direction === 'out' ? ', by me' : ''}</span>
                  <span className="text-xs text-muted">{new Date(a.happened_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  {canWrite && <button type="button" className="ml-auto text-xs text-muted underline" onClick={() => remove(a)}>Remove</button>}
                </div>
                <p className="whitespace-pre-wrap text-ink">{a.summary}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function ContactEmail({contact,close}) {
  const settings=useLoad(()=>api.get('/api/email/settings').then(s=>(s.accounts || []).map(a=>a.address)),'sender-addresses');
  const addresses=contact.email.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]+/g) || [];
  const [to,setTo]=useState(addresses[0]);
  const [from,setFrom]=useState('');
  const [subject,setSubject]=useState('');
  const [body,setBody]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const [sent,setSent]=useState(false);
  const mailbox=(from || settings.data?.[0] || '').trim().toLowerCase();
  async function submit(draft) {
    setBusy(true);setError(null);
    try {
      if(draft) {
        const r=await api.post('/api/recipes/email-template',{topic:[subject,body].join('\n')});
        setSubject(r.subject.replaceAll('{{name}}',contact.name));
        setBody(r.body.replaceAll('{{name}}',contact.name));
      } else {
        await api.post('/api/email/compose',{mailbox,to,contactId:contact.id,subject,body});
        setSent(true);
      }
    } catch(e){setError(e);} finally {setBusy(false);}
  }
  return <Modal open title={'Email '+contact.name} onClose={close} footer={sent ? <Button onClick={close}>Close</Button> : <>
    <Button disabled={busy || !(subject || body).trim()} onClick={()=>submit(true)}>Help me draft</Button>
    <Button variant="primary" disabled={busy || !to || !mailbox || !subject.trim() || !body.trim() || /\{\{/.test(subject+body)} onClick={()=>submit(false)}>Approve and send</Button>
  </>}>
    {sent ? <Notice tone="success">Queued for delivery from {mailbox}.</Notice> : <div className="space-y-3">
      <ErrorNotice error={error || settings.error}/>
      {error && <a href="#/settings/ai" className="text-sm underline">AI settings</a>}
      <Select label="From" value={mailbox} onChange={setFrom} options={(settings.data || []).map(a=>({value:a.trim().toLowerCase(),label:a}))}/>
      {!mailbox && <a href="#/settings/email" className="text-sm underline">Add your email accounts in Settings › Email</a>}
      <Select label="To" value={to} onChange={setTo} options={addresses.map(a=>({value:a,label:a}))}/>
      <input aria-label="Subject" className="w-full rounded border border-line p-2" placeholder="Subject" value={subject} onChange={e=>setSubject(e.target.value)}/>
      <textarea aria-label="Message" className="w-full rounded border border-line p-2" rows={9} placeholder="Write your message or give AI a topic" value={body} onChange={e=>setBody(e.target.value)}/>
    </div>}
  </Modal>;
}

function ContactField({edit,label,...rest}) {
  return <div className="group flex items-center gap-2 border-t border-line/80">
    <div className="min-w-0 flex-1"><Row label={label} {...rest}/></div>
    {edit && <button aria-label={'Edit '+label} className="text-xs text-brand hover:underline sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100" onClick={edit}>Edit</button>}
  </div>;
}
