// Deals as a Kanban board, HubSpot style: one column per stage, drag a card to move it.
// Stages are the owner's own (Settings › Rules › Deal stages, or edited here): Lead first and
// Dropped last are fixed, the ones between can be added, renamed, reordered and removed.
import { useState } from 'react';
import { useStore } from '../state/store.jsx';
import { dealStages } from '../lib/defaults.js';
import { gbpK } from '../lib/format.js';
import { navigate } from '../router.js';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import { Tag, cx } from './ui.jsx';

const FIXED = ['Lead', 'Dropped'];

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
    <div className="-mx-1 overflow-x-auto pb-3" onClick={() => setMenu(null)}>
      <div className="flex min-w-max gap-3 px-1">
        {stages.map((stage) => {
          const cards = rows.filter((r) => (stages.includes(r.deal.stage) ? r.deal.stage : 'Lead') === stage);
          const asking = cards.reduce((t, r) => t + (Number(r.deal.askingPrice) || 0), 0);
          const editable = !FIXED.includes(stage);
          return (
            <section key={stage} aria-label={`${stage} stage`}
              onDragOver={(e) => { e.preventDefault(); setOver(stage); }} onDragLeave={() => setOver((o) => (o === stage ? null : o))} onDrop={(e) => drop(e, stage)}
              className={cx('flex w-[272px] shrink-0 flex-col rounded-lg border bg-paper/70', over === stage ? 'border-teal bg-teal-soft/40' : 'border-line')}>
              <header className="relative flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-xs font-semibold uppercase tracking-wide text-ink">{stage}</h3>
                    <span className="rounded-full bg-white px-1.5 text-xs font-medium text-muted">{cards.length}</span>
                  </div>
                  <div className="text-[11px] text-muted">{asking ? `${gbpK(asking)} asking` : ' '}</div>
                </div>
                {editable && (
                  <button type="button" aria-label={`Stage options for ${stage}`} className="rounded px-1.5 text-muted hover:bg-white hover:text-ink"
                    onClick={(e) => { e.stopPropagation(); setMenu(menu === stage ? null : stage); }}>⋯</button>
                )}
                {menu === stage && (
                  <div role="menu" className="absolute right-2 top-9 z-20 w-40 rounded-lg border border-line bg-white py-1 text-sm shadow-lg" onClick={(e) => e.stopPropagation()}>
                    <MenuItem onClick={() => { setMenu(null); rename(stage); }}>Rename</MenuItem>
                    <MenuItem disabled={middle.indexOf(stage) === 0} onClick={() => { setMenu(null); move(stage, -1); }}>Move left</MenuItem>
                    <MenuItem disabled={middle.indexOf(stage) === middle.length - 1} onClick={() => { setMenu(null); move(stage, 1); }}>Move right</MenuItem>
                    <MenuItem danger onClick={() => { setMenu(null); remove(stage); }}>Remove stage</MenuItem>
                  </div>
                )}
              </header>
              <div className="flex min-h-[120px] flex-1 flex-col gap-2 p-2">
                {cards.map(({ deal, a }) => (
                  <article key={deal.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/deal', deal.id); e.dataTransfer.effectAllowed = 'move'; }}
                    onClick={() => navigate(`/deal/${deal.id}`)}
                    className="cursor-grab rounded-md border border-line bg-white p-3 shadow-sm transition hover:border-teal/50 hover:shadow active:cursor-grabbing">
                    <div className="flex items-start justify-between gap-2">
                      <a href={`#/deal/${deal.id}`} onClick={(e) => e.stopPropagation()} className="text-sm font-semibold leading-snug text-ink hover:underline">{deal.address}</a>
                      <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums', a.needsAppraisal ? 'bg-paper text-muted' : a.score >= 70 ? 'bg-lime text-ink' : a.score >= 50 ? 'bg-teal-soft text-teal' : 'bg-paper text-muted')}>{a.needsAppraisal?'—':a.score}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-muted">{[deal.postcode, deal.beds!=null && `${deal.beds} bed`, deal.baths!=null && `${deal.baths} bath`, deal.propertyType].filter(Boolean).join(' · ')}</div>
                    <dl className="mt-2 grid grid-cols-3 gap-1 text-[11px]">
                      <div><dt className="text-muted">Asking</dt><dd className="font-medium tabular-nums">{gbpK(deal.askingPrice)}</dd></div>
                      <div><dt className="text-muted">Left in</dt><dd className="font-medium tabular-nums">{a.needsAppraisal?'—':gbpK(a.brr.moneyLeftIn)}</dd></div>
                      <div><dt className="text-muted">Cashflow</dt><dd className={cx('font-medium tabular-nums', !a.needsAppraisal && a.monthly < 0 && 'text-rose-700')}>{a.needsAppraisal?'—':gbpK(a.monthly)}</dd></div>
                    </dl>
                    {!a.passes && <div className="mt-2"><Tag tone="warning">{a.needsAppraisal?'Needs appraisal':'Misses buy box'}</Tag></div>}
                  </article>
                ))}
                {!cards.length && <p className="px-1 py-4 text-center text-xs text-muted">Drag deals here</p>}
              </div>
            </section>
          );
        })}
        <button type="button" onClick={addStage} className="flex w-[180px] shrink-0 items-start justify-center rounded-lg border border-dashed border-line px-3 py-3 text-sm font-medium text-muted hover:border-ink/30 hover:text-ink">
          + Add stage
        </button>
      </div>
    </div>
  );
}

function MenuItem({ children, onClick, disabled, danger }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}
      className={cx('block w-full px-3 py-1.5 text-left hover:bg-paper disabled:opacity-40', danger ? 'text-rose-700' : 'text-ink')}>
      {children}
    </button>
  );
}
