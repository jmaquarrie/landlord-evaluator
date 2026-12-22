// Deals as a Kanban board, ClickUp 3.0 style: one column per stage, drag a card to move it.
// Stages are the owner's own (Settings › Rules › Deal stages, or edited here): Lead first and
// Dropped last are fixed, the ones between can be added, renamed, reordered and removed.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { closedByDefault, isLossStage } from '../lib/dealRetention.js';
import { dealStages } from '../lib/defaults.js';
import { gbpK } from '../lib/format.js';
import { navigate } from '../router.js';
import { api, serverConfigured } from '../os/api.js';
import { useSession } from '../os/session.jsx';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import { ErrorNotice } from '../os/components.jsx';
import SignalTags from './SignalTags.jsx';
import { Button, Modal, Tag, TextInput, cx } from './ui.jsx';

const FIXED = ['Lead', 'Dropped'];
const META_STORAGE_KEY = 'nectaros:deal_stage_meta';

const COLUMN_TINTS = [
  'bg-slate-50/80 border-slate-200/80',
  'bg-indigo-50/50 border-indigo-200/70',
  'bg-sky-50/50 border-sky-200/70',
  'bg-amber-50/50 border-amber-200/70',
  'bg-emerald-50/50 border-emerald-200/70',
  'bg-brand-50/50 border-brand-200/70',
  'bg-rose-50/50 border-rose-200/70',
];

function readLocalStageMeta() {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStageMeta(meta) {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Private browsing may limit storage.
  }
}

function stageBadgeClass(stage) {
  const s = String(stage || '').toLowerCase();
  if (s.includes('drop') || s.includes('lost') || s.includes('dead') || s.includes('reject')) {
    return 'bg-rose-600 text-white';
  }
  if (s.includes('offer') || s.includes('accept')) {
    return 'bg-emerald-600 text-white';
  }
  if (s.includes('refurb') || s.includes('refinanc') || s.includes('complet')) {
    return 'bg-brand text-white';
  }
  if (s.includes('view')) {
    return 'bg-amber-500 text-white';
  }
  if (s.includes('analys') || s.includes('review') || s.includes('research') || s.includes('screen') || s.includes('shortlist')) {
    return 'bg-indigo-600 text-white';
  }
  if (s.includes('lead') || s.includes('new') || s.includes('inbox')) {
    return 'bg-slate-700 text-white';
  }
  return 'bg-indigo-600 text-white';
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

function ScoreRing({ score, needsAppraisal, overlaid = false }) {
  const numeric = Number.isFinite(Number(score)) ? Math.max(0, Math.min(100, Number(score))) : 0;
  const r = 13;
  const circ = 2 * Math.PI * r;
  const offset = needsAppraisal ? circ : circ * (1 - numeric / 100);
  const strokeColor = needsAppraisal
    ? '#CBD5E1'
    : numeric >= 70
      ? '#059669'
      : numeric >= 50
        ? '#C2410C'
        : '#E11D48';
  const textColor = needsAppraisal
    ? 'text-muted'
    : numeric >= 70
      ? 'text-emerald-700'
      : numeric >= 50
        ? 'text-brand'
        : 'text-rose-700';

  return (
    <span
      title={needsAppraisal ? 'Needs appraisal' : `Deal score ${numeric}/100`}
      className={cx(
        'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
        overlaid ? 'bg-white/95 shadow-sm ring-1 ring-black/5 backdrop-blur-[2px]' : 'bg-white',
      )}
    >
      <svg viewBox="0 0 32 32" className="h-8 w-8 -rotate-90" aria-hidden="true">
        <circle cx="16" cy="16" r={r} fill="none" stroke="#E6EAF0" strokeWidth="3" />
        <circle
          cx="16"
          cy="16"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={cx('absolute text-[10.5px] font-bold leading-none tabular-nums', textColor)}>
        {needsAppraisal ? '—' : Math.round(numeric)}
      </span>
    </span>
  );
}

function DealCard({ deal, a }) {
  const [brokenImg, setBrokenImg] = useState(false);
  const thumb = !brokenImg ? dealThumbUrl(deal) : null;
  const hasSignals = deal.signals?.length > 0 || Number(deal.listedDays) >= 90 || ['E', 'F', 'G'].includes(deal.epc);
  const directMortgage = deal.purchaseMode === 'mortgage' || deal.brr?.purchaseMode === 'mortgage';

  return (
    <article
      draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/deal', deal.id); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={() => navigate(`/deal/${deal.id}`)}
      className="group cursor-grab rounded-xl border border-line bg-white p-2.5 shadow-card transition hover:border-brand/40 hover:shadow-card-hover active:cursor-grabbing"
    >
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
          className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink group-hover:text-brand hover:underline"
        >
          {deal.address}
        </a>
        {!thumb && <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} />}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted">
        {[deal.postcode, deal.beds != null && `${deal.beds} bed`, deal.baths != null && `${deal.baths} bath`, deal.propertyType].filter(Boolean).join(' · ')}
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-paper/70 px-2 py-1 text-[11px]">
        <div className="min-w-0">
          <dt className="text-[10px] font-medium text-muted">Asking</dt>
          <dd className="truncate font-semibold tabular-nums text-ink">{gbpK(deal.askingPrice)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[10px] font-medium text-muted">Left in</dt>
          <dd className={cx('truncate font-semibold tabular-nums', !a.needsAppraisal && a.brr.moneyLeftIn <= 0 ? 'text-brand' : 'text-ink')}>
            {a.needsAppraisal ? '—' : gbpK(a.brr.moneyLeftIn)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[10px] font-medium text-muted">Cashflow</dt>
          <dd className={cx('truncate font-semibold tabular-nums', !a.needsAppraisal && a.monthly < 0 ? 'text-rose-700' : 'text-ink')}>
            {a.needsAppraisal ? '—' : gbpK(a.monthly)}
          </dd>
        </div>
      </dl>
      {(!a.passes || deal.sample || hasSignals || directMortgage) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {directMortgage && <Tag tone="info" className="px-1.5 py-0.5 text-[10px]">Direct Mortgage</Tag>}
          {deal.sample && <Tag className="px-1.5 py-0.5 text-[10px]">Sample</Tag>}
          {!a.passes && (
            <Tag tone={a.needsAppraisal ? 'info' : 'warning'} className="px-1.5 py-0.5 text-[10px]">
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
  const [menu, setMenu] = useState(null);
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
    setStageMeta(nextMeta);
    writeLocalStageMeta(nextMeta);
    if (hasServer && session.status === 'ready' && session.isOwner) {
      await api.put('/api/config/settings/deal_stage_meta', { value: nextMeta });
    }
  };

  const openColumnSettings = (stage) => {
    const existing = stageMeta?.[stage] || {};
    setColForm({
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
        closed: Boolean(colForm.closed),
        won: Boolean(colForm.won),
      };
      const nextMeta = { ...stageMeta };
      if (completionPct === null && !nextEntry.closed && !nextEntry.won && !closedByDefault(editingCol)) {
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
  const addStage = () => {
    const name = window.prompt('Name the new stage (it goes before Dropped)');
    if (!name?.trim()) return;
    if (stages.includes(name.trim())) return window.alert('There is already a stage with that name.');
    saveMiddle([...middle, name.trim()]);
  };
  const rename = (s) => {
    const name = window.prompt(`Rename "${s}" to`, s);
    if (!name?.trim() || name.trim() === s) return;
    const nextName = name.trim();
    if (stages.includes(nextName)) return window.alert('There is already a stage with that name.');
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
      title: 'Remove stage',
      message: inIt.length ? `Remove "${s}"? Its ${inIt.length} deal${inIt.length === 1 ? '' : 's'} move to "${to}".` : `Remove "${s}"?`,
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
  const drop = (e, stage) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData('text/deal');
    const deal = deals.find((d) => d.id === id);
    if (deal && deal.stage !== stage) updateDeal(id, { stage });
  };

  return (
    <div className="-mx-1 snap-x snap-mandatory overflow-x-auto pb-2" onClick={() => setMenu(null)}>
      <div className="flex min-w-max gap-2.5 px-1">
        {stages.map((stage, idx) => {
          const meta = {closed:closedByDefault(stage), won:stage==='Refinanced', ...stageMeta?.[stage]};
          const cards = rows.filter(({deal})=>{
            if ((stages.includes(deal.stage) ? deal.stage : 'Lead')!==stage) return false;
            const entered=deal.decisions?.findLast(d=>d.to===stage)?.at || deal.createdAt;
            return !meta.closed || !(Date.parse(entered)<Date.now()-14*86400000);
          });
          if(folded.has(stage)) return <button key={stage} aria-expanded="false" onClick={()=>fold(stage)}
            className="flex w-10 shrink-0 flex-col items-center gap-3 rounded-xl border border-line bg-white py-3 text-xs font-semibold">
            <span>›</span><span className="[writing-mode:vertical-rl]">{stage} · {cards.length}</span>
          </button>;
          const asking = cards.reduce((t, r) => t + (Number(r.deal.askingPrice) || 0), 0);
          const editable = !FIXED.includes(stage);
          const hasPct = meta?.completionPct !== undefined && meta?.completionPct !== null && meta?.completionPct !== '';
          const tint = COLUMN_TINTS[idx % COLUMN_TINTS.length];
          return (
            <section
              key={stage}
              aria-label={`${stage} stage`}
              onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => drop(e, stage)}
              className={cx(
                'flex w-[252px] shrink-0 snap-start flex-col rounded-xl border transition-colors',
                over === stage ? 'border-brand bg-brand-soft/50 ring-1 ring-brand/30' : tint,
              )}
            >
              <header className="relative flex items-start justify-between gap-1.5 border-b border-line/70 px-2.5 py-2">
                <button aria-label={'Collapse '+stage} aria-expanded="true" onClick={()=>fold(stage)} className="px-1 text-lg leading-5">‹</button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <h3 className={cx('inline-flex max-w-full items-center gap-1 truncate rounded-md px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider leading-tight', stageBadgeClass(stage))}>
                      <span className="truncate">{stage}</span>
                      <span className="tabular-nums opacity-90">({cards.length})</span>
                    </h3>
                    {hasPct && (
                      <span
                        title={`${meta.completionPct}% completion`}
                        className="inline-flex h-5 shrink-0 items-center rounded-full border border-line bg-white/90 px-1.5 text-[10px] font-semibold tabular-nums text-ink"
                      >
                        {meta.completionPct}%
                      </span>
                    )}
                    {meta?.won && (
                      <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-emerald-100 px-1.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-500/25">
                        Won
                      </span>
                    )}
                    {meta?.closed && (
                      <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-slate-200/80 px-1.5 text-[10px] font-semibold text-slate-700">
                        Closed
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] font-medium tabular-nums text-muted">{asking ? `${gbpK(asking)} asking` : '\u00a0'}</div>
                </div>
                <button
                  type="button"
                  aria-label={`Stage options for ${stage}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white/80 hover:text-ink"
                  onClick={(e) => { e.stopPropagation(); setMenu(menu === stage ? null : stage); }}
                >
                  ⋯
                </button>
                {menu === stage && (
                  <div role="menu" className="absolute right-2 top-8 z-20 w-44 rounded-xl border border-line bg-white py-1 text-[13px] shadow-float" onClick={(e) => e.stopPropagation()}>
                    <MenuItem onClick={() => { setMenu(null); openColumnSettings(stage); }}>Column settings</MenuItem>
                    {editable && (
                      <>
                        <MenuItem onClick={() => { setMenu(null); rename(stage); }}>Rename</MenuItem>
                        <MenuItem disabled={middle.indexOf(stage) === 0} onClick={() => { setMenu(null); move(stage, -1); }}>Move left</MenuItem>
                        <MenuItem disabled={middle.indexOf(stage) === middle.length - 1} onClick={() => { setMenu(null); move(stage, 1); }}>Move right</MenuItem>
                        <MenuItem danger onClick={() => { setMenu(null); remove(stage); }}>Remove stage</MenuItem>
                      </>
                    )}
                  </div>
                )}
              </header>
              <div className="flex min-h-[110px] flex-1 flex-col gap-1.5 p-2">
                {cards.map(({ deal, a }) => (
                  <DealCard key={deal.id} deal={deal} a={a} />
                ))}
                {!cards.length && <p className="px-1 py-4 text-center text-xs text-muted">Drag deals here</p>}
              </div>
            </section>
          );
        })}
        <button
          type="button"
          onClick={addStage}
          className="flex w-[164px] shrink-0 snap-start items-start justify-center rounded-xl border border-dashed border-line bg-white/40 px-3 py-3 text-xs font-semibold text-muted transition hover:border-brand/50 hover:bg-white hover:text-ink"
        >
          + Add stage
        </button>
      </div>

      {editingCol && (
        <Modal
          open
          title={`Column settings · ${editingCol}`}
          onClose={() => !savingCol && setEditingCol(null)}
          footer={
            <>
              <Button disabled={savingCol} onClick={() => setEditingCol(null)}>Cancel</Button>
              <Button variant="primary" disabled={savingCol} onClick={saveColumnSettings}>
                {savingCol ? 'Saving…' : 'Save settings'}
              </Button>
            </>
          }
        >
          <form onSubmit={saveColumnSettings} className="space-y-3 text-left">
            <ErrorNotice error={colError} />
            <TextInput
              label="% completion (0–100)"
              type="number"
              min={0}
              max={100}
              step={1}
              placeholder="e.g. 50"
              info="Optional progress percentage displayed on this column."
              value={colForm.completionPct}
              onChange={(v) => setColForm((f) => ({ ...f, completionPct: v }))}
            />
            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand"
                checked={colForm.closed}
                onChange={(e) => setColForm((f) => ({ ...f, closed: e.target.checked }))}
              />
              <span>
                <span className="font-medium">Closed stage</span>
                <span className="block text-xs text-muted">Hide cards after 14 days in this stage.</span>
              </span>
            </label>
            {hasServer && isLossStage(editingCol) && colForm.closed && !colForm.won &&
              <p className="text-sm text-rose-800">After 14 days here, NectarOS automatically deletes deal photos and files, including existing uploads. Purchased properties and linked Drive originals are protected.</p>}
            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand"
                checked={colForm.won}
                onChange={(e) => setColForm((f) => ({ ...f, won: e.target.checked }))}
              />
              <span>
                <span className="font-medium">Won stage</span>
                <span className="block text-xs text-muted">Mark deals reaching this stage as won.</span>
              </span>
            </label>
          </form>
        </Modal>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, disabled, danger }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cx('block w-full px-3 py-1.5 text-left transition hover:bg-paper disabled:opacity-40', danger ? 'text-rose-700' : 'text-ink')}
    >
      {children}
    </button>
  );
}
