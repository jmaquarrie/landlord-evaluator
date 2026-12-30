import RecordRecipe from '../components/RecordRecipe.jsx';
import { useState } from 'react';
import { Button, Card, Notice, Row, Select, Tag, TextInput, FigureRow, Stat } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { AttachmentsPanel, ErrorNotice, RecordError, Loading, RequireServer, Table, TableHeader, formatCustom, useFieldDefs } from '../components.jsx';
import { money } from '../fields.js';
import { dayMonth, dueLabel, dueTone, kindLabel, sharePct, todayIso } from '../format.js';
import { EntityModal, PersonModal } from './PortfolioPage.jsx';
import RecordPage, { Details, InlineRow } from '../components/RecordPage.jsx';
import RecordSummary from '../components/RecordSummary.jsx';
import FormModal, { Fields, More } from '../components/FormModal.jsx';

const BASIS = {
  married_50_50: 'Married couple: 50/50 for income tax because no Form 17 is recorded',
  form17: 'Form 17 in place: income tax follows the beneficial shares',
  beneficial: 'Income tax follows the beneficial shares',
  llp_members: 'LLP: members are taxed on their shares',
};

export default function EntityPage({ id }) {
  return (
    <RequireServer title="Entity">
      <Entity id={id} />
    </RequireServer>
  );
}

function Entity({ id }) {
  const session = useSession();
  const entity = useLoad(() => api.get(`/api/entities/${id}`), id);
  const [at, setAt] = useState(todayIso());
  const ownership = useLoad(() => api.get(`/api/entities/${id}/ownership`, { at }), `${id}@${at}`);
  const shares = useLoad(() => api.get('/api/entity-shares', { entity_id: id, sort: 'effective_from' }), id);
  const people = useLoad(() => api.get('/api/people', { sort: 'name' }), 'people');
  const properties = useLoad(() => api.get('/api/properties', { entity_id: id, sort: 'name' }), id);
  const worth = useLoad(() => api.get('/api/reports/net-worth', { entity_id: id }).catch(() => null), `entity-worth-${id}`);
  const defs = useFieldDefs('entity');
  const [editing, setEditing] = useState(false);
  const [addingShare, setAddingShare] = useState(false);
  const [error, setError] = useState(null);

  if (entity.loading) return <Loading />;
  if (entity.error) return <RecordError error={entity.error} name="Owner" onRetry={entity.reload} back={{ label: 'owners', href: '#/owners' }} />;
  const e = entity.data;
  const owns = worth.data?.entities?.find((x) => x.entity_id === id);
  const name = (pid) => people.data?.find((p) => p.id === pid)?.name ?? '…';
  const reloadAll = () => {
    shares.reload();
    ownership.reload();
  };
  const endShare = async (s) => {
    const to = await promptDialog({ title: 'End this share', label: 'Last day of the share', hint: 'Add the new share from the next day.', type: 'date', value: todayIso(), confirmLabel: 'End share' });
    if (!to) return;
    try {
      await api.patch(`/api/entity-shares/${s.id}`, { effective_to: to });
      reloadAll();
    } catch (err) {
      setError(err);
    }
  };
  const setForm17 = async (s) => {
    const d = await promptDialog({ title: 'Form 17 declaration', label: 'Date signed', hint: 'Leave blank to clear it.', type: 'date', value: String(s.form17_signed_on || '').slice(0, 10), optional: true });
    if (d === null) return;
    try {
      await api.patch(`/api/entity-shares/${s.id}`, { form17_signed_on: d || null });
      reloadAll();
    } catch (err) {
      setError(err);
    }
  };
  const archive = async () => {
    if (!(await confirmDialog({
      title: `Archive ${e.name}?`,
      message: 'It leaves the switcher at the bottom of the menu. Its history stays.',
      confirmLabel: 'Archive',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    await api.patch(`/api/entities/${e.id}`, { archived_at: new Date().toISOString() });
    await session.reload();
    navigate('/owners');
  };

  return (
    <RecordPage name={e.name} avatar="company" icon="home"
      subtitle={`${kindLabel(e.kind)}${e.company_number ? ` · Company ${e.company_number}` : ''}${e.married_couple ? ' · married couple' : ''}`}
      actions={<>
        {session.isOwner && <Button onClick={() => setEditing(true)}>Edit</Button>}
        <RecordRecipe type="entity" record={e} last={session.isOwner && <Button onClick={archive}>Archive</Button>}>
          {session.isOwner && <Button onClick={() => setEditing(true)}>Edit</Button>}
        </RecordRecipe>
      </>}
      details={<>
        <Details rows={[
          <InlineRow
            key="company_number"
            label="Company number"
            field="company_number"
            value={e.company_number || ''}
            canEdit={session.isOwner}
            onSave={async (patch) => {
              const saved = await api.patch(`/api/entities/${e.id}`, patch);
              entity.setData(saved);
              toastSaved('Entity updated');
            }}
          />,
          <Row key="freeagent" label="FreeAgent account" value={e.freeagent_account || '—'} />,
          ...(defs.data || []).filter((d) => !d.archived).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, e.custom?.[d.key])} />),
          <InlineRow
            key="notes"
            label="Notes"
            field="notes"
            value={e.notes || ''}
            canEdit={session.isOwner}
            onSave={async (patch) => {
              const saved = await api.patch(`/api/entities/${e.id}`, patch);
              entity.setData(saved);
              toastSaved('Entity updated');
            }}
          />,
        ]} />
        <Card title="Who owns what">
          <TextInput label="As at" type="date" value={at} onChange={(v) => v && setAt(v)} />
          {ownership.data && (
            <div className="mt-4 space-y-4">
              {ownership.data.problems.map((p) => <Notice key={p} tone="warning">{p}</Notice>)}
              <div>
                <div className="mb-1 text-xs font-medium text-muted">Economic share</div>
                {ownership.data.lookThrough.map((s) => <Row key={s.person_id} label={name(s.person_id)} value={sharePct(s.share)} />)}
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted">Income tax split</div>
                {ownership.data.incomeTaxSplit.length === 0
                  ? <p className="text-sm text-muted">Company income is taxed in the company. Shareholders are taxed on what the company pays them.</p>
                  : <>
                    {ownership.data.incomeTaxSplit.map((s) => <Row key={s.person_id} label={name(s.person_id)} value={sharePct(s.share)} />)}
                    <p className="mt-2 text-xs text-muted">{BASIS[ownership.data.incomeTaxSplit[0].basis]}</p>
                  </>}
              </div>
            </div>
          )}
        </Card>
        {['ltd_company', 'llp'].includes(e.kind) && <CompanyAdmin e={e} canWrite={session.canWrite(e.id)} onSaved={(x) => entity.setData(x)} />}
      </>}>
      <ErrorNotice error={error || shares.error} />
      <RecordSummary type="entity" id={e.id} />
      {owns?.properties.length > 0 && (
        <FigureRow label="What it owns, in figures">
          <Stat label="Properties" value={owns.properties.length} />
          <Stat label="Value" value={money(owns.value)} hint={owns.unvalued.length ? `${owns.unvalued.length} not valued` : 'Latest valuations'} />
          <Stat label="Borrowing" value={money(owns.debt)} hint={owns.ltv != null ? `${owns.ltv}% of value` : null} />
          <Stat label="Equity" value={money(owns.value - owns.debt)} tone={owns.value < owns.debt ? 'danger' : 'neutral'} hint="Value less borrowing" />
        </FigureRow>
      )}
      <Card padded={false}>
        <TableHeader
          title="Shares"
          subtitle={e.kind === 'ltd_company' ? 'Shareholdings, with dates. Company income stays in the company.' : 'Beneficial interests, with dates. End a share and add a new one when it changes.'}
          actions={session.isOwner && <Button onClick={() => setAddingShare(true)}>Add share</Button>}
        />
        <Table
          rows={shares.data}
          empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No shares yet. Add who owns this entity and in what proportion.</p>}
          columns={[
            { key: 'person', label: 'Person', render: (s) => name(s.person_id) },
            { key: 'share', label: 'Share', align: 'right', render: (s) => sharePct(s.share) },
            { key: 'kind', label: 'Type', render: (s) => <Tag>{s.kind}</Tag> },
            { key: 'from', label: 'From', render: (s) => dayMonth(s.effective_from) },
            { key: 'to', label: 'To', render: (s) => (s.effective_to ? dayMonth(s.effective_to) : 'now') },
            ...(e.married_couple ? [{ key: 'f17', label: 'Form 17', render: (s) => (s.form17_signed_on ? dayMonth(s.form17_signed_on) : '—') }] : []),
            ...(session.isOwner ? [{
              key: 'act', label: '', align: 'right', render: (s) => (
                <span className="flex justify-end gap-1">
                  {e.married_couple && <Button onClick={() => setForm17(s)}>Form 17</Button>}
                  {!s.effective_to && <Button onClick={() => endShare(s)}>End</Button>}
                </span>
              ),
            }] : []),
          ]}
        />
      </Card>
      <Card padded={false}>
        <TableHeader title="Properties" />
        <Table rows={properties.data} onRowClick={(p) => navigate(`/property/${p.id}`)}
          empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">None yet.</p>}
          columns={[{ key: 'name', label: 'Property' }, { key: 'postcode', label: 'Postcode' }, { key: 'acquired_on', label: 'Bought', render: (p) => dayMonth(p.acquired_on) }]} />
      </Card>
      <AttachmentsPanel recordType="entity" recordId={e.id} canWrite={session.canWrite(e.id)} />
      {editing && <EntityModal entity={e} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); entity.reload(); session.reload(); }} />}
      {addingShare && <ShareModal entity={e} people={people} onClose={() => setAddingShare(false)} onSaved={() => { setAddingShare(false); reloadAll(); }} />}
    </RecordPage>
  );
}

// Filing dates for a company: from Companies House if the server has a key, or typed in.
function CompanyAdmin({ e, canWrite, onSaved }) {
  const ch = useLoad(() => api.get('/api/companies-house/config'), 'ch-config');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const kept = await fn();
      toastSaved();
      onSaved(kept);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const date = (key, label) => (
    <TextInput label={label} type="date" disabled={!canWrite || busy} value={e[key] || ''}
      onChange={(v) => run(() => api.patch(`/api/entities/${e.id}`, { [key]: v || null }))} />
  );
  return (
    <Card title="Company filings" subtitle={e.admin_checked_at ? `Checked with Companies House ${dayMonth(e.admin_checked_at.slice(0, 10))}` : 'Accounts and confirmation statement'}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        {e.company_status && e.company_status !== 'active' && <Notice tone="danger">Companies House shows this company as {e.company_status.replace(/-/g, ' ')}.</Notice>}
        <div className="flex flex-wrap gap-2">
          {e.accounts_due && <Tag tone={dueTone(e.accounts_due, 60)}>Accounts {dueLabel(e.accounts_due)}</Tag>}
          {e.confirmation_due && <Tag tone={dueTone(e.confirmation_due, 30)}>Confirmation {dueLabel(e.confirmation_due)}</Tag>}
        </div>
        {date('accounts_due', 'Next accounts due')}
        {date('confirmation_due', 'Next confirmation statement due')}
        {canWrite && (ch.data?.available ? (
          <Button disabled={busy || !e.company_number} onClick={() => run(async () => (await api.post(`/api/entities/${e.id}/companies-house`)).entity)}>
            {busy ? 'Checking…' : 'Update from Companies House'}
          </Button>
        ) : (
          <p className="text-xs text-muted">To fill these in automatically, add a free Companies House key in <a className="underline" href="#/settings/connections">Settings › Connections</a>.</p>
        ))}
        {!e.company_number && <p className="text-xs text-muted">Add the company number first, with Edit.</p>}
      </div>
    </Card>
  );
}

function ShareModal({ entity, people, onClose, onSaved }) {
  const [form, setForm] = useState({ person_id: '', percent: '', kind: entity.kind === 'ltd_company' ? 'shareholding' : 'beneficial', effective_from: entity.created_at?.slice(0, 10) || todayIso(), form17_signed_on: '' });
  const [newPerson, setNewPerson] = useState(false);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    try {
      await api.post('/api/entity-shares', {
        entity_id: entity.id,
        person_id: form.person_id,
        share: Number(form.percent) / 100,
        kind: form.kind,
        effective_from: form.effective_from,
        form17_signed_on: form.form17_signed_on || null,
      });
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <FormModal title="Add share" onClose={onClose} save={save} error={error} needs={[!form.person_id && 'a person', !form.percent && 'a share']}>
        <div className="flex items-end gap-2">
          <Select className="min-w-0 flex-1" label="Person" value={form.person_id} onChange={(v) => set({ person_id: v })}
            options={[{ value: '', label: 'Choose…' }, ...(people.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
          <Button onClick={() => setNewPerson(true)}>New person</Button>
        </div>
        <Fields>
          <TextInput label="Share (%)" inputMode="decimal" placeholder="95" value={form.percent} onChange={(v) => set({ percent: v.replace(/[^0-9.]/g, '') })} />
          <TextInput label="From" type="date" value={form.effective_from} onChange={(v) => set({ effective_from: v })} />
        </Fields>
        <More name="share" hint={entity.married_couple ? 'Type, Form 17' : 'Type'}>
          <Fields>
            <Select label="Type" value={form.kind} onChange={(v) => set({ kind: v })} options={[{ value: 'beneficial', label: 'Beneficial interest' }, { value: 'shareholding', label: 'Shareholding' }]} />
            {entity.married_couple && <TextInput label="Form 17 signed on" type="date" info="Leave blank if there is no Form 17: income tax is then split 50/50" value={form.form17_signed_on} onChange={(v) => set({ form17_signed_on: v })} />}
          </Fields>
        </More>
      </FormModal>
      {newPerson && <PersonModal onClose={() => setNewPerson(false)} onSaved={async (p) => { setNewPerson(false); await people.reload(); set({ person_id: p.id }); }} />}
    </>
  );
}
