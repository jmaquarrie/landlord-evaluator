// The safety score with what guards a run, and the AI helper for a call brief.
import { OwnerOnly } from '../session.jsx';
import { useState } from 'react';
import { Button, Glyph, Heading, TextButton, cx } from '../../components/ui.jsx';
import { mergeChecks, recipeGuards, safetyScore } from '../../lib/recipeGuards.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';

export function ScoreRing({ score }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold text-ink">
      <span className={cx('h-5 w-5 shrink-0 rounded-full border-[3px]', score >= 90 ? 'border-emerald-500' : 'border-amber-500')} aria-hidden="true" />
      Safety score {score}%
    </span>
  );
}

const text = (problem) => (typeof problem === 'string' ? problem : problem?.message);

const RING = 2 * Math.PI * 15;
function BigScore({ score }) {
  const good = score >= 90;
  return (
    <span role="img" aria-label={`Safety score ${score}%`} className="relative inline-flex h-12 w-12 shrink-0 items-center justify-center">
      <svg viewBox="0 0 36 36" className={cx('absolute inset-0 -rotate-90', good ? 'text-emerald-600' : 'text-amber-500')} fill="none" strokeWidth="3.5" aria-hidden="true">
        <circle cx="18" cy="18" r="15" stroke="currentColor" opacity="0.2" />
        <circle cx="18" cy="18" r="15" stroke="currentColor" strokeLinecap="round" strokeDasharray={`${(RING * score) / 100} ${RING}`} />
      </svg>
      <span className="text-sm font-semibold tabular-nums text-ink">{score}</span>
    </span>
  );
}

/** Shown before a run starts: the score, anything to look at first, and what holds the run in check at a glance (F-428). */
export function SafetySummary({ recipe, limits, local }) {
  const server = useLoad(() => api.post(`/api/recipes/${recipe.id}/validate`, {}), `validate:${recipe.id}:${recipe.version}`);
  const check = { error: server.error, data: server.data && mergeChecks(server.data, local) };
  const settings = useLoad(() => api.get('/api/settings/limits').catch(() => ({})), 'recipe-limits');
  const problems = [...(check.data?.errors || []), ...(check.data?.warnings || [])].map(text).filter(Boolean);
  const guards = recipeGuards(recipe, { settings: settings.data || {}, limits });
  return (
    <section aria-label="Safety" className="rounded-lg border border-line p-3">
      <div className="flex items-center gap-3">
        {check.data && <BigScore score={safetyScore(check.data)} />}
        <div className="min-w-0 flex-1">
          <Heading>{!check.data ? (check.error ? 'Safety check unavailable' : 'Checking…') : problems.length ? `${problems.length} thing${problems.length === 1 ? '' : 's'} to check` : 'Safe to run'}</Heading>
          {check.data && !problems.length && <p className="text-xs text-muted">Nothing in the steps needs fixing.</p>}
        </div>
      </div>
      {problems.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-amber-800">
          {problems.map((p) => <li key={p} className="flex gap-2"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />{p}</li>)}
        </ul>
      )}
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-line pt-3 sm:grid-cols-4">
        {guards.map((g) => (
          <div key={g.label} className="min-w-0">
            <dt className="flex items-center gap-1.5 text-2xs text-muted"><Glyph name={g.icon} className={g.look ? 'text-amber-600' : 'text-brand'} />{g.label}</dt>
            <dd className={cx('mt-0.5 text-sm font-semibold leading-snug', g.look ? 'text-amber-800' : 'text-ink')}>{g.value}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-3 text-xs">
        <summary>What these mean</summary>
        <ul className="mt-1.5 space-y-1 text-muted">
          {guards.map((g) => <li key={g.label}><strong className="font-semibold text-ink">{g.label}:</strong> {g.detail}</li>)}
        </ul>
        <OwnerOnly><TextButton href="#/settings/recipes" className="mt-1.5 inline-block">Change in Settings</TextButton></OwnerOnly>
      </details>
    </section>
  );
}

/** Rewrites the brief with AI, in place, with a way back to the owner's own words. */
export function RefineBrief({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [before, setBefore] = useState(null);
  const refine = async () => {
    setBusy(true);
    setError(null);
    try {
      const { brief } = await api.post('/api/recipes/calls/refine-brief', { brief: value });
      setBefore({ from: value, to: brief });
      onChange(brief);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !String(value || '').trim()} onClick={refine}>{busy ? 'Refining…' : 'Refine with AI'}</Button>
        {before && value === before.to && !busy && (
          <>
            <Button onClick={() => { onChange(before.from); setBefore(null); }}>Undo</Button>
            <span className="text-xs text-muted">Check it before you save.</span>
          </>
        )}
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}
