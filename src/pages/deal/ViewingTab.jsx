// Viewing checklist: big buttons for a phone, a note per question, photos on the deal, and
// problems tick refurb items in the estimator on the BRR tab.
import { Button, Card, Notice, Tag, TextArea, TextInput } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { viewingChecklist, viewingSummary } from '../../lib/viewing.js';
import { LINE_ITEMS } from '../../lib/refurb.js';
import { api, serverConfigured, useLoad } from '../../os/api.js';
import ViewingChecklist, { RepairEstimate } from '../../os/components/ViewingChecklist.jsx';
import { AttachmentsPanel } from '../../os/components.jsx';
import VoiceNoteButton from '../../os/components/VoiceNoteButton.jsx';

export default function ViewingTab({ deal, update }) {
  const { settings } = useStore();
  const list = viewingChecklist(settings);
  const viewing = deal.viewing || {};
  const answers = viewing.answers || {};
  const set = (patch) => update({ viewing: { ...viewing, ...patch } });
  const answer = (key, patch) => set({ answers: { ...answers, [key]: { ...answers[key], ...patch } } });
  const s = viewingSummary(deal, list);
  const server = serverConfigured();
  // Photos taken on the calendar's own viewing screen belong to that visit, so show them here too.
  const booked = useLoad(() => (server ? api.get('/api/viewings', { deal_id: deal.id }) : Promise.resolve([])), `deal-visits-${server}-${deal.id}`);
  const visits = (booked.data || []).map((v) => ({ type: 'viewing', id: v.id }));
  const newJobs = s.jobs.filter((j) => !(deal.refurbItems || []).includes(j));

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3 sm:space-y-4">
          <Card>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput label="Viewed on" type="date" value={viewing.on || ''} onChange={(v) => set({ on: v })} />
              <TextInput label="With" placeholder="Agent, builder…" value={viewing.with || ''} onChange={(v) => set({ with: v })} />
              <TextInput label="Vendor's reason for selling" value={viewing.reason || ''} onChange={(v) => set({ reason: v })} />
            </div>
          </Card>
          {server && booked.error && (
            <Notice tone="warning">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Could not load linked calendar viewing photos: {booked.error.message || 'server error'}.</span>
                <Button onClick={booked.reload}>Try again</Button>
              </div>
            </Notice>
          )}
          <ViewingChecklist list={list} answers={answers} onAnswer={answer} floorArea={deal.floorArea} photosOn={server ? { type: 'deal', id: deal.id } : null} alsoFrom={visits} />
          <Card
            title="Overall"
            actions={server && (
              <VoiceNoteButton
                contextType="viewing"
                contextLabel={deal.address}
                onResult={(res) => {
                  const extra = [res.summary, res.notes && res.notes !== res.summary ? res.notes : '', res.repairs?.length ? `Repairs: ${res.repairs.join('; ')}` : ''].filter(Boolean).join('\n');
                  set({ notes: [viewing.notes, extra].filter(Boolean).join('\n\n') });
                }}
              />
            )}
          >
            <TextArea label="Notes" rows={4} value={viewing.notes || ''} onChange={(v) => set({ notes: v })} placeholder="First impressions, what the agent said, offers already made…" />
          </Card>
          <RepairEstimate list={list} answers={answers} deal={deal} onUse={update} />
        </div>
        <div className="space-y-3 sm:space-y-4">
          <Card title="Summary">
            <div className="text-sm text-muted">{s.answered} of {s.total} checked</div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-brand" style={{ width: `${(s.answered / Math.max(1, s.total)) * 100}%` }} /></div>
            {s.issues.length > 0 && (
              <div className="mt-4">
                <div className="mb-1.5 text-xs font-medium text-muted">Needs work</div>
                <div className="flex flex-wrap gap-1.5">{s.issues.map((x) => <Tag key={x} tone="warning">{x}</Tag>)}</div>
              </div>
            )}
            {s.unknown.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 text-xs font-medium text-muted">Check again or ask a builder</div>
                <div className="flex flex-wrap gap-1.5">{s.unknown.map((x) => <Tag key={x}>{x}</Tag>)}</div>
              </div>
            )}
            {s.jobs.length > 0 && (
              <div className="mt-4 border-t border-line pt-4">
                <p className="text-sm">These point at {s.jobs.length} refurb item{s.jobs.length === 1 ? '' : 's'}: {s.jobs.map((j) => LINE_ITEMS.find((i) => i.id === j)?.label || j).join(', ')}.</p>
                <Button className="mt-2" disabled={!newJobs.length}
                  onClick={() => update({ refurbItems: [...new Set([...(deal.refurbItems || []), ...s.jobs])] })}>
                  {newJobs.length ? `Tick ${newJobs.length} in the refurb estimator` : 'Already ticked in the estimator'}
                </Button>
                <p className="mt-2 text-xs text-muted">Then price them on the BRR tab (Refurb cost › Estimate).</p>
              </div>
            )}
          </Card>
          {server
            ? <AttachmentsPanel recordType="deal" recordId={deal.id} title="Photos and documents" />
            : <Notice>Connect the server (Assumptions › Server sync) to add photos from the viewing.</Notice>}
        </div>
      </div>
    </div>
  );
}
