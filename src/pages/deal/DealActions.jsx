// Deal header actions: turn a deal into a property in the portfolio, or start its project.
// Both need the server. The new records keep a link back to the deal (deal.propertyId,
// deal.projectId on the deal; projects.deal_id on the server).
import { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { Button, Modal, NumberInput, Select, TextInput } from '../../components/ui.jsx';
import { api, serverConfigured } from '../../os/api.js';
import { useSession } from '../../os/session.jsx';
import { ErrorNotice } from '../../os/components.jsx';
import { dealStages,inactiveFrom } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { navigate } from '../../router.js';

const NewProjectModal = lazy(() => import('../../os/pages/ProjectsPage.jsx').then((m) => ({ default: m.NewProjectModal })));
const STATUSES = ['owned', 'refurb', 'let', 'void', 'for_sale'];

export default function DealActions({ deal, update }) {
  const session = useSession();
  const { assumptions, buyBox, settings } = useStore();
  const [open, setOpen] = useState(null);
  const previous=useRef(deal.stage);
  useEffect(()=>{
    if(previous.current!==deal.stage && deal.stage===inactiveFrom(settings) && deal.stage!=='Dropped' && !deal.projectId&&!deal.propertyId)setOpen('project');
    previous.current=deal.stage;
  },[deal,settings]);
  if (!serverConfigured() || session.status !== 'ready') return null;
  const writable = session.entities.filter((e) => session.canWrite(e.id));
  if (!writable.length || !session.isOwner || deal.sample) return null;
  return (
    <>
      {deal.propertyId
        ? <Button onClick={() => navigate(`/property/${deal.propertyId}`)}>Property</Button>
        : <Button onClick={() => setOpen('property')}>Add to portfolio</Button>}
      {deal.projectId
        ? <Button onClick={() => navigate(`/project/${deal.projectId}`)}>Project</Button>
        : <Button onClick={() => setOpen('project')}>{deal.stage === inactiveFrom(settings) && deal.stage!=='Dropped' ? 'Start purchase' : 'Create project'}</Button>}
      {open === 'property' && (
        <AddToPortfolio deal={deal} entities={writable} defaultEntity={session.entity?.id} onClose={() => setOpen(null)}
          onSaved={(p) => { update({ propertyId: p.id,...(p.acquired_on&&p.status==='refurb'&&dealStages(settings).includes(settings.completionStage??'Refurb')&&deal.stage===inactiveFrom(settings)?{stage:settings.completionStage??'Refurb'}:{}) }); setOpen(null); }} />
      )}
      {open === 'project' && (
        <Suspense fallback={null}>
          <NewProjectModal entities={writable} defaultEntity={session.entity?.id} onClose={() => setOpen(null)}
            defaults={{ name: `${deal.address} purchase`, deal_id: deal.id, investment: { deal, assumptions, buyBox }, ...(deal.propertyId ? { property_id: deal.propertyId } : {}) }}
            onSaved={(p) => { update({ projectId: p.id, ...(p.property_id && !deal.propertyId ? { propertyId: p.property_id } : {}) }); setOpen(null); }} />
        </Suspense>
      )}
    </>
  );
}

function AddToPortfolio({ deal, entities, defaultEntity, onClose, onSaved }) {
  const [form, setForm] = useState({
    entity_id: defaultEntity || entities[0]?.id || '',
    name: deal.address || '',
    postcode: deal.postcode || '',
    purchase_price: deal.purchasePrice || deal.askingPrice || null,
    acquired_on: '',
    status: 'refurb',
    strategy: deal.strategy === 'hmo' || deal.strategy === 'sa' ? deal.strategy : 'single_let',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, address: deal.address, acquired_on: form.acquired_on || null, tenure: deal.tenure || null };
      onSaved(await api.post('/api/investor/complete', { dealId: deal.id, projectId: deal.projectId, property: body }));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal open title="Add to portfolio" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !form.name || !form.entity_id} onClick={save}>{busy ? 'Adding…' : 'Add property'}</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Select label="Owning entity" value={form.entity_id} onChange={(v) => set({ entity_id: v })} options={entities.map((e) => ({ value: e.id, label: e.name }))} />
        <TextInput label="Name" value={form.name} onChange={(v) => set({ name: v })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v })} />
          <NumberInput label="Purchase price" kind="money" value={form.purchase_price} onChange={(v) => set({ purchase_price: v })} />
          <TextInput label="Completed on" type="date" hint="Leave blank until completion" value={form.acquired_on} onChange={(v) => set({ acquired_on: v })} />
          <Select label="Status" value={form.status} onChange={(v) => set({ status: v })} options={STATUSES.map((s) => ({ value: s, label: s.replace('_', ' ') }))} />
        </div>
      </div>
    </Modal>
  );
}
