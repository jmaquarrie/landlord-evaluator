import SourceEmails from '../components/SourceEmails.jsx';
import WhatsappContactCard from '../components/WhatsappContactCard.jsx';
import FieldHistory from '../components/FieldHistory.jsx';
import { startCall } from '../components/DirectCall.jsx';
import ComposeEmail from '../components/ComposeEmail.jsx';
import ContactTimeline from '../components/ContactTimeline.jsx';
import { PropertyEdit } from './PropertyPage.jsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button, Card, Notice, Row, Select, Tag, IconButton, TextButton, Glyph } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { FINISHED_RUN, contactRecipes } from '../../lib/contactRecipes.js';
import { runState } from '../../lib/runWords.js';
import { CONTACT_TABS, findSection, tabsFor } from '../../lib/pageSections.js';
import { useSession } from '../session.jsx';
import RecordPage, { Details, InlineRow } from '../components/RecordPage.jsx';
import RecordSummary from '../components/RecordSummary.jsx';
import QuickNote from '../components/QuickNote.jsx';
import RecordCalls from '../components/RecordCalls.jsx';
import RecordEmails from '../components/RecordEmails.jsx';
import { ownerName } from '../components/RecordOwner.jsx';
import { ActionsMenu, AttachmentsPanel, ErrorNotice, RecordError, Loading, RequireServer, SkeletonDetail, formatCustom, useFieldDefs } from '../components.jsx';
import { navigate, useNewLink } from '../../router.js';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { dayMonth } from '../format.js';
import { ContactModal, KindTag, companyHref, resolveCompany } from './ContactsPage.jsx';
import { AllFieldsModal } from './ContactFields.jsx';
import FormModal from '../components/FormModal.jsx';

const PREFERRED_CHANNEL_LABELS = { email: 'Email', sms: 'Text message', call: 'Phone call' };

// Records a contact can be linked to, and how to list them.
const LINKABLE = {
  property: { path: 'properties', label: 'Property', href: (id) => `#/property/${id}` },
  project: { path: 'projects', label: 'Project', href: (id) => `#/project/${id}` },
  deal: { path: 'deals', label: 'Deal', href: (id) => `#/deal/${id}`, name: (r) => r.data?.address || r.data?.title || r.id },
  entity: { path: 'entities', label: 'Entity', href: (id) => `#/entity/${id}` },
  task: { path: 'tasks', label: 'Task', pickable: false, href: (id, r) => (r?.project_id ? `#/project/${r.project_id}?task=${encodeURIComponent(id)}` : '#/tasks') },
};

const LINK_AREA = { property: 'properties', project: 'work', deal: 'deals', entity: 'owners' };

export default function ContactPage({ id, tab }) {
  return (
    <RequireServer title="Contact">
      <Contact id={id} address={tab} />
    </RequireServer>
  );
}

const EnrolRecords = lazy(() => import('../components/EnrolRecords.jsx'));
const AiCallModal = lazy(() => import('../components/AiCallModal.jsx'));
const StartRunModal = lazy(() => import('../components/StartRunModal.jsx'));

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
        <a href={run ? `#/recipes/runs/${encodeURIComponent(run.id)}` : `#/recipes/${encodeURIComponent(recipe.id)}`} className="block truncate font-medium text-ink hover:underline">
          {recipe?.name || run?.recipe_name || run?.recipe_slug || 'Recipe run'}
        </a>
        <span className="text-xs text-muted">
          {[run?.dry_run && 'Test', oneShot ? 'One-shot' : !run && 'Attached recipe', run?.started_at && dayMonth(run.started_at.slice(0, 10))].filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        {run
          ? <Tag tone={RUN_TONE[run.status] || 'neutral'}>{runState(run.status)}</Tag>
          : <Tag tone={recipe.enabled ? 'accent' : 'neutral'}>{!recipe.enabled ? 'Paused' : oneShot ? 'Not run yet' : 'Attached'}</Tag>}
        {onRun && <Button onClick={onRun}>Run</Button>}
        {onRemove && <Button disabled={busy} onClick={onRemove} aria-label={`Remove from ${recipe?.name || run?.recipe_name || 'recipe'}`}>Remove</Button>}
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
      title: `Remove ${contact.name} from “${name}”?`,
      message: `${live.length ? 'The run in progress stops. ' : ''}The recipe itself is kept.`,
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
        title="Active recipes and one-shots"
        actions={!contact.deleted_at && (
          <Button onClick={() => { setSelectedRecipeId(null); setAttachOpen(true); }}>
            Attach recipe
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
                <summary className="text-xs">Complete recipes ({complete.length})</summary>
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

function Contact({ id, address }) {
  const [compose,setCompose]=useState(false);
  useNewLink('email', ()=>setCompose(true));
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
  const [enrolling, setEnrolling] = useState(false);
  const [aiCall, setAiCall] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [companyToast, setCompanyToast] = useState('');
  const mail = session.isOwner && session.can('email');
  const calls = session.isOwner && session.can('calls');
  const recipes = session.isOwner && session.can('recipes');
  const followUrl = `/api/email/follow/${id}`;
  const followList = useLoad(() => (mail ? api.get(followUrl).catch(() => []) : Promise.resolve([])), `follow:${id}:${mail}`);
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

  if (contact.loading) return <SkeletonDetail />;
  if (contact.error) return <RecordError error={contact.error} name="Contact" onRetry={contact.reload} back={{ label: 'contacts', href: '#/contacts' }} />;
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
      title: `Delete ${c.name}?`,
      message: 'You can bring them back from the Contacts archive for 90 days.',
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
  const canEmail=mail && c.email && !c.deleted_at;
  const mailLink=canEmail ? <TextButton tone="inherit" onClick={()=>setCompose(true)}>{c.email}</TextButton> : c.email;
  const editCore=canWrite && !c.deleted_at ? ()=>setEditing(true) : null;
  const history = (field, def) => ({ contactId: c.id, field, def, canWrite: !!editCore, onRestored: contact.reload });
  const canCall = c.phone && !c.do_not_call;
  const callHref = !calls && canCall ? `tel:${c.phone}` : undefined;
  const noCall = c.do_not_call ? 'Do not call' : c.phone ? 'Call' : 'No phone number';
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
  const tabs = tabsFor(CONTACT_TABS, session).map((t) => (t.id === 'linked' ? { ...t, count: links.data?.length } : t));
  const { tab } = findSection(tabs, address);
  const plain = 'text-ink underline decoration-edge underline-offset-2';
  const saveContactField = async (patch) => {
    await api.patch(`/api/contacts/${c.id}`, patch);
    contact.reload();
    toastSaved('Contact updated');
  };
  const channelOptions = [
    { value: '', label: 'No preference' },
    { value: 'email', label: 'Email' },
    { value: 'sms', label: 'Text message' },
    { value: 'call', label: 'Phone call' },
  ];
  const facts = [
    <ContactField key="company" edit={editCore} history={history('company')} label="Company" value={companyLabel ? (linkedCompany?.id ? <a className={plain} href={companyHref(linkedCompany)}>{companyLabel}</a> : companyLabel) : '—'} />,
    <InlineRow key="email" label="Email" field="email" type="email" value={c.email || ''} display={c.email ? mailLink : '—'} canEdit={!!editCore} onSave={saveContactField} />,
    <InlineRow key="phone" label="Phone" field="phone" type="tel" value={c.phone || ''} display={c.do_not_call ? c.phone || '—' : c.phone ? <a className={plain} href={`tel:${c.phone}`}>{c.phone}</a> : '—'} canEdit={!!editCore} onSave={saveContactField} />,
    <InlineRow key="channel" label="Preferred way" field="preferred_channel" type="select" options={channelOptions} value={c.preferred_channel || ''} display={PREFERRED_CHANNEL_LABELS[c.preferred_channel] || 'No preference'} canEdit={!!editCore} onSave={saveContactField} />,
    <ContactField key="dnc" edit={editCore} history={history('do_not_call')} label="Do not call" value={c.do_not_call ? <Tag tone="danger" title="Do not call (hard block)">DNC</Tag> : 'Allowed'} />,
    <ContactField key="trades" edit={editCore} history={history('trades')} label="Trades" value={c.trades?.length ? <span className="flex flex-wrap justify-end gap-1">{c.trades.map((t) => <Tag key={t} soft tone="warning">{t}</Tag>)}</span> : '—'} />,
    <ContactField key="tags" edit={editCore} history={history('tags')} label="Tags" value={c.tags?.length ? <span className="flex flex-wrap justify-end gap-1">{c.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—'} />,
    ...(defs.data || []).filter((d) => !d.archived && d.starred).map((d) => <ContactField edit={editCore && (() => setAllFields(true))} history={history(`custom.${d.key}`, d)} key={d.key} label={d.label} value={formatCustom(d, c.custom?.[d.key])} />),
    <InlineRow key="follow" label="Follow up" field="next_follow_up_on" type="date" value={c.next_follow_up_on || ''} display={c.next_follow_up_on ? `On ${dayMonth(c.next_follow_up_on)}` : c.follow_up_days ? `Every ${c.follow_up_days} days` : 'Cadence for the type'} canEdit={!!editCore} onSave={saveContactField} />,
    <ContactField key="owner" edit={editCore} label="Record owner" value={ownerName(session, c.owner_user_id) || '—'} />,
    <Row key="added" label="Added" value={dayMonth(c.created_at?.slice(0, 10))} />,
  ];
  if(c.deleted_at) return <><ErrorNotice error={err}/>
      {c.deleted_at && (
        <Notice tone="warning">
          {c.name} was archived on {dayMonth(c.deleted_at.slice(0, 10))}.
          {canWrite && <TextButton tone="inherit" disabled={busy} className="ml-2" onClick={() => act(async () => { await api.post(`/api/contacts/${c.id}/restore`); contact.reload(); })}>Restore</TextButton>}
        </Notice>
      )}
  </>;
  return (
    <RecordPage name={c.name} avatar tabs={tabs} active={tab.id} onTab={(t) => navigate(`/contact/${c.id}/${t}`)}
      subtitle={companyLabel && (linkedCompany?.id ? <a href={companyHref(linkedCompany)} className="hover:underline">{companyLabel}</a> : companyLabel)}
      tags={<>
        {c.kind && <KindTag kind={c.kind} />}
        {c.core_team && <Tag title="Core team"><Glyph name="star" filled />Core team</Tag>}
        {c.do_not_call && <Tag tone="danger" title="Do not call (hard block)">DNC</Tag>}
      </>}
      actions={<>
        <Button disabled={!canEmail && (mail || !c.email)} title={c.email ? undefined : 'No email address'} href={!mail && c.email ? `mailto:${c.email}` : undefined} onClick={canEmail ? () => setCompose(true) : undefined}><Glyph name="mail" />Email</Button>
        <IconButton boxed icon="phone" label="Call" title={noCall} disabled={!canCall} href={callHref} onClick={calls && canCall ? () => startCall({ contactId: c.id, name: c.name, phone: c.phone, onEnded: contact.reload }) : undefined} />
        <QuickNote type="contact" record={c} canWrite={canWrite && !c.deleted_at} onSaved={contact.reload} />
        {canWrite && !c.deleted_at && (
          <ActionsMenu items={[
            { label: 'Edit details', onClick: () => setEditing(true) },
            { label: 'Edit custom fields', onClick: () => setAllFields(true) },
            ...(calls ? [{ label: 'Make AI call', icon: 'phone', disabled: !canCall, onClick: () => setAiCall(true) }] : []),
            ...(canEmail ? [{ label: isFollowingEmail ? 'Unfollow emails' : 'Follow emails', icon: 'star', disabled: !primaryFollow || followBusy, onClick: toggleFollow }] : []),
            { label: c.core_team ? 'Remove from core team' : 'Add to core team', onClick: () => act(async () => { await api.patch(`/api/contacts/${c.id}`, { core_team: !c.core_team }); contact.reload(); }) },
            { label: c.do_not_call ? 'Allow calls (remove DNC)' : 'Mark Do not call', onClick: toggleDnc },
            { label: 'Link to a record', onClick: () => setLinking(true) },
            ...(recipes ? [
              'divider',
              { label: 'Attach recipe', onClick: () => setRecipeModal(true) },
              { label: 'Enrol in a one-shot', onClick: () => chooseOneShot({ type: 'contact', id: c.id, name: c.name, record: c }) },
            ] : []),
            'divider',
            { label: 'Archive', onClick: async () => {
              if(await confirmDialog({title:'Archive '+c.name+'?',message:'Remove from active contacts and block contact actions until restored.',confirmLabel:'Archive'}))
                act(async()=>{await api.del('/api/contacts/'+c.id+'?archive=true');navigate('/contacts');});
            } },
            { label: 'Delete', danger: true, onClick: remove },
          ]} />
        )}
      </>}
      note={<SourceEmails type="contacts" id={c.id} />}
      details={<Details title="About this contact" rows={facts} action={<TextButton onClick={() => setAllFields(true)}>View all fields</TextButton>} />}>
      <ErrorNotice error={err} />
      {companyToast && (
        <Notice tone="success">
          <div className="flex items-center justify-between gap-2">
            <span>{companyToast}</span>
            <IconButton icon="close" label="Dismiss" onClick={() => setCompanyToast('')} />
          </div>
        </Notice>
      )}
      {tab.id === 'overview' && <>
        <RecordSummary type="contact" id={c.id} />
        <div className="max-w-4xl space-y-3 sm:space-y-4" id="contact-timeline">
          <ContactTimeline contact={c} canWrite={canWrite && !c.deleted_at} kinds={lists.data?.activity_kinds} onLogged={contact.reload} />
        </div>
      </>}
      {tab.id === 'linked' && (
        <Card title="Works on" actions={canWrite && <Button onClick={() => setLinking(true)}>Add</Button>}>
          <ErrorNotice error={links.error} />
          {(links.data || []).length === 0 ? <p className="text-sm text-muted">Not linked to anything yet.</p> : (
            <ul className="divide-y divide-line">
              {links.data.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Tag>{LINKABLE[l.record_type]?.label ?? l.record_type}</Tag>
                  <LinkedName link={l} />
                  {l.role && <span className="text-muted">as {l.role}</span>}
                  {canWrite && <TextButton tone="muted" onClick={() => removeLink(l)} className="ml-auto">Remove</TextButton>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {tab.id === 'recipes' && <ActiveRecipesCard contact={c} companyLabel={companyLabel} />}
      {tab.id === 'messages' && <div className="space-y-3 sm:space-y-4">
        {session.can('email') && <RecordEmails key={c.id} query={{ contact_id: c.id }} empty={`No emails with ${c.name} yet.`} />}
        {session.can('calls') && <RecordCalls key={c.id} query={{ contact_id: c.id }} empty={`No calls with ${c.name} yet.`} />}
        {mail && <WhatsappContactCard contact={c} />}
      </div>}
      {tab.id === 'files' && <AttachmentsPanel recordType="contact" recordId={c.id} canWrite={canWrite} title="Files" />}

      {compose && <ComposeEmail name={c.name} email={c.email} contactId={c.id} close={() => setCompose(false)} />}
      {enrolling && <Suspense fallback={null}><EnrolRecords recordType="contact" recordIds={[c.id]} onClose={() => setEnrolling(false)} /></Suspense>}
      {aiCall && <Suspense fallback={null}><AiCallModal start={{ contactId: c.id, name: c.name, phone: c.phone }} onClose={() => setAiCall(false)} onPlaced={() => { setAiCall(false); contact.reload(); }} /></Suspense>}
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
    </RecordPage>
  );
}

function LinkedName({ link }) {
  const def = LINKABLE[link.record_type];
  const rec = useLoad(() => (def ? api.get(`/api/${def.path}/${link.record_id}`) : Promise.resolve(null)), link.record_id);
  const name = rec.data ? (def.name ? def.name(rec.data) : rec.data.name) : rec.error ? '(no access)' : '…';
  return def ? <span className="inline-flex items-center gap-2"><a className="font-medium text-ink hover:underline" href={def.href(link.record_id, rec.data)}>{name}</a>
    {link.record_type==='property' && <PropertyEdit property={rec.data} onSaved={rec.reload}/>}</span> : <span>{link.record_id}</span>;
}

function LinkModal({ contactId, onClose, onSaved }) {
  const session = useSession();
  const kinds = Object.entries(LINKABLE).filter(([key, v]) => v.pickable !== false && (key !== 'deal' || session.isOwner) && session.can(LINK_AREA[key]));
  const [type, setType] = useState(kinds[0]?.[0] || 'property');
  const def = LINKABLE[type];
  const options = useLoad(() => api.get(`/api/${def.path}`, { limit: 1000 }), type);
  const [recordId, setRecordId] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api.post('/api/record-links', { contact_id: contactId, record_type: type, record_id: recordId, role: role || null });
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <FormModal title="Link to a record" onClose={onClose} save={save} error={error || options.error} needs={!recordId && `a ${def.label.toLowerCase()}`}>
        <Select label="Type" value={type} onChange={(v) => { setType(v); setRecordId(''); }} options={kinds.map(([k, v]) => ({ value: k, label: v.label }))} />
        <Select label={def.label} value={recordId} onChange={setRecordId}
          options={[{ value: '', label: 'Choose…' }, ...(options.data || []).map((r) => ({ value: r.id, label: def.name ? def.name(r) : r.name }))]} />
        <Select label="Role" value={role} onChange={setRole}
          options={[{ value: '', label: 'Not set' }, ...['Selling agent', 'Letting agent', 'Builder', 'Electrician', 'Plumber', 'Gas Safe engineer', 'Solicitor', 'Broker', 'Surveyor', 'Accountant', 'Vendor', 'JV partner'].map((r) => ({ value: r, label: r }))]} />
    </FormModal>
  );
}

function ContactField({edit,history,label,...rest}) {
  // The buttons cover the end of the value while you point at, tap or tab to it, so it has the full width (F-594).
  return <div className="group relative border-t border-line/80 !py-0.5">
    <Row label={label} {...rest}/>
    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-1 bg-surface pl-3 opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
      <FieldHistory {...history} label={label} className="!opacity-100" />
      {edit && <TextButton aria-label={'Edit '+label} onClick={edit}>Edit</TextButton>}
    </div>
  </div>;
}
