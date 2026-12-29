import SourceEmails from '../components/SourceEmails.jsx';
import { safeUrl } from '../../lib/safeUrl.js';
import {ActivityList} from '../components/Activity.jsx';
import RecordRecipe from '../components/RecordRecipe.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Notice, Row, Select, Tag, TextArea, TextButton, Glyph, Avatar, IconButton } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import {
  AttachmentsPanel,
  CustomFieldInputs,
  ErrorNotice, RecordError,
  Loading,
  RequireServer,
  SkeletonDetail,
  formatCustom,
  useFieldDefs,
} from '../components.jsx';
import { dayMonth } from '../format.js';
import { COMPANY_TABS, findSection, tabsFor } from '../../lib/pageSections.js';
import { useSession } from '../session.jsx';
import RecordPage, { Details, InlineRow } from '../components/RecordPage.jsx';
import { toastSaved } from '../toast.js';
import RecordSummary from '../components/RecordSummary.jsx';
import QuickNote from '../components/QuickNote.jsx';
import { ownerName } from '../components/RecordOwner.jsx';
import { CompanyModal, ContactModal, KindTag } from './ContactsPage.jsx';
import FormModal from '../components/FormModal.jsx';

export default function CompanyPage({ id, tab }) {
  return (
    <RequireServer title="Company">
      <Company id={id} address={tab} />
    </RequireServer>
  );
}

function Company({ id, address }) {
  const session = useSession();
  const company = useLoad(() => api.get(`/api/companies/${id}`), id);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 5000, fields: 'summary' }), 'contacts');
  const defs = useFieldDefs('company');
  const contactDefs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');


  const [editing, setEditing] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [creatingContact, setCreatingContact] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesDirty, setNotesDirty] = useState(false);
  const [customDraft, setCustomDraft] = useState({});
  const [customDirty, setCustomDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [savedNotice, setSavedNotice] = useState('');

  const canWrite = session.isOwner || session.me?.write?.length > 0;
  const co = company.data;

  useEffect(() => {
    if (!co) return;
    setNotesDraft(co.notes || '');
    setNotesDirty(false);
    setCustomDraft(co.custom || {});
    setCustomDirty(false);
  }, [co]);

  const attached = useMemo(() => {
    if (!co) return [];
    const nameKey = co.name?.trim().toLowerCase();
    return (contacts.data || []).filter(
      (c) =>
        c.company_id === co.id ||
        (!c.company_id && nameKey && c.company?.trim().toLowerCase() === nameKey),
    );
  }, [contacts.data, co]);

  const attachable = useMemo(() => {
    if (!co) return [];
    const attachedIds = new Set(attached.filter((c) => c.company_id === co.id).map((c) => c.id));
    return (contacts.data || []).filter((c) => !attachedIds.has(c.id));
  }, [contacts.data, attached, co]);

  if (company.loading) return <SkeletonDetail />;
  if (company.error) return <RecordError error={company.error} name="Company" onRetry={company.reload} back={{ label: 'companies', href: '#/companies' }} />;

  const activeDefs = (defs.data || []).filter((d) => !d.archived);
  const activeContactDefs = (contactDefs.data || []).filter((d) => !d.archived);
  const websiteHref = co.website ? safeUrl(co.website, { allowBareHost: true }) : null;

  const act = async (fn, message = '') => {
    setBusy(true);
    setErr(null);
    setSavedNotice('');
    try {
      await fn();
      if (message) setSavedNotice(message);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await confirmDialog({
      title: `Delete ${co.name}?`,
      message: 'The people in it stay in Contacts.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    act(async () => {
      await api.del(`/api/companies/${co.id}`);
      navigate('/contacts');
    });
  };

  const saveNotes = () =>
    act(async () => {
      await api.patch(`/api/companies/${co.id}`, { notes: notesDraft.trim() || null });
      setNotesDirty(false);
      company.reload();
    }, 'Notes saved.');

  const saveCustom = () =>
    act(async () => {
      await api.patch(`/api/companies/${co.id}`, { custom: customDraft });
      setCustomDirty(false);
      company.reload();
    }, 'Custom fields saved.');

  const linkContact = (contactId) =>
    act(async () => {
      await api.patch(`/api/contacts/${contactId}`, { company_id: co.id, company: co.name });
      contacts.reload();
    });

  const detachContact = (c) =>
    act(async () => {
      await api.patch(`/api/contacts/${c.id}`, { company_id: null });
      contacts.reload();
    });

  const open = canWrite && !co.deleted_at;
  const plain = 'text-ink underline decoration-edge underline-offset-2';
  const tabs = tabsFor(COMPANY_TABS, session).map((t) => (t.id === 'overview' ? { ...t, count: attached.length } : t));
  const { tab } = findSection(tabs, address);

  return (
    <RecordPage name={co.name} avatar="company" tabs={tabs} active={tab.id} onTab={(t) => navigate(`/company/${co.id}/${t}`)}
      subtitle={co.address}
      tags={co.kind && <KindTag kind={co.kind} />}
      actions={<>
        {open && <Button onClick={() => setEditing(true)}>Edit</Button>}
        <IconButton boxed icon="mail" label="Email" title={co.email ? 'Email' : 'No email address'} disabled={!co.email} href={co.email ? `mailto:${co.email}` : undefined} />
        <IconButton boxed icon="phone" label="Call" title={co.phone ? 'Call' : 'No phone number'} disabled={!co.phone} href={co.phone ? `tel:${co.phone}` : undefined} />
        <IconButton boxed icon="external" label="Website" title={websiteHref ? 'Website' : 'No website'} disabled={!websiteHref} href={websiteHref || undefined} {...(websiteHref && { target: '_blank', rel: 'noreferrer' })} />
        <QuickNote type="company" record={co} canWrite={open} onSaved={company.reload} />
        {open && (
          <RecordRecipe type="company" record={co} last={<Button variant="danger" onClick={remove}>Delete</Button>}>
            <Button onClick={() => setEditing(true)}>Edit details</Button>
            <Button onClick={() => setAttaching(true)}>Attach contact</Button>
            <Button onClick={() => setCreatingContact(true)}>New contact</Button>
          </RecordRecipe>
        )}
      </>}
      note={<SourceEmails type="companies" id={co.id} />}
      details={<Details title="About this company" show={10} rows={[
        <InlineRow
          key="type"
          label="Type"
          field="kind"
          type="select"
          options={[{ value: '', label: 'Not set' }, ...((lists.data?.contact_kinds || ['Estate agent', 'Letting agent', 'Tradesperson', 'JV partner', 'Other']).map((k) => ({ value: k, label: k })))]}
          value={co.kind || ''}
          display={co.kind || '—'}
          canEdit={open}
          onSave={async (patch) => {
            await api.patch(`/api/companies/${co.id}`, patch);
            company.reload();
            toastSaved('Company updated');
          }}
        />,
        <InlineRow
          key="site"
          label="Website"
          field="website"
          value={co.website || ''}
          display={websiteHref ? <a className={plain} href={websiteHref} target="_blank" rel="noreferrer">{co.website.replace(/^https?:\/\//i, '')}</a> : '—'}
          canEdit={open}
          onSave={async (patch) => {
            await api.patch(`/api/companies/${co.id}`, patch);
            company.reload();
            toastSaved('Company updated');
          }}
        />,
        <InlineRow
          key="email"
          label="Email"
          field="email"
          type="email"
          value={co.email || ''}
          display={co.email ? <a className={plain} href={`mailto:${co.email}`}>{co.email}</a> : '—'}
          canEdit={open}
          onSave={async (patch) => {
            await api.patch(`/api/companies/${co.id}`, patch);
            company.reload();
            toastSaved('Company updated');
          }}
        />,
        <InlineRow
          key="phone"
          label="Phone"
          field="phone"
          type="tel"
          value={co.phone || ''}
          display={co.phone ? <a className={plain} href={`tel:${co.phone}`}>{co.phone}</a> : '—'}
          canEdit={open}
          onSave={async (patch) => {
            await api.patch(`/api/companies/${co.id}`, patch);
            company.reload();
            toastSaved('Company updated');
          }}
        />,
        <Row key="address" label="Address" value={co.address || '—'} />,
        <Row key="tags" label="Tags" value={co.tags?.length ? <span className="flex flex-wrap justify-end gap-1">{co.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—'} />,
        ...activeDefs.map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, co.custom?.[d.key])} />),
        <Row key="owner" label="Record owner" value={ownerName(session, co.owner_user_id) || '—'} />,
        <Row key="added" label="Added" value={dayMonth(co.created_at?.slice(0, 10))} />,
      ]} />}>
      <ErrorNotice error={err || contacts.error} />
      {savedNotice && <Notice tone="success">{savedNotice}</Notice>}
      {co.deleted_at && (
        <Notice tone="warning">
          This company was deleted on {dayMonth(co.deleted_at.slice(0, 10))} and is in the archive.
          {canWrite && <TextButton tone="inherit" disabled={busy} className="ml-2" onClick={() => act(async () => { await api.post(`/api/companies/${co.id}/restore`); company.reload(); })}>Restore</TextButton>}
        </Notice>
      )}
      {tab.id === 'overview' && <>
        <RecordSummary type="company" id={co.id} />
        <Card
        title="People"
        subtitle={`${attached.length} ${attached.length === 1 ? 'person' : 'people'} linked to ${co.name}`}
        actions={
          canWrite && !co.deleted_at ? (
            <>
              <Button onClick={() => setAttaching(true)}>
                Attach contact
              </Button>
              <Button onClick={() => setCreatingContact(true)}>
                New contact
              </Button>
            </>
          ) : null
        }
      >
        {contacts.loading ? (
          <Loading />
        ) : attached.length === 0 ? (
          <p className="text-sm text-muted">
            No contacts attached yet. Attach an existing contact or create a new one.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {attached.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={c.name} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <a href={`#/contact/${encodeURIComponent(c.id)}`} className="inline-block py-1 font-medium text-ink hover:underline">
                        {c.name}
                      </a>
                      {c.core_team && <span title="Core team"><Glyph name="star" filled /></span>}
                      {c.kind && <KindTag kind={c.kind} />}
                      {!c.company_id && <Tag tone="warning">Matched by name</Tag>}
                    </div>
                    <div className="flex flex-wrap gap-x-3 text-xs text-muted">
                      {c.email && (
                        <a href={`mailto:${c.email}`} className="inline-block py-1 hover:text-brand hover:underline">
                          {c.email}
                        </a>
                      )}
                      {c.phone && (
                        <a href={`tel:${c.phone}`} className="inline-block py-1 hover:text-brand hover:underline">
                          {c.phone}
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                {canWrite && (
                  <div className="flex items-center gap-2">
                    {!c.company_id ? (
                      <Button disabled={busy} onClick={() => linkContact(c.id)}>
                        Confirm link
                      </Button>
                    ) : (
                      <Button disabled={busy} onClick={() => detachContact(c)}>
                        Detach
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      </>}
      {tab.id === 'notes' && <>
        <Card
        title="Notes"
        actions={
          canWrite && notesDirty ? (
            <Button variant="primary" disabled={busy} onClick={saveNotes}>
              {busy ? 'Saving…' : 'Save notes'}
            </Button>
          ) : null
        }
      >
        {canWrite ? (
          <TextArea
            aria-label="Company notes"
            rows={4}
            placeholder="Background, fee terms, preferred contacts or SLA notes…"
            value={notesDraft}
            onChange={(v) => {
              setNotesDraft(v);
              setNotesDirty(true);
            }}
          />
        ) : (
          <p className="whitespace-pre-wrap text-sm text-ink">{co.notes || 'No notes yet.'}</p>
        )}
      </Card>
        <Card
        title="Custom fields"
        actions={
          <>
            {session.isAdmin && (
              <TextButton href="#/settings/fields">Manage fields</TextButton>
            )}
            {canWrite && customDirty && (
              <Button variant="primary" disabled={busy} onClick={saveCustom}>
                {busy ? 'Saving…' : 'Save fields'}
              </Button>
            )}
          </>
        }
      >
        {activeDefs.length === 0 ? (
          <p className="text-sm text-muted">
            No custom fields defined for companies yet.
            {session.isAdmin && (
              <>
                {' '}
                <a href="#/settings/fields" className="text-ink underline decoration-edge underline-offset-2">
                  Create custom fields in Settings
                </a>
                .
              </>
            )}
          </p>
        ) : canWrite ? (
          <CustomFieldInputs
            defs={activeDefs}
            value={customDraft}
            onChange={(val) => {
              setCustomDraft(val);
              setCustomDirty(true);
            }}
          />
        ) : (
          <div className="divide-y divide-line">
            {activeDefs.map((d) => (
              <Row key={d.key} label={d.label} value={formatCustom(d, co.custom?.[d.key])} />
            ))}
          </div>
        )}
      </Card>
      </>}
      {tab.id === 'files' && <AttachmentsPanel recordType="company" recordId={co.id} canWrite={canWrite} title="Attachments" />}
      {tab.id === 'activity' && <Card title="Activity"><ActivityList key={id} type="company" id={id} /></Card>}

      {editing && (
        <CompanyModal
          company={co}
          lists={lists.data}
          defs={activeDefs}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            company.reload();
          }}
        />
      )}
      {attaching && (
        <AttachContactModal
          company={co}
          contacts={attachable}
          onClose={() => setAttaching(false)}
          onAttached={() => {
            setAttaching(false);
            contacts.reload();
          }}
        />
      )}
      {creatingContact && (
        <ContactModal
          contact={{ company_id: co.id, company: co.name }}
          lists={lists.data}
          defs={activeContactDefs}
          companies={[co]}
          onClose={() => setCreatingContact(false)}
          onSaved={() => {
            setCreatingContact(false);
            contacts.reload();
          }}
        />
      )}
    </RecordPage>
  );
}

function AttachContactModal({ company, contacts, onClose, onAttached }) {
  const [contactId, setContactId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/contacts/${contactId}`, { company_id: company.id, company: company.name });
      onAttached();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal title={`Add a contact to ${company.name}`} onClose={onClose} save={save} busy={busy} error={error} needs={!contactId && 'a contact'}>
      <Select label="Contact" value={contactId} onChange={setContactId}
        options={[{ value: '', label: contacts.length ? 'Choose…' : 'No other contacts yet' },
          ...contacts.map((c) => ({ value: c.id, label: [c.name, c.kind, c.company].filter(Boolean).join(' · ') }))]} />
    </FormModal>
  );
}
