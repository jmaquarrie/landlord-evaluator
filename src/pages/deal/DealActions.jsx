import { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { Button, Modal, NumberInput, Select, TextInput } from '../../components/ui.jsx';
import { api, serverConfigured, useLoad } from '../../os/api.js';
import { useSession } from '../../os/session.jsx';
import { ErrorNotice } from '../../os/components.jsx';
import { todayIso } from '../../os/format.js';
import { money } from '../../os/fields.js';
import { milestoneStage } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { hashQuery, navigate } from '../../router.js';

const NewProjectModal = lazy(() =>
  import('../../os/pages/ProjectsPage.jsx').then((m) => ({ default: m.NewProjectModal })),
);
const STATUSES = ['owned', 'refurb', 'let', 'void', 'for_sale'];

export default function DealActions({ deal, needsAppraisal = false }) {
  const session = useSession();
  const { assumptions, buyBox, settings, syncNow } = useStore();
  const accepted = milestoneStage(settings, 'accepted');
  const [open, setOpen] = useState(() => {
    const q = hashQuery();
    if (q.complete && (!deal.propertyId || deal.needsPropertyLink)) return 'property';
    return q.purchase && !deal.projectId && !needsAppraisal ? 'project' : null;
  });
  const canStart = session.can('work');
  const previous = useRef(deal.stage);
  useEffect(() => {
    if (!needsAppraisal && previous.current !== deal.stage && deal.stage === accepted && !deal.projectId && !deal.propertyId && canStart)
      setOpen('project');
    previous.current = deal.stage;
  }, [accepted, deal.stage, deal.projectId, deal.propertyId, needsAppraisal, canStart]);
  if (!serverConfigured() || session.status !== 'ready' || !session.isOwner || deal.sample) return null;
  const writable = session.entities.filter((e) => session.canWrite(e.id) && (!deal.buyerId || e.id === deal.buyerId));
  const owner = writable.find((e) => e.id === hashQuery().buyer)?.id || deal.buyerId || session.entity?.id;
  const active = deal.stage !== 'Dropped' && writable.length > 0;
  const saved = (path) => {
    setOpen(null);
    syncNow().catch(() => {}); // The new links and milestone come back from the server.
    navigate(path);
  };
  return (
    <>
      {deal.propertyId && session.can('properties') && <Button onClick={() => navigate('/property/' + deal.propertyId)}>Property</Button>}
      {active && session.can('properties') && (!deal.propertyId || deal.needsPropertyLink) && (
        <Button onClick={() => setOpen('property')}>
          {deal.needsPropertyLink ? 'Link to project' : deal.projectId ? 'Record completion' : 'Add to portfolio'}
        </Button>
      )}
      {session.can('work') && (deal.projectId ? (
        <Button onClick={() => navigate('/project/' + deal.projectId)}>Project</Button>
      ) : (
        active && (
          <Button disabled={needsAppraisal} variant={deal.stage === accepted ? 'primary' : 'secondary'} onClick={() => setOpen('project')}>
            {deal.stage === accepted ? 'Start purchase' : 'Create project'}
          </Button>
        )
      ))}
      {active && open === 'property' && (
        <AddToPortfolio
          deal={deal}
          entities={writable}
          defaultEntity={owner}
          onClose={() => setOpen(null)}
          onSaved={(p) => saved('/property/' + p.id)}
        />
      )}
      {active && !needsAppraisal && open === 'project' && !deal.projectId && (
        <Suspense fallback={null}>
          <NewProjectModal
            entities={writable}
            defaultEntity={owner}
            onClose={() => setOpen(null)}
            defaults={{
              name: deal.address + ' purchase',
              deal_id: deal.id,
              investment: { deal, assumptions, buyBox },
              ...(deal.propertyId ? { property_id: deal.propertyId } : {}),
            }}
            onSaved={(p) => saved('/project/' + p.id)}
          />
        </Suspense>
      )}
    </>
  );
}

function AddToPortfolio({ deal, entities, defaultEntity, onClose, onSaved }) {
  const { syncNow } = useStore();
  const [form, setForm] = useState({
    entity_id: defaultEntity || entities[0]?.id || '',
    name: deal.address || '',
    postcode: deal.postcode || '',
    purchase_price: deal.purchasePrice || deal.askingPrice || null,
    acquired_on: '',
    status: 'refurb',
    strategy: ['hmo', 'sa'].includes(deal.strategy) ? deal.strategy : 'single_let',
  });
  const [existing, setExisting] = useState(deal.propertyId || '');
  const choices = useLoad(
    () => api.get('/api/properties', { entity_id: form.entity_id, sort: 'name', limit: 5000 }),
    form.entity_id,
  );
  const property = choices.data?.find((p) => p.id === existing);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const done = existing ? property : form;
  const valid = done?.name?.trim() && done.purchase_price > 0 && done.acquired_on && done.acquired_on <= todayIso();
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await syncNow(false);
      const body = { dealId: deal.id, projectId: deal.projectId, entity_id: form.entity_id };
      if (existing) body.property_id = existing;
      else
        body.property = {
          ...form,
          address: deal.address,
          nation: deal.nation || 'england',
          tenure: deal.tenure || null,
        };
      onSaved(await api.post('/api/investor/complete', body));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={deal.projectId ? 'Record completion' : 'Add to portfolio'}
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !valid || !form.entity_id || choices.loading} onClick={save}>
            {busy ? 'Saving…' : existing ? 'Link property' : 'Create property'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorNotice error={error || choices.error} />
        <p className="text-sm text-muted">
          Record the actual purchase once it completes. Until then the purchase stays in the project forecast.
        </p>
        <Select
          label="Owning entity"
          disabled={!!deal.buyerId}
          value={form.entity_id}
          onChange={(v) => {
            set({ entity_id: v });
            setExisting('');
          }}
          options={entities.map((e) => ({ value: e.id, label: e.name }))}
        />
        {(existing || choices.data?.length > 0) && (
          <Select
            label="Portfolio record"
            value={existing}
            disabled={!!deal.propertyId}
            onChange={setExisting}
            options={[
              { value: '', label: 'Add a new property' },
              ...(choices.data || []).filter((p) => p.status !== 'sold').map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        )}
        {existing ? (
          <div className="rounded-md bg-paper p-3 text-sm">
            {property && (
              <p>
                {property.address || property.name} · {property.acquired_on || 'No completion date'} ·{' '}
                {money(property.purchase_price)}
              </p>
            )}
            {!choices.loading && !valid && (
              <a className="text-brand underline" href={'#/property/' + existing}>
                Check the purchase date and price in the property overview
              </a>
            )}
            {valid && <p className="mt-1">This links the existing record and keeps its purchase figures.</p>}
          </div>
        ) : (
          <>
            <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v })} />
              <NumberInput
                label="Purchase price"
                kind="money"
                value={form.purchase_price}
                onChange={(v) => set({ purchase_price: v })}
              />
              <TextInput
                label="Completed on"
                type="date"
                required
                max={todayIso()}
                value={form.acquired_on}
                onChange={(v) => set({ acquired_on: v })}
              />
              <Select
                label="Status"
                value={form.status}
                onChange={(v) => set({ status: v })}
                options={STATUSES.map((s) => ({ value: s, label: s.replace('_', ' ') }))}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
