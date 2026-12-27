// The viewing checklist, used on a booked viewing and on a deal's Viewing tab: an answer, a note, photos
// and the size of the fix for each item, then what the repairs might cost and the most to pay after them.
import { useEffect, useRef, useState } from 'react';
import { Button, Chip, Heading, IconButton, Input, NumberInput, Select, Slider, TextButton } from '../../components/ui.jsx';
import { offerAfterRepairs } from '../../lib/analyse.js';
import { gbp } from '../../lib/format.js';
import { FIX_SIZES, VIEWING_ANSWERS, answerCost, fixCost, fixSize, repairEstimate, viewingBudget } from '../../lib/viewing.js';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { useStore } from '../../state/store.jsx';
import { api, openAttachment, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';

import { captureScope, enqueueOfflineItem } from '../../lib/offlineQueue.js';
import { OwnerOnly, useSession } from '../session.jsx';
import { showToast } from '../toast.js';

const sizeName = (n) => FIX_SIZES.find((s) => s.value === n)?.label;

function PhotoThumb({ att, onDelete }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!/^image\//.test(att.mime || '')) return undefined;
    let live = true;
    let obj = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, { headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !live) return;
        obj = URL.createObjectURL(b);
        setUrl(obj);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [att.id, att.mime]);
  return (
    <div className="panel-inset inline-flex items-center gap-1 p-1">
      <button type="button" onClick={() => openAttachment(att)} aria-label={`Open ${att.filename}`}>
        {url ? <img src={url} alt="" className="h-12 w-12 rounded-md object-cover" /> : <span className="block h-12 w-12 rounded-md bg-line/60" />}
      </button>
      <IconButton icon="close" label={`Delete ${att.filename}`} tone="danger" onClick={() => onDelete(att)} />
    </div>
  );
}

/** A camera on a phone, which opens straight away, and an upload button on a computer. */
function PhotoButton({ label, busy, onFiles }) {
  const camera = useRef(null);
  const files = useRef(null);
  const take = (e) => { onFiles([...e.target.files]); e.target.value = ''; };
  return (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label={`Take a photo of ${label}`} onChange={take} />
      <input ref={files} type="file" accept="image/*" multiple className="hidden" aria-label={`Choose photos of ${label}`} onChange={take} />
      <IconButton boxed icon="camera" label={`Photo of ${label}`} disabled={busy} className="sm:hidden" onClick={() => camera.current.click()} />
      <Button size="sm" disabled={busy} className="hidden sm:inline-flex" onClick={() => files.current.click()}>{busy ? 'Uploading…' : 'Upload'}</Button>
    </>
  );
}

/** The cost of one fix under its slider: the estimate, or your own figure for this viewing. */
function FixCost({ question, answer, floorArea, onChange }) {
  const { settings } = useStore();
  const home = { floorArea, regionFactor: settings.regionFactor };
  const now = answerCost(question, answer, settings.viewingCosts, home);
  const usual = fixCost(question, fixSize(answer), settings.viewingCosts, home).cost;
  const mine = now.from === 'viewing';
  const [text, setText] = useState(null); // null: not editing
  const done = () => {
    const digits = text.replace(/[^0-9]/g, '').slice(0, 7);
    onChange(digits === '' ? null : Number(digits));
    setText(null);
  };
  if (text != null) {
    return (
      <form className="mt-1 flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); done(); }}>
        <span className="text-xs text-muted">£</span>
        <Input size="sm" autoFocus inputMode="numeric" className="w-28" aria-label={`Your cost for ${question.label} (£)`} placeholder={usual == null ? '' : String(usual)}
          value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setText(null); } }} />
        <Button size="sm" type="submit">Save</Button>
        <TextButton tone="muted" onClick={() => setText(null)}>Cancel</TextButton>
      </form>
    );
  }
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
      <span>{now.cost == null ? 'No cost set' : mine ? `Your cost: ${gbp(now.cost)}` : `Estimated cost: ${gbp(now.cost)}`}</span>
      <TextButton aria-label={`Edit cost for ${question.label}`} onClick={() => setText(mine ? String(now.cost) : '')}>Edit</TextButton>
      {mine && <TextButton tone="muted" onClick={() => onChange(null)}>{usual == null ? 'Clear' : `Use estimate (${gbp(usual)})`}</TextButton>}
    </p>
  );
}

/**
 * @param {{ list: object[], answers: object, onAnswer: (key: string, patch: object) => void, onNoteDone?: () => void, floorArea?: number,
 *   photosOn: {type: string, id: string}|null, alsoFrom?: Array<{type: string, id: string}> }} props
 *   `photosOn` is the record new photos are saved to (null without a server); `alsoFrom` are others whose photos show too.
 */
export default function ViewingChecklist({ list, answers, onAnswer, onNoteDone, floorArea, photosOn, alsoFrom = [] }) {
  const scope = captureScope(useSession(), useStore().server);
  const places = photosOn ? [photosOn, ...alsoFrom] : [];
  const photos = useLoad(
    async () => (await Promise.all(places.map((p) => api.get(`/api/attachments/${p.type}/${encodeURIComponent(p.id)}`)))).flat(),
    `checklist-photos-${places.map((p) => p.type + p.id).join()}`,
  );
  useEffect(() => {
    const reload = () => photos.reload();
    window.addEventListener('nectar:offline-synced', reload);
    return () => window.removeEventListener('nectar:offline-synced', reload);
  }, [photos.reload]);
  const [busy, setBusy] = useState([]);
  const [failed, setFailed] = useState({}); // photos that didn't get through, kept so none has to be taken again
  const [error, setError] = useState(null);
  const sections = [...new Set(list.map((q) => q.section || 'Checks'))];

  const upload = async (key, files) => {
    if (!files.length) return;
    setBusy((b) => [...b, key]);
    setError(null);
    const left = [];
    for (const f of files) {
      const form = new FormData();
      form.append('file', f, f.name);
      const path = `/api/attachments/${photosOn.type}/${encodeURIComponent(photosOn.id)}?tags=${encodeURIComponent(`checklist:${key}`)}`;
      try {
        await api.post(path, form);
      } catch (e) {
        if (scope && e.status === 0) {
          try {
            await enqueueOfflineItem({ scope, path, file: f, label: 'Viewing photo' });
            showToast('Photo saved on this device for sync.', { tone: 'warning' });
            continue;
          } catch (storageError) {
            left.push(f);
            setError(storageError);
            continue;
          }
        }
        left.push(f);
        setError(e);
      }
    }
    setFailed((x) => ({ ...x, [key]: [...(x[key] || []).filter((f) => !files.includes(f)), ...left] }));
    setBusy((b) => { const i = b.indexOf(key); return b.filter((_, j) => j !== i); });
    photos.reload();
  };
  const remove = async (att) => {
    if (!(await confirmDialog({ title: 'Delete this photo?', message: 'You can’t undo this.', confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true }))) return;
    try {
      await api.del(`/api/attachments/file/${att.id}`);
      photos.reload();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-3">
      <ErrorNotice error={error || photos.error} />
      {sections.map((section) => (
        <section key={section} aria-label={section} className="panel-inset p-3">
          <Heading as="h2" size="label" className="mb-2">{section}</Heading>
          <ul className="divide-y divide-line">
            {list.filter((q) => (q.section || 'Checks') === section).map((q) => {
              const a = answers[q.key] || {};
              const mine = (photos.data || []).filter((att) => att.tags?.includes(`checklist:${q.key}`));
              const waiting = failed[q.key] || [];
              const uploading = busy.includes(q.key);
              return (
                <li key={q.key} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ink">{q.label}</span>
                    <div className="flex items-center gap-1.5">
                      <div role="group" aria-label={q.label} className="flex gap-1">
                        {VIEWING_ANSWERS.map((o) => (
                          <Chip key={o.value} tone={o.tone} active={a.value === o.value}
                            onClick={() => onAnswer(q.key, { value: a.value === o.value ? null : o.value, ...(o.value === 'issue' && a.value !== 'issue' ? { size: fixSize(a) } : {}) })}>
                            {o.label}
                          </Chip>
                        ))}
                      </div>
                      {photosOn && <PhotoButton label={q.label} busy={uploading} onFiles={(files) => upload(q.key, files)} />}
                    </div>
                  </div>
                  {a.value === 'issue' && (
                    <div className="mt-2 max-w-sm">
                      <Slider label="Size of fix (1 to 3)" min={1} max={3} value={fixSize(a)} format={(n) => `${n} ${sizeName(n)}`} onChange={(size) => onAnswer(q.key, { size })} />
                      <FixCost question={q} answer={a} floorArea={floorArea} onChange={(cost) => onAnswer(q.key, { cost })} />
                      <Select label="Refurb budget" value={a.budgetMode || 'extra'}
                        options={[{value:'extra',label:'Add to budget'},{value:'included',label:'Already included'},{value:'replace',label:'Replace an allowance'}]}
                        onChange={budgetMode => onAnswer(q.key,{budgetMode})} />
                      {a.budgetMode === 'replace' && <NumberInput label="Existing allowance" kind="money" min={0}
                        value={a.allowance} onChange={allowance=>onAnswer(q.key,{allowance})}/>}
                    </div>
                  )}
                  {(a.value === 'issue' || a.value === 'unknown' || a.note) && (
                    <Input size="sm" aria-label={`Note on ${q.label}`} placeholder="What did you see?" value={a.note || ''}
                      onChange={(e) => onAnswer(q.key, { note: e.target.value })} onBlur={onNoteDone} className="mt-2 w-full" />
                  )}
                  {uploading && <p className="mt-2 text-xs text-muted sm:hidden">Saving photo…</p>}
                  {waiting.length > 0 && !uploading && (
                    <p className="mt-2 text-xs text-rose-700">
                      {waiting.length === 1 ? 'A photo' : `${waiting.length} photos`} didn’t save. Keep this open.{' '}
                      <TextButton onClick={() => upload(q.key, waiting)}>Try again</TextButton>
                    </p>
                  )}
                  {mine.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{mine.map((att) => <PhotoThumb key={att.id} att={att} onDelete={remove} />)}</div>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

const MISSING = { arv: 'the value after works', rent: 'the rent' };

/** What the repairs might cost, and the most to pay once they are counted. `onUse` puts the total on the deal. */
export function RepairEstimate({ list, answers, deal, onUse }) {
  const { assumptions, buyBox, settings } = useStore();
  const est = repairEstimate(answers, list, settings.viewingCosts, { floorArea: deal?.floorArea, regionFactor: settings.regionFactor });
  const budget = viewingBudget(deal, est, answers);
  const offer = deal && est.lines.length && !budget.problems.length ? offerAfterRepairs(deal, assumptions, buyBox, budget.total) : null;
  const price = (n) => (n > 0 ? gbp(n) : 'No price works');
  const current = Number(deal?.refurbCost) || 0;
  return (
    <section aria-label="Estimated renovation" className="panel-inset p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading>Estimated renovation</Heading>
        <OwnerOnly><a href="#/settings/rules" className="text-xs font-medium text-brand hover:underline">Set your costs</a></OwnerOnly>
      </div>
      {!est.lines.length ? <p className="mt-1 text-muted">Mark something as Needs work to see what it might cost.</p> : (
        <>
          <ul className="mt-2 space-y-1">
            {est.lines.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <span className="min-w-0">{l.label} <span className="text-xs text-muted">{l.from === 'viewing' ? 'Your cost' : sizeName(l.size)}</span></span>
                <span className="shrink-0 tabular-nums">{l.cost == null ? <span className="text-amber-800">No cost set</span> : gbp(l.cost)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-2 space-y-1.5 border-t border-line pt-2">
            <div className="flex justify-between gap-3 font-semibold"><dt>Repairs identified</dt><dd className="tabular-nums">{gbp(est.total)}</dd></div>
            {deal && <>
              <div className="flex justify-between"><dt>Original budget</dt><dd>{gbp(budget.base)}</dd></div>
              <div className="flex justify-between"><dt>Added costs</dt><dd>+{gbp(budget.additions)}</dd></div>
              {budget.replaced > 0 && <div className="flex justify-between"><dt>Allowances removed</dt><dd>−{gbp(budget.replaced)}</dd></div>}
              {!budget.problems.length && <div className="flex justify-between font-semibold"><dt>Revised budget</dt><dd>{gbp(budget.total)}</dd></div>}
            </>}
            {offer?.after != null && (
              <>
                <div className="flex justify-between gap-3 text-muted"><dt>Max offer with the deal’s own refurb cost ({gbp(current)})</dt><dd className="shrink-0 tabular-nums">{price(offer.before)}</dd></div>
                <div className="flex justify-between gap-3 text-base font-semibold"><dt>Max offer after renovation</dt><dd className="shrink-0 tabular-nums">{price(offer.after)}</dd></div>
              </>
            )}
          </dl>
          <div className="mt-2 space-y-1 text-xs text-muted">
            {deal && budget.problems.map((problem,i)=><p key={i} className="text-amber-700">{problem}</p>)}
            {!deal && est.unpriced.length > 0 && <p className="text-amber-800">Not in the total, as no cost is set: {est.unpriced.join(', ')}.</p>}
            {est.unsure.length > 0 && <p>Not in the total, as you weren’t sure: {est.unsure.join(', ')}.</p>}
            {est.starting && <p>Some figures are starting estimates, not quotes. Set your own in Settings.</p>}
            {!deal && <p>Link this viewing to a deal to see the max offer.</p>}
            {offer?.missing.length > 0 && <p>Add {offer.missing.map((k) => MISSING[k]).join(' and ')} on the deal to see the max offer.</p>}
            {offer?.after != null && (
              <p>
                Most you can pay and leave no more than {gbp(buyBox.maxLeftIn)} in the deal.
                {offer.contingencyPct > 0 && ` Adds your ${Math.round(offer.contingencyPct * 100)}% contingency to the works.`}
                {offer.assumed && ` This deal keeps its first mortgage, which has no max offer, so this assumes you remortgage after ${offer.months} months.`}
              </p>
            )}
          </div>
          {onUse && !budget.problems.length && (
            <Button size="sm" className="mt-3" disabled={current === budget.total} onClick={() => onUse(budget.patch)}>
              {current === budget.total ? 'This is the deal’s refurb cost' : `Use ${gbp(budget.total)} as the deal’s refurb cost`}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
