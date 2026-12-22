// Viewing checklist: big buttons for a phone, a note per question, photos on the deal, and
// problems tick refurb items in the estimator on the BRR tab.
import { Button, Card, Notice, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { VIEWING_ANSWERS, viewingChecklist, viewingSummary } from '../../lib/viewing.js';
import { LINE_ITEMS } from '../../lib/refurb.js';
import { serverConfigured } from '../../os/api.js';
import { AttachmentsPanel } from '../../os/components.jsx';

const ANSWER_STYLE = {
  ok: 'bg-brand text-white ring-brand',
  issue: 'bg-amber-500 text-white ring-amber-500',
  unknown: 'bg-muted text-white ring-ink/40',
};

export default function ViewingTab({ deal, update }) {
  const { settings } = useStore();
  const list = viewingChecklist(settings);
  const viewing = deal.viewing || {};
  const answers = viewing.answers || {};
  const set = (patch) => update({ viewing: { ...viewing, ...patch } });
  const answer = (key, patch) => set({ answers: { ...answers, [key]: { ...answers[key], ...patch } } });
  const s = viewingSummary(deal, list);
  const sections = [...new Set(list.map((q) => q.section || 'Checks'))];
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
          {sections.map((section) => (
            <Card key={section} title={section}>
              <ul className="divide-y divide-line">
                {list.filter((q) => (q.section || 'Checks') === section).map((q) => {
                  const a = answers[q.key] || {};
                  return (
                    <li key={q.key} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-medium">{q.label}</span>
                        <div role="radiogroup" aria-label={q.label} className="flex gap-1.5">
                          {VIEWING_ANSWERS.map((o) => (
                            <button key={o.value} type="button" role="radio" aria-checked={a.value === o.value}
                              onClick={() => answer(q.key, { value: a.value === o.value ? null : o.value })}
                              className={cx('h-10 rounded-lg px-3 text-sm font-medium sm:h-8 sm:px-2.5 sm:text-xs ring-1 transition',
                                a.value === o.value ? ANSWER_STYLE[o.value] : 'bg-white text-ink ring-line hover:ring-ink/40')}>
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {(a.value === 'issue' || a.value === 'unknown' || a.note) && (
                        <input aria-label={`Note on ${q.label}`} placeholder="What did you see?" value={a.note || ''}
                          onChange={(e) => answer(q.key, { note: e.target.value })}
                          className="mt-2 h-10 w-full sm:h-8 rounded-lg border border-line bg-white px-3 text-sm" />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
          <Card title="Overall">
            <TextArea label="Notes" rows={4} value={viewing.notes || ''} onChange={(v) => set({ notes: v })} placeholder="First impressions, what the agent said, offers already made…" />
          </Card>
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
                <Button size="sm" className="mt-2" disabled={!newJobs.length}
                  onClick={() => update({ refurbItems: [...new Set([...(deal.refurbItems || []), ...s.jobs])] })}>
                  {newJobs.length ? `Tick ${newJobs.length} in the refurb estimator` : 'Already ticked in the estimator'}
                </Button>
                <p className="mt-2 text-xs text-muted">Then price them on the BRR tab (Refurb cost › Estimate).</p>
              </div>
            )}
          </Card>
          {serverConfigured()
            ? <AttachmentsPanel recordType="deal" recordId={deal.id} title="Photos and documents" />
            : <Notice>Connect the server (Assumptions › Server sync) to add photos from the viewing.</Notice>}
        </div>
      </div>
    </div>
  );
}
