import { useState } from 'react';
import { Button, Select, Toggle } from '../../components/ui.jsx';
import { stageRecipe } from '../../lib/recipeStarts.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { writeLocalStageMeta } from '../stageMeta.js';
import FormModal from './FormModal.jsx';

export function StageRecipes({ ids, onChange }) {
  const choices = useLoad(() => api.get('/api/recipes'), 'column-recipes');
  const available = (choices.data || []).filter(stageRecipe);
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">When a deal enters this stage</legend>
      <p className="text-xs text-muted">
        Choose reusable manual recipes without required questions. Only enabled recipes run.{' '}
        <a className="underline" href="#/recipes/marketplace">
          Browse examples
        </a>
      </p>
      <ErrorNotice error={choices.error} onRetry={choices.reload} />
      {choices.loading ? (
        <Loading />
      ) : (
        available.map((r) => (
          <Toggle
            key={r.id}
            label={r.name + (r.enabled ? '' : ' · disabled')}
            checked={ids.includes(r.id)}
            onChange={(on) => onChange(on ? [...ids, r.id] : ids.filter((id) => id !== r.id))}
          />
        ))
      )}
      {choices.data &&
        ids
          .filter((id) => !available.some((r) => r.id === id))
          .map((id) => (
            <Toggle
              key={id}
              label="Unavailable recipe · untick to detach"
              checked
              onChange={() => onChange(ids.filter((v) => v !== id))}
            />
          ))}
    </fieldset>
  );
}

export function StageRecipeSettings({ stages }) {
  const [stage, setStage] = useState(null);
  const [ids, setIds] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true);
    try {
      const meta = (await api.get('/api/config/settings')).deal_stage_meta || {};
      const next = { ...meta, [stage]: { ...meta[stage], recipeIds: ids } };
      await api.put('/api/config/settings/deal_stage_meta', { value: next });
      writeLocalStageMeta(next);
      setStage(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function choose(name) {
    setStage(name);
    setIds(null);
    setError(null);
    setBusy(true);
    try {
      const meta = (await api.get('/api/config/settings')).deal_stage_meta;
      setIds(meta?.[name]?.recipeIds || []);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button onClick={() => choose(stages[0])}>Stage recipes</Button>
      {stage && (
        <FormModal
          title="Stage recipes"
          save={save}
          disabled={!ids}
          onClose={() => setStage(null)}
          error={error}
          busy={busy}
        >
          <Select
            label="Stage"
            value={stage}
            disabled={busy}
            options={stages.map((s) => ({ value: s, label: s }))}
            onChange={choose}
            hint="Save each stage separately."
          />
          {ids && <StageRecipes ids={ids} onChange={setIds} />}
        </FormModal>
      )}
    </>
  );
}
