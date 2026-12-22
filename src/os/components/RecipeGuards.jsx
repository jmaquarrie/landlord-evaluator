// The safety score with what guards a run, and the AI helper for a call brief.
import { useState } from 'react';
import { Button, cx } from '../../components/ui.jsx';
import { recipeGuards, safetyScore } from '../../lib/recipeGuards.js';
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

/** Shown before a run starts: the score, anything that lowers it, and how the run is held in check. */
export function SafetySummary({ recipe, limits }) {
  const check = useLoad(() => api.post(`/api/recipes/${recipe.id}/validate`, {}), `validate:${recipe.id}:${recipe.version}`);
  const settings = useLoad(() => api.get('/api/settings/limits').catch(() => ({})), 'recipe-limits');
  const problems = [...(check.data?.errors || []), ...(check.data?.warnings || [])].map(text).filter(Boolean);
  return (
    <section aria-label="Safety" className="rounded-lg border border-line bg-paper/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {check.data ? <ScoreRing score={safetyScore(check.data)} /> : <span className="text-xs text-muted">{check.error ? 'Score unavailable' : 'Checking…'}</span>}
        <a href="#/settings/recipes" className="text-xs font-medium text-brand hover:underline">Change in Settings</a>
      </div>
      {problems.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 rounded-md bg-amber-50 py-1.5 pl-6 pr-2 text-xs text-amber-900">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">
        {recipeGuards(recipe, { settings: settings.data || {}, limits }).map((g) => (
          <div key={g.label}>
            <dt className="font-semibold text-ink">{g.label}</dt>
            <dd className="leading-snug text-muted">{g.detail}</dd>
          </div>
        ))}
      </dl>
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
            <Button variant="ghost" onClick={() => { onChange(before.from); setBefore(null); }}>Undo</Button>
            <span className="text-xs text-muted">Check it before you save.</span>
          </>
        )}
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}
