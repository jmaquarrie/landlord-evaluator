import RecordRecipe from '../components/RecordRecipe.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Modal, Notice, Row, Select, Tag, TextArea } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import {
  ActionsMenu,
  AttachmentsPanel,
  CustomFieldInputs,
  ErrorNotice,
  Loading,
  RequireServer,
  formatCustom,
  useFieldDefs,
} from '../components.jsx';
import { dayMonth, initials } from '../format.js';
import { useSession } from '../session.jsx';
import { CompanyModal, ContactModal } from './ContactsPage.jsx';

export default function CompanyPage({ id }) {
  return (
    <RequireServer title="Company">
      <Company id={id} />
    </RequireServer>
  );
}

function Company({ id }) {
  const session = useSession();
  const company = useLoad(() => api.get(`/api/companies/${id}`), id);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 5000 }), 'contacts');
  const defs = useFieldDefs('company');
  const contactDefs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const history = useLoad(
    () => (session.isOwner ? api.get('/api/audit', { record_type: 'companies', record_id: id, limit: 20 }) : Promise.resolve([])),
    id,
  );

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

  if (company.loading) return <Loading />;
  if (company.error) return <ErrorNotice error={company.error} />;

  const activeDefs = (defs.data || []).filter((d) => !d.archived);
  const activeContactDefs = (contactDefs.data || []).filter((d) => !d.archived);
  const websiteHref = co.website ? (/^https?:\/\//i.test(co.website) ? co.website : `https://${co.website}`) : null;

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
      title: 'Delete company',
      message: `Delete ${co.name}? Attached contacts will stay in Contacts.`,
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

  const quick = [
    { label: 'Website', icon: '↗', href: websiteHref, external: true },
    { label: 'Email', icon: '✉', href: co.email ? `mailto:${co.email}` : null },
    { label: 'Call', icon: '☎', href: co.phone ? `tel:${co.phone}` : null },
    { label: 'Edit', icon: '✎', onClick: () => setEditing(true), hide: !canWrite || co.deleted_at },
  ].filter((q) => !q.hide);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <a href="#/contacts" className="text-sm font-medium text-teal hover:underline">
          ‹ Contacts &amp; companies
        </a>
        {canWrite && !co.deleted_at && (
          <ActionsMenu
            items={[
              { label: 'Edit details', onClick: () => setEditing(true) },
              { label: 'Attach contact', onClick: () => setAttaching(true) },
              { label: 'New contact', onClick: () => setCreatingContact(true) },
              'divider',
              { label: 'Delete', danger: true, onClick: remove },
            ]}
          />
        )}
      </div>

      <ErrorNotice error={err || contacts.error} />
      {savedNotice && (
        <div className="mb-3">
          <Notice tone="success">{savedNotice}</Notice>
        </div>
      )}
      {co.deleted_at && (
        <div className="mb-4">
          <Notice tone="warning">
            This company was deleted on {dayMonth(co.deleted_at.slice(0, 10))} and is in the archive.
            {canWrite && (
              <button
                type="button"
                disabled={busy}
                className="ml-2 font-medium underline"
                onClick={() =>
                  act(async () => {
                    await api.post(`/api/companies/${co.id}/restore`);
                    company.reload();
                  })
                }
              >
                Restore
              </button>
            )}
          </Notice>
        </div>
      )}

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-4">
          <section className="rounded-lg border border-line bg-white p-3 text-center sm:p-4">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-teal-soft text-xl font-bold text-teal">
              {initials(co.name)}
            </span>
            <h1 className="mt-3 font-display text-xl font-bold text-ink">{co.name}</h1>
            <RecordRecipe type="company" record={co}/>
            {co.kind && <p className="text-sm text-muted">{co.kind}</p>}
            {co.email && (
              <p className="mt-1 truncate text-sm">
                <a className="text-teal hover:underline" href={`mailto:${co.email}`}>
                  {co.email}
                </a>
              </p>
            )}
            <div className="mt-4 flex justify-center gap-3">
              {quick.map((q) => {
                const inner = (
                  <>
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-paper text-base text-ink group-hover:border-teal group-hover:text-teal"
                      aria-hidden="true"
                    >
                      {q.icon}
                    </span>
                    <span className="mt-1 text-[11px] text-muted">{q.label}</span>
                  </>
                );
                return q.href || q.onClick ? (
                  q.href ? (
                    <a
                      key={q.label}
                      href={q.href}
                      target={q.external ? '_blank' : undefined}
                      rel={q.external ? 'noreferrer' : undefined}
                      className="group flex flex-col items-center"
                    >
                      {inner}
                    </a>
                  ) : (
                    <button key={q.label} type="button" onClick={q.onClick} className="group flex flex-col items-center">
                      {inner}
                    </button>
                  )
                ) : (
                  <span key={q.label} className="flex flex-col items-center opacity-40">
                    {inner}
                  </span>
                );
              })}
            </div>
          </section>

          <Card
            title="About this company"
            actions={
              canWrite && !co.deleted_at ? (
                <Button size="sm" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              ) : null
            }
          >
            <Row label="Type" value={co.kind || '—'} />
            <Row
              label="Website"
              value={
                websiteHref ? (
                  <a className="text-teal underline" href={websiteHref} target="_blank" rel="noreferrer">
                    {co.website.replace(/^https?:\/\//i, '')}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <Row
              label="Email"
              value={
                co.email ? (
                  <a className="text-teal underline" href={`mailto:${co.email}`}>
                    {co.email}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <Row
              label="Phone"
              value={
                co.phone ? (
                  <a className="text-teal underline" href={`tel:${co.phone}`}>
                    {co.phone}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <Row label="Address" value={co.address || '—'} />
            <Row
              label="Tags"
              value={
                co.tags?.length ? (
                  <span className="flex flex-wrap justify-end gap-1">
                    {co.tags.map((t) => (
                      <Tag key={t}>{t}</Tag>
                    ))}
                  </span>
                ) : (
                  '—'
                )
              }
            />
            {activeDefs.map((d) => (
              <Row key={d.key} label={d.label} value={formatCustom(d, co.custom?.[d.key])} />
            ))}
            <Row label="Added" value={dayMonth(co.created_at?.slice(0, 10))} />
          </Card>
        </div>

        <div className="space-y-4">
          <Card
            title="Attached contacts"
            subtitle={`${attached.length} ${attached.length === 1 ? 'person' : 'people'} linked to ${co.name}`}
            actions={
              canWrite && !co.deleted_at ? (
                <>
                  <Button size="sm" onClick={() => setAttaching(true)}>
                    Attach contact
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setCreatingContact(true)}>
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
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-soft text-xs font-bold text-teal">
                        {initials(c.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <a href={`#/contact/${encodeURIComponent(c.id)}`} className="font-medium text-teal hover:underline">
                            {c.name}
                          </a>
                          {c.core_team && <span title="Core team">★</span>}
                          {c.kind && <Tag>{c.kind}</Tag>}
                          {!c.company_id && <Tag tone="warning">Matched by name</Tag>}
                        </div>
                        <div className="flex flex-wrap gap-x-3 text-xs text-muted">
                          {c.email && (
                            <a href={`mailto:${c.email}`} className="hover:text-teal hover:underline">
                              {c.email}
                            </a>
                          )}
                          {c.phone && (
                            <a href={`tel:${c.phone}`} className="hover:text-teal hover:underline">
                              {c.phone}
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-2">
                        {!c.company_id ? (
                          <Button size="sm" disabled={busy} onClick={() => linkContact(c.id)}>
                            Confirm link
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => detachContact(c)}>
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

          <Card
            title="Notes"
            actions={
              canWrite && notesDirty ? (
                <Button size="sm" variant="primary" disabled={busy} onClick={saveNotes}>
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
                {session.isOwner && (
                  <a href="#/settings/fields" className="text-xs font-medium text-teal underline">
                    Manage fields
                  </a>
                )}
                {canWrite && customDirty && (
                  <Button size="sm" variant="primary" disabled={busy} onClick={saveCustom}>
                    {busy ? 'Saving…' : 'Save fields'}
                  </Button>
                )}
              </>
            }
          >
            {activeDefs.length === 0 ? (
              <p className="text-sm text-muted">
                No custom fields defined for companies yet.
                {session.isOwner && (
                  <>
                    {' '}
                    <a href="#/settings/fields" className="text-teal underline">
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

          <AttachmentsPanel recordType="company" recordId={co.id} canWrite={canWrite} title="Attachments" />

          {session.isOwner && (
            <Card title="Change history">
              {(history.data || []).length === 0 ? (
                <p className="text-sm text-muted">No recorded changes yet.</p>
              ) : (
                history.data.map((h) => (
                  <div key={h.id} className="flex justify-between gap-2 border-t border-line py-2 text-sm first:border-t-0">
                    <span>
                      {{ create: 'Added', update: 'Updated', archive: 'Deleted', restore: 'Restored' }[h.action] || h.action} by{' '}
                      {h.actor}
                    </span>
                    <span className="text-muted">
                      {new Date(h.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </div>
                ))
              )}
            </Card>
          )}
        </div>
      </div>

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
    </>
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
    <Modal
      open
      title={`Attach contact to ${company.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !contactId} onClick={save}>
            {busy ? 'Attaching…' : 'Attach'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Select
          label="Contact"
          value={contactId}
          onChange={setContactId}
          options={[
            { value: '', label: contacts.length ? 'Choose a contact…' : 'No other contacts available' },
            ...contacts.map((c) => ({
              value: c.id,
              label: [c.name, c.kind, c.company].filter(Boolean).join(' · '),
            })),
          ]}
        />
      </div>
    </Modal>
  );
}
