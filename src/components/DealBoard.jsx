// Deals as a Kanban board, ClickUp 3.0 style: one column per stage, drag a card to move it.
// Stages are the owner's own (Settings › Rules › Deal stages, or edited here): Lead first and
// Dropped last are fixed, the ones between can be added, renamed, reordered and removed.
import { useState } from 'react';
import { useStore } from '../state/store.jsx';
import { dealStages } from '../lib/defaults.js';
import { gbpK } from '../lib/format.js';
import { navigate } from '../router.js';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import SignalTags from './SignalTags.jsx';
import { Tag, cx } from './ui.jsx';

const FIXED = ['Lead', 'Dropped'];

function stageBadgeClass(stage) {
  const s = String(stage || '').toLowerCase();
  if (s.includes('drop') || s.includes('lost') || s.includes('dead') || s.includes('reject')) {
    return 'bg-rose-600 text-white';
  }
  if (s.includes('offer') || s.includes('accept')) {
    return 'bg-emerald-600 text-white';
  }
  if (s.includes('refurb') || s.includes('refinanc') || s.includes('complet')) {
    return 'bg-teal text-white';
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

export default function DealBoard({ rows }) {
  const { settings, setSettings, updateDeal, deals } = useStore();
  const stages = dealStages(settings);
  const [over, setOver] = useState(null);
  const [menu, setMenu] = useState(null);
  const middle = stages.slice(1, -1);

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
    if (stages.includes(name.trim())) return window.alert('There is already a stage with that name.');
    saveMiddle(middle.map((x) => (x === s ? name.trim() : x)));
    for (const d of deals.filter((x) => x.stage === s)) updateDeal(d.id, { stage: name.trim() });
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
        {stages.map((stage) => {
          const cards = rows.filter((r) => (stages.includes(r.deal.stage) ? r.deal.stage : 'Lead') === stage);
          const asking = cards.reduce((t, r) => t + (Number(r.deal.askingPrice) || 0), 0);
          const editable = !FIXED.includes(stage);
          return (
            <section
              key={stage}
              aria-label={`${stage} stage`}
              onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => drop(e, stage)}
              className={cx(
                'flex w-[252px] shrink-0 snap-start flex-col rounded-xl border bg-paper/75 transition-colors',
                over === stage ? 'border-teal bg-teal-soft/40' : 'border-line',
              )}
            >
              <header className="relative flex items-start justify-between gap-1.5 border-b border-line/80 px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className={cx('inline-flex max-w-full items-center truncate rounded-md px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider leading-tight', stageBadgeClass(stage))}>
                      {stage}
                    </h3>
                    <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full border border-line bg-white px-1.5 text-[11px] font-semibold tabular-nums text-muted">
                      {cards.length}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-medium tabular-nums text-muted">{asking ? `${gbpK(asking)} asking` : '\u00a0'}</div>
                </div>
                {editable && (
                  <button
                    type="button"
                    aria-label={`Stage options for ${stage}`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink"
                    onClick={(e) => { e.stopPropagation(); setMenu(menu === stage ? null : stage); }}
                  >
                    ⋯
                  </button>
                )}
                {menu === stage && (
                  <div role="menu" className="absolute right-2 top-8 z-20 w-40 rounded-xl border border-line bg-white py-1 text-[13px] shadow-float" onClick={(e) => e.stopPropagation()}>
                    <MenuItem onClick={() => { setMenu(null); rename(stage); }}>Rename</MenuItem>
                    <MenuItem disabled={middle.indexOf(stage) === 0} onClick={() => { setMenu(null); move(stage, -1); }}>Move left</MenuItem>
                    <MenuItem disabled={middle.indexOf(stage) === middle.length - 1} onClick={() => { setMenu(null); move(stage, 1); }}>Move right</MenuItem>
                    <MenuItem danger onClick={() => { setMenu(null); remove(stage); }}>Remove stage</MenuItem>
                  </div>
                )}
              </header>
              <div className="flex min-h-[110px] flex-1 flex-col gap-1.5 p-2">
                {cards.map(({ deal, a }) => {
                  const hasSignals = deal.signals?.length > 0 || Number(deal.listedDays) >= 90 || ['E', 'F', 'G'].includes(deal.epc);
                  return (
                    <article
                      key={deal.id}
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData('text/deal', deal.id); e.dataTransfer.effectAllowed = 'move'; }}
                      onClick={() => navigate(`/deal/${deal.id}`)}
                      className="group cursor-grab rounded-xl border border-line bg-white p-2.5 shadow-card transition hover:border-teal/40 hover:shadow-card-hover active:cursor-grabbing"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <a
                          href={`#/deal/${deal.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink group-hover:text-teal hover:underline"
                        >
                          {deal.address}
                        </a>
                        <span
                          className={cx(
                            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ring-1 ring-inset',
                            a.needsAppraisal
                              ? 'bg-paper text-muted ring-line'
                              : a.score >= 70
                                ? 'bg-lime text-ink ring-lime/70'
                                : a.score >= 50
                                  ? 'bg-teal-soft text-teal ring-teal/20'
                                  : 'bg-rose-50 text-rose-700 ring-rose-200',
                          )}
                        >
                          {a.needsAppraisal ? '—' : a.score}
                        </span>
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
                          <dd className={cx('truncate font-semibold tabular-nums', !a.needsAppraisal && a.brr.moneyLeftIn <= 0 ? 'text-teal' : 'text-ink')}>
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
                      {(!a.passes || deal.sample || hasSignals) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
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
                })}
                {!cards.length && <p className="px-1 py-4 text-center text-xs text-muted">Drag deals here</p>}
              </div>
            </section>
          );
        })}
        <button
          type="button"
          onClick={addStage}
          className="flex w-[164px] shrink-0 snap-start items-start justify-center rounded-xl border border-dashed border-line bg-white/40 px-3 py-3 text-xs font-semibold text-muted transition hover:border-teal/50 hover:bg-white hover:text-ink"
        >
          + Add stage
        </button>
      </div>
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
