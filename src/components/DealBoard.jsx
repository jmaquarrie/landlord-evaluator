import { StageRecipes } from '../os/components/StageRecipes.jsx';
// Deals as a Kanban board, ClickUp 3.0 style: one column per stage, drag a card to move it.
// Stages are the owner's own (Settings › Deals, or edited here): Lead first and
// Dropped last are fixed, the ones between can be added, renamed, reordered and removed.
import { canDragCards } from '../lib/holdToDrag.js';
import SideScroll from './SideScroll.jsx';
import { useEffect, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { closedByDefault, isLossStage } from '../lib/dealRetention.js';
import { readLocalStageMeta, writeLocalStageMeta } from '../os/stageMeta.js';
import { dealStages } from '../lib/defaults.js';
import { gbpK } from '../lib/format.js';
import { navigate } from '../router.js';
import { api, serverConfigured } from '../os/api.js';
import { useSession } from '../os/session.jsx';
import { dropPatch } from '../os/dropDeal.js';
import { confirmDialog, promptDialog } from '../os/ConfirmDialog.jsx';
import { ActionsMenu } from '../os/components.jsx';
import FormModal from '../os/components/FormModal.jsx';
import { ScoreRing } from './DealScore.jsx';
import SignalTags from './SignalTags.jsx';
import { Button, Dot, Heading, Tag, TextInput, cx, IconButton, Glyph, Toggle, Notice } from './ui.jsx';

const FIXED = ['Lead', 'Dropped'];

/** The colour of a stage's dot, from its words, because stages are your own. The words always say it too. */
export function stageTone(stage) {
  const s = String(stage || '').toLowerCase();
  if (/drop|lost|dead|reject/.test(s)) return 'danger';
  if (/offer|accept/.test(s)) return 'success';
  if (/refurb|refinanc|complet/.test(s)) return 'accent';
  if (/view/.test(s)) return 'warning';
  if (/lead|new|inbox/.test(s)) return 'info';
  return 'purple';
}

function dealThumbUrl(deal) {
  if (!deal) return null;
  if (typeof deal.photoUrl === 'string' && deal.photoUrl.trim()) return deal.photoUrl.trim();
  if (typeof deal.imageUrl === 'string' && deal.imageUrl.trim()) return deal.imageUrl.trim();
  if (typeof deal.image === 'string' && deal.image.trim()) return deal.image.trim();
  if (Array.isArray(deal.photos) && deal.photos.length > 0) {
    const first = deal.photos[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (first && typeof first.url === 'string' && first.url.trim()) return first.url.trim();
  }
  return null;
}

function StageHandle({ deal, move, highlight }) {
  const [drag, setDrag] = useState(null);
  useEffect(() => {
    if (!drag) return;
    const { area } = drag;
    const snap = area.style.scrollSnapType;
    area.style.scrollSnapType = 'none';
    let frame;
    const tick = () => {
      const { left, right } = area.getBoundingClientRect();
      const x = drag.x;
      area.scrollLeft += x < left + 48 ? -10 : x > right - 48 ? 10 : 0;
      highlight(stageAt(drag));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      area.style.scrollSnapType = snap;
      highlight(null);
    };
  }, [drag, highlight]);
  return <button type="button" className="mb-2 w-full touch-none select-none panel-inset p-2 text-xs lg:hidden"
    aria-label={'Drag to move ' + deal.address} onClick={e=>e.stopPropagation()}
    onPointerDown={e=>{
      const area=e.currentTarget.closest('.overflow-x-auto');
      if (!area || !e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({area,x:e.clientX,y:e.clientY});
    }}
    onPointerMove={e=>{if(drag && e.isPrimary){drag.x=e.clientX;drag.y=e.clientY;}}}
    onLostPointerCapture={()=>setDrag(null)}
    onPointerCancel={()=>setDrag(null)}
    onPointerUp={e=>{
      if (!drag || !e.isPrimary) return;
      const stage=stageAt({x:e.clientX,y:e.clientY});
      setDrag(null);
      if(stage) move(deal.id,stage);
    }}>{drag ? 'Release over a stage' : '⠿ Drag to move'}</button>;
}

function stageAt({x,y}) {
  return document.elementFromPoint(x,y)?.closest('[data-deal-stage]')?.dataset.dealStage || null;
}

function DealCard({ deal, a, move, highlight }) {
  const [brokenImg, setBrokenImg] = useState(false);
  const thumb = !brokenImg ? dealThumbUrl(deal) : null;
  const hasSignals = deal.signals?.length > 0 || Number(deal.listedDays) >= 90 || ['E', 'F', 'G'].includes(deal.epc);

  return (
    <article
      draggable={canDragCards()}
      onDragStart={(e) => { e.dataTransfer.setData('text/deal', deal.id); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={() => navigate(`/deal/${deal.id}`)}
      className="panel group cursor-grab p-3 sm:p-4 transition hover:border-edge hover:shadow-card active:cursor-grabbing"
    >
      <StageHandle deal={deal} move={move} highlight={highlight}/>
      {thumb && (
        <div className="relative mb-2 h-28 w-full overflow-hidden rounded-lg bg-paper">
          <img
            src={thumb}
            alt={deal.address || 'Property photo'}
            loading="lazy"
            onError={() => setBrokenImg(true)}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
          <div className="absolute right-1.5 top-1.5">
            <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} overlaid />
          </div>
        </div>
      )}
      <div className="flex items-start justify-between gap-2">
        <a
          href={`#/deal/${deal.id}`}
          onClick={(e) => e.stopPropagation()}
          className="line-clamp-2 text-sm font-semibold leading-snug text-ink hover:underline"
        >
          {deal.address}
          {deal.awaitingViewing&&<span className="block text-xs font-medium text-brand">Awaiting viewing booking</span>}
        </a>
        {!thumb && <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} />}
      </div>
      <div className="mt-0.5 truncate text-xs leading-snug text-muted">
        {[deal.postcode, deal.beds != null && `${deal.beds} bed`, deal.baths != null && `${deal.baths} bath`, deal.propertyType].filter(Boolean).join(' · ')}
      </div>
      <dl className="mt-2 space-y-1 text-xs">
        {[
          ['money', 'Asking', gbpK(deal.askingPrice)],
          ['home', 'Left in', a.needsAppraisal ? '—' : gbpK(a.brr.moneyLeftIn)],
          ['chart', 'Cashflow', a.needsAppraisal ? '—' : `${gbpK(a.monthly)}/mo`, !a.needsAppraisal && a.monthly < 0],
        ].map(([icon, label, value, bad]) => (
          <div key={label} className="flex items-center gap-1.5">
            <Glyph name={icon} className="text-muted/80" />
            <dt className="text-muted">{label}</dt>
            <dd className={cx('ml-auto truncate font-medium tabular-nums', bad ? 'text-rose-700' : 'text-ink')}>{value}</dd>
          </div>
        ))}
      </dl>
      {(!a.passes || deal.sample || hasSignals) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {deal.sample && <Tag>Sample</Tag>}
          {!a.passes && (
            <Tag tone={a.needsAppraisal ? 'info' : 'warning'}>
              {a.needsAppraisal ? 'Needs appraisal' : 'Misses buy box'}
            </Tag>
          )}
          {hasSignals && <SignalTags deal={deal} limit={2} />}
        </div>
      )}
    </article>
  );
}

export default function DealBoard({ rows }) {
  const { settings, setSettings, updateDeal, deals } = useStore();
  const session = useSession();
  const hasServer = serverConfigured();
  const stages = dealStages(settings);
  const [over, setOver] = useState(null);
  const [folded,setFolded]=useState(()=>{
    try {return new Set(JSON.parse(localStorage.getItem('nectaros:folded-stages') || '[]'));} catch {return new Set();}
  });
  const fold=stage=>{
    const next=new Set(folded);
    if(next.has(stage)) next.delete(stage); else next.add(stage);
    setFolded(next);
    try {localStorage.setItem('nectaros:folded-stages',JSON.stringify([...next]));} catch { /* private browsing */ }
  };
  const [stageMeta, setStageMeta] = useState(() => readLocalStageMeta());
  const [editingCol, setEditingCol] = useState(null);
  const [colForm, setColForm] = useState({ completionPct: '', closed: false, won: false });
  const [savingCol, setSavingCol] = useState(false);
  const [colError, setColError] = useState(null);
  const middle = stages.slice(1, -1);

  useEffect(() => {
    if (!hasServer || session.status !== 'ready') return undefined;
    let live = true;
    api.get('/api/config/settings')
      .then((all) => {
        if (!live) return;
        const remote = all?.deal_stage_meta;
        if (remote && typeof remote === 'object' && !Array.isArray(remote)) {
          setStageMeta(remote);
          writeLocalStageMeta(remote);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hasServer, session.status]);

  const persistStageMeta = async (nextMeta) => {
    if (hasServer && session.status === 'ready' && session.isAdmin) {
      await api.put('/api/config/settings/deal_stage_meta', { value: nextMeta });
    }
    setStageMeta(nextMeta);
    writeLocalStageMeta(nextMeta);
  };

  const openColumnSettings = (stage) => {
    const existing = stageMeta?.[stage] || {};
    setColForm({
      recipeIds: Array.isArray(existing.recipeIds) ? existing.recipeIds : [],
      completionPct:
        existing.completionPct !== undefined && existing.completionPct !== null && existing.completionPct !== ''
          ? String(existing.completionPct)
          : '',
      closed: existing.closed ?? closedByDefault(stage),
      won: existing.won ?? stage==='Refinanced',
    });
    setColError(null);
    setEditingCol(stage);
  };

  const saveColumnSettings = async (e) => {
    e.preventDefault();
    if (!editingCol) return;
    setSavingCol(true);
    setColError(null);
    try {
      const pctText = String(colForm.completionPct).trim();
      let completionPct = null;
      if (pctText !== '') {
        const n = Number(pctText);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          throw new Error('Completion % must be between 0 and 100.');
        }
        completionPct = Math.round(n);
      }
      const nextEntry = {
        ...(completionPct !== null ? { completionPct } : {}),
        ...(colForm.recipeIds.length ? { recipeIds: colForm.recipeIds } : {}),
        closed: Boolean(colForm.closed),
        won: Boolean(colForm.won),
      };
      const nextMeta = { ...stageMeta };
      if (!nextEntry.recipeIds && completionPct === null && !nextEntry.closed && !nextEntry.won && !closedByDefault(editingCol)) {
        delete nextMeta[editingCol];
      } else {
        nextMeta[editingCol] = nextEntry;
      }
      await persistStageMeta(nextMeta);
      setEditingCol(null);
    } catch (err) {
      setColError(err);
    } finally {
      setSavingCol(false);
    }
  };

  const saveMiddle = (next) => setSettings({ stages: next.map((s) => s.trim()).filter(Boolean) });
  const taken = (name) => stages.includes(name) && 'There is already a stage with that name.';
  const addStage = async () => {
    const name = await promptDialog({ title: 'New stage', label: 'Stage name', hint: 'It goes before Dropped.', confirmLabel: 'Add stage', validate: taken });
    if (name) saveMiddle([...middle, name]);
  };
  const rename = async (s) => {
    const nextName = await promptDialog({ title: `Rename ${s}`, label: 'Stage name', value: s, confirmLabel: 'Rename', validate: (name) => name !== s && taken(name) });
    if (!nextName || nextName === s) return;
    saveMiddle(middle.map((x) => (x === s ? nextName : x)));
    for (const d of deals.filter((x) => x.stage === s)) updateDeal(d.id, { stage: nextName });
    if (stageMeta[s]) {
      const nextMeta = { ...stageMeta, [nextName]: stageMeta[s] };
      delete nextMeta[s];
      persistStageMeta(nextMeta).catch(() => {});
    }
  };
  const remove = async (s) => {
    const inIt = deals.filter((x) => x.stage === s);
    const i = stages.indexOf(s);
    const to = stages[i - 1];
    if (!(await confirmDialog({
      title: `Remove “${s}”?`,
      message: inIt.length ? `Its ${inIt.length === 1 ? 'deal moves' : `${inIt.length} deals move`} to “${to}”.` : 'No deals are in it.',
      confirmLabel: 'Remove',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    for (const d of inIt) updateDeal(d.id, { stage: to });
    saveMiddle(middle.filter((x) => x !== s));
    if (stageMeta[s]) {
      const nextMeta = { ...stageMeta };
      delete nextMeta[s];
      persistStageMeta(nextMeta).catch(() => {});
    }
  };
  const move = (s, dir) => {
    const i = middle.indexOf(s);
    const j = i + dir;
    if (j < 0 || j >= middle.length) return;
    const next = [...middle];
    [next[i], next[j]] = [next[j], next[i]];
    saveMiddle(next);
  };
  const drop = async (e, stage) => {
    e.preventDefault();
    setOver(null);
    return moveDeal(e.dataTransfer.getData('text/deal'), stage);
  };
  const moveDeal = async (id, stage) => {
    const deal = deals.find((d) => d.id === id);
    if (!deal || deal.stage === stage) return;
    const patch = stage === 'Dropped' ? await dropPatch(deal) : { stage };
    if (patch) updateDeal(id, patch);
  };

  return (
    <SideScroll label="Scroll the pipeline sideways" className="snap-x snap-mandatory lg:snap-none">
      <div className="flex min-w-max divide-x divide-line border-y border-line lg:min-h-[calc(100dvh-10.5rem)]">
        {stages.map((stage) => {
          const meta = {closed:closedByDefault(stage), won:stage==='Refinanced', ...stageMeta?.[stage]};
          const cards = rows.filter(({deal})=>{
            if ((stages.includes(deal.stage) ? deal.stage : 'Lead')!==stage) return false;
            const entered=deal.decisions?.findLast(d=>d.to===stage)?.at || deal.createdAt;
            return !meta.closed || !(Date.parse(entered)<Date.now()-14*86400000);
          });
          if(folded.has(stage)) return <button key={stage} aria-expanded="false" onClick={()=>fold(stage)}
            className="flex w-10 shrink-0 flex-col items-center gap-3 py-3 text-xs font-medium hover:bg-paper">
            <Glyph name="right" className="text-muted" /><Dot tone={stageTone(stage)} /><span className="[writing-mode:vertical-rl]">{stage} · {cards.length}</span>
          </button>;
          const asking = cards.reduce((t, r) => t + (Number(r.deal.askingPrice) || 0), 0);
          const editable = !FIXED.includes(stage);
          const hasPct = meta?.completionPct !== undefined && meta?.completionPct !== null && meta?.completionPct !== '';
          return (
            <section
              key={stage} data-deal-stage={stage}
              aria-label={`${stage} stage`}
              onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => drop(e, stage)}
              className={cx('group/stage flex w-[264px] shrink-0 snap-start flex-col transition-colors', over === stage && 'bg-paper')}
            >
              <header className="flex items-center gap-1.5 px-3 py-2">
                <Dot tone={stageTone(stage)} />
                <Heading as="h2" size="label" className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-sm text-ink">{stage}</span> <span className="tabular-nums">{cards.length}</span>
                </Heading>
                {hasPct && <span title={`${meta.completionPct}% completion`} className="text-2xs tabular-nums text-muted">{meta.completionPct}%</span>}
                {meta?.won && <Tag tone="success">Won</Tag>}
                {meta?.closed && <Tag>Closed</Tag>}
                <span className="flex-1" />
                <IconButton icon="left" label={'Collapse '+stage} aria-expanded="true" onClick={()=>fold(stage)} className="opacity-0 focus:opacity-100 group-hover/stage:opacity-100 [@media(hover:none)]:opacity-100" />
                <ActionsMenu icon="more" label={`Stage options for ${stage}`} items={[
                  { label: 'Column settings', onClick: () => openColumnSettings(stage) },
                  ...(editable ? [
                    { label: 'Rename', onClick: () => rename(stage) },
                    { label: 'Move left', disabled: middle.indexOf(stage) === 0, onClick: () => move(stage, -1) },
                    { label: 'Move right', disabled: middle.indexOf(stage) === middle.length - 1, onClick: () => move(stage, 1) },
                    'divider',
                    { label: 'Remove stage', danger: true, onClick: () => remove(stage) },
                  ] : []),
                ]} />
              </header>
              <div className="flex min-h-[110px] flex-1 flex-col gap-2 px-2 pb-2">
                {cards.map(({ deal, a }) => (
                  <DealCard move={moveDeal} highlight={setOver} key={deal.id} deal={deal} a={a} />
                ))}
                {!cards.length && <p className="px-1 py-4 text-center text-xs text-muted">Drag deals here</p>}
              </div>
              <p className="border-t border-line px-3 py-2 text-xs text-muted lg:sticky lg:bottom-0 lg:bg-surface">{asking ? <><span className="font-medium tabular-nums text-ink">{gbpK(asking)}</span> asking</> : 'No asking prices'}</p>
            </section>
          );
        })}
        <div className="p-2"><Button onClick={addStage}>Add stage</Button></div>
      </div>

      {editingCol && (
        <FormModal title={`${editingCol} column`} onClose={() => setEditingCol(null)} save={saveColumnSettings} busy={savingCol} error={colError}>
          <TextInput label="How far along (%)" type="number" min={0} max={100} step={1} placeholder="50" info="Shows on the column, so you can see how close its deals are."
            value={colForm.completionPct} onChange={(v) => setColForm((f) => ({ ...f, completionPct: v }))} />
          <Toggle label="Deals here are won" checked={colForm.won} onChange={(won) => setColForm((f) => ({ ...f, won }))} />
          <Toggle label="Deals here are closed" hint="Hides a card after 14 days in this column." checked={colForm.closed} onChange={(closed) => setColForm((f) => ({ ...f, closed }))} />
          {hasServer && session.isAdmin && <StageRecipes ids={colForm.recipeIds} onChange={(recipeIds)=>setColForm(f=>({...f,recipeIds}))}/>}
          {hasServer && isLossStage(editingCol) && colForm.closed && !colForm.won &&
            <Notice tone="warning">After 14 days here, the deal’s photos and files are deleted, including ones already uploaded. Purchased properties and files in Google Drive are kept.</Notice>}
        </FormModal>
      )}
    </SideScroll>
  );
}
