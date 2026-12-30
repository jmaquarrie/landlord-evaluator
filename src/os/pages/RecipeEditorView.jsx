import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { todayIso } from '../format.js';
import { hashQuery, navigate } from '../../router.js';
import SendFrom from '../components/SendFrom.jsx';
import EnrolRecords from '../components/EnrolRecords.jsx';
import { TimelineStep } from '../components/SequenceBuilder.jsx';
import { isSequence } from '../../lib/sequence.js';
import { withRecordTags } from '../../lib/recipeTags.js';
import { isCommitStep, stepTargetIds, validateRecipeLocally } from '../../lib/recipeCheck.js';
import { afterList, placeStep } from '../../lib/recipeLists.js';
import { firstChoice, sendsTo, withPerson } from '../../lib/recipePeople.js';
import { routesForCard } from '../../lib/recipeRoutes.js';
import { summariseTrigger } from '../../lib/recipeStartText.js';
import RecipeStart from '../components/recipe/RecipeStart.jsx';
import StepEditor, { StepPicker } from '../components/recipe/StepEditor.jsx';
import { askName, isUnnamed, renameRecipe } from '../components/recipe/naming.js';
import { stepMeta, stepTheme } from '../components/recipe/stepCatalogue.jsx';
import { callHoursText, mergeChecks, safetyScore as scoreOf, stepsToContinue } from '../../lib/recipeGuards.js';
import { dealStages } from '../../lib/defaults.js';
import { RUN_FINISHED } from '../../lib/runWords.js';
import SendOverride from '../components/recipe/SendOverride.jsx';
import DuplicateRecipe from '../components/DuplicateRecipe.jsx';
import { eventType } from '../../lib/recipeStarts.js';
import { canonicalType, ruleAction, ruleWords, summariseStep } from '../../lib/recipeSteps.js';
import { isStepQuiet } from '../../lib/recipeQuiet.js';
import { ScoreRing } from '../components/RecipeGuards.jsx';
import { Button, Card, Chip, EmptyState, Glyph, Heading, IconButton, Input, Modal, Notice, Segmented, Select, Tag, TextArea, TextButton, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import FormModal, { More } from '../components/FormModal.jsx';
import { ActionsMenu, ErrorNotice, Loading, SkeletonDetail } from '../components.jsx';
import RecordOwner from '../components/RecordOwner.jsx';
import StartRunModal, { RecordAttachmentField } from '../components/StartRunModal.jsx';
import { LOCKED_SAFETY_RULES, blankRecipe } from '../../lib/recipeLockedRules.js';

const RecipeHistoryPanel = lazy(() => import('../components/RecipeHistoryPanel.jsx'));

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

function StepConnector({ onInsert, top = true, bottom = true, label = 'Insert step' }) {
  return (
    <div className="flex flex-col items-center">
      {top && <span className="h-3 w-px bg-line" aria-hidden="true" />}
      <IconButton icon="add" label={label} onClick={onInsert} />
      {bottom && <span className="h-3 w-px bg-line" aria-hidden="true" />}
    </div>
  );
}

function autoFixInsertApproval(recipe, targetStepId) {
  const steps = JSON.parse(JSON.stringify(recipe.steps || []));
  const idx = targetStepId ? steps.findIndex((s) => s.id === targetStepId) : steps.findIndex(isCommitStep);
  const insertAt = idx >= 0 ? idx : steps.length;
  const existingIds = new Set(steps.map((s) => s.id));
  let n = 1;
  while (existingIds.has(`approve_${n}`)) n += 1;
  const approvalId = `approve_${n}`;
  const target = steps[insertAt];

  const approvalStep = {
    id: approvalId,
    type: 'approval.ask',
    name: target ? `Approve: ${target.name || target.label || target.id}` : 'Owner approval',
    config: {
      title: target ? `Approve ${target.name || target.label || target.id}` : 'Approve booking / commitment',
      summary: 'Review details before confirming.',
      expiresInHours: 48,
      options: [],
    },
    ...(target ? { next: { onSuccess: target.id, onFailure: null, onExpired: null } } : {}),
  };

  if (target) {
    for (const s of steps) {
      if (s.next === target.id) s.next = approvalId;
      if (s.next && typeof s.next === 'object') {
        if (s.next.onSuccess === target.id) s.next.onSuccess = approvalId;
      }
      if (s.onSuccess === target.id) s.onSuccess = approvalId;
    }
  }
  steps.splice(insertAt, 0, approvalStep);
  return { ...recipe, steps };
}

/** Points everything that used a step's old reference at its new one. */
const renameStep = (steps, was, now) => JSON.parse(JSON.stringify(steps), (key, value) => {
  if (typeof value !== 'string') return value;
  if (value === was && !['id', 'type', 'name', 'label'].includes(key)) return now;
  return value.split(`steps.${was}.`).join(`steps.${now}.`);
});

/** A new recipe, or a one-shot that starts from a Marketplace recipe picked in the chooser. Nothing is saved yet. */
async function startingDraft(draft) {
  if (!draft?.from) return draft || blankRecipe();
  const { from, ...blank } = draft;
  const example = (await api.get('/api/recipes/marketplace')).find((r) => r.key === from);
  if (!example) return blank;
  return {
    ...blank,
    name: `${example.name} - ${todayIso()}`,
    description: example.description || '',
    attached_record_type: blank.attached_record_type || example.target || null,
    inputs: example.inputs,
    steps: example.steps,
    limits: { ...blank.limits, ...example.limits },
  };
}

// ================================================================= Draft with AI Modal

function DraftWithAiModal({ attached = {}, onClose, onDrafted }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const examples = [
    'Email 3 roofers for a quote on 12 Sample Street, wait 2 days for replies, call anyone who has not replied, then ask me to approve the best quote.',
    '14 days before a gas safety certificate expires, email the tenant and gas engineer with proposed timeslots, hold a tentative slot, and ask me to confirm.',
    'When a guest calls the cottage number asking about check-in or Wi-Fi, reply with property notes and log the call on the property file.',
    '60 days before a fixed term ends, ask the letting agent for the current market rent and the tenant’s plans, wait 7 days, then ask me whether to renew, raise the rent or give notice.',
    'When a tenant reports a repair by email, create a maintenance task, ask 2 contractors for a price, chase after 2 days, and ask me to approve one.',
    '30 days before landlord insurance renews, email the broker for 3 quotes, wait 5 days for replies, compare them, and put the cheapest matching cover on Today for me to approve.',
  ];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const draft = await api.post('/api/recipes/draft-from-prompt', { prompt: prompt.trim(), record_type: attached.type || undefined, record_id: attached.id || undefined });
      onDrafted(draft?.recipe || draft);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal title="Describe what you want" onClose={onClose} save={submit} busy={busy} saveLabel="Build it" busyLabel="Building…" needs={[!prompt.trim() && 'what should happen']} error={error}>
        <TextArea
          label="What should happen?"
          rows={4}
          placeholder="Get quotes from 3 plumbers for 12 Sample Street, follow up after 48 hours, and ask for my approval before booking."
          value={prompt}
          onChange={setPrompt}
          autoFocus
        />
        <More name="recipe-examples" label="Examples">
          <ul className="divide-y divide-line">
            {examples.map((ex) => (
              <li key={ex}><button type="button" onClick={() => setPrompt(ex)} className="w-full py-2 text-left text-sm text-ink hover:text-brand">{ex}</button></li>
            ))}
          </ul>
        </More>
        <p className="text-xs text-muted">You check the steps before anything runs. They replace any steps already here. <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/ai">Choose which AI does this</a></p>
    </FormModal>
  );
}

// ================================================================= Recipe Editor View

function LockedRulesModal({ onClose }) {
  return (
    <Modal open wide title="Rules that are always on" onClose={onClose}>
      <p className="mb-2 text-sm text-muted">Every recipe follows these. No recipe can switch them off.</p>
      <ul className="divide-y divide-line text-sm">
        {LOCKED_SAFETY_RULES.map((rule, i) => (
          <li key={rule.id} className="flex items-start gap-2 py-2">
            <Glyph name="check" className="mt-0.5 text-emerald-700" />
            <div className="min-w-0">
              <div className="font-semibold text-ink">{i + 1}. {rule.title}</div>
              <div className="text-muted">{rule.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function RecipeLimitsModal({ recipe, onChange, onClose }) {
  const limits = recipe.limits || {};
  const callHours = limits.callHours || { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] };
  const update = (fn) => onChange(fn);
  return (
    <Modal open title="Limits for this recipe" onClose={onClose}>
      <div className="space-y-3">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <TextInput
            label="Most it can agree to spend (£)"
            type="number"
            min="0"
            value={limits.maxSpendGBP ?? 0}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxSpendGBP: Number(v) || 0 } }))}
          />
          <TextInput
            label="Most calls it can make"
            type="number"
            min="0"
            value={limits.maxCallsPerRun ?? 5}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallsPerRun: Number(v) || 0 } }))}
          />
          <TextInput
            label="Longest call, in minutes"
            type="number"
            min="1"
            value={limits.maxCallMinutes ?? 8}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallMinutes: Number(v) || 1 } }))}
          />
          <TextInput
            label="Stop by itself after, in days"
            type="number"
            min="1"
            value={limits.expiresAfterDays ?? 14}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), expiresAfterDays: Number(v) || 1 } }))}
          />
        </div>
        <Toggle
          label="Can book or accept a price, once you say yes"
          checked={Boolean(limits.mayCommit)}
          onChange={(mayCommit) => update((r) => ({ ...r, limits: { ...(r.limits || {}), mayCommit } }))}
        />
        <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
          <Toggle
            label="Use the call hours in Settings"
            info="Turn this off to keep this recipe to shorter hours. A call must then fit both."
            checked={!limits.callHours}
            onChange={(on) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: on ? undefined : callHours } }))}
          />
          {limits.callHours && <><div className="grid gap-2.5 sm:grid-cols-2">
            <TextInput
              label="Start"
              type="time"
              value={callHours.start || '09:00'}
              onChange={(start) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, start } } }))}
            />
            <TextInput
              label="End"
              type="time"
              value={callHours.end || '18:00'}
              onChange={(end) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, end } } }))}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {WEEKDAYS.map((d) => {
              const on = (callHours.days || []).includes(d.value);
              return (
                <Chip active={on}
                  key={d.value}
                  onClick={() => {
                    const cur = callHours.days || [];
                    const nextDays = on ? cur.filter((x) => x !== d.value) : [...cur, d.value];
                    update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, days: nextDays } } }));
                  }}
                >
                  {d.label}
                </Chip>
              );
            })}
          </div></>}
        </div>
      </div>
    </Modal>
  );
}

function estimateRecipeCost(steps) {
  let total = 0;
  for (const s of steps || []) {
    const t = canonicalType(s.type);
    const mult = (s.forEach || s.config?.forEach) ? 3 : 1;
    if (t === 'call.place') total += 1.2 * mult;
    else if (t === 'sms.send') total += 0.08 * mult;
    else if (t === 'research.find') total += 0.15;
    else if (t === 'ai.decide' || t === 'if') total += 0.1;
    else if (t === 'email.send') total += 0.02 * mult;
  }
  return Math.max(0.1, Number(total.toFixed(2)));
}

function RecipeQuickSearch({ currentId }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open || loaded) return;
    api.get('/api/recipes').then((rows) => {
      setAll(Array.isArray(rows) ? rows : []);
      setLoaded(true);
    }).catch(() => {});
  }, [open, loaded]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const term = query.trim().toLowerCase();
  const matches = all
    .filter((r) => !term || String(r.name || '').toLowerCase().includes(term) || String(r.description || '').toLowerCase().includes(term))
    .slice(0, 8);

  return (
    <div ref={wrapRef} className="relative hidden md:block">
      <div className="flex h-8 w-full items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 text-xs focus-within:border-brand focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-soft sm:w-52">
        <Glyph name="search" className="h-3.5 w-3.5 shrink-0 text-muted" />
        <Input look="bare"
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          placeholder="Search recipes…"
          aria-label="Search recipes"
          className="w-full bg-transparent text-xs text-ink placeholder:text-muted focus:outline-none"
        />
      </div>
      {open && (
        <div className="panel-pop anim-pop absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] p-1.5">
          {matches.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-muted">{loaded ? 'No matching recipes.' : 'Loading recipes…'}</div>
          ) : (
            matches.map((r) => (
              <a
                key={r.id}
                href={`#/recipes/${encodeURIComponent(r.id)}`}
                onClick={() => { setOpen(false); setQuery(''); }}
                className={cx(
                  'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-paper',
                  r.id === currentId ? 'bg-brand-soft/60 font-semibold text-brand' : 'text-ink',
                )}
              >
                <span className="truncate">{r.name || 'Untitled recipe'}</span>
                <span className="shrink-0 text-2xs text-muted">{r.is_example ? 'Sample' : r.enabled === false ? 'Turned off' : ''}</span>
              </a>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** What the saved recipe does, in plain words. Written again after a save that changes it (F-551). */
function RecipeSummary({ recipe, dirty }) {
  const load = useLoad(() => api.post(`/api/recipes/${encodeURIComponent(recipe.id)}/summary`, {}), `recipe-summary:${recipe.id}:${recipe.version}`);
  const summary = load.data || recipe.ai_summary;
  if (!summary?.text && !load.loading) return null;
  return (
    <Card>
      <div className="flex items-center gap-2">
        <Heading as="h2" size="label">What this does</Heading>
        {summary?.source === 'ai' && <Tag tone="accent">AI</Tag>}
        {(load.loading || dirty) && summary?.text && <span className="text-xs text-muted">{load.loading ? 'Updating…' : 'Updates when you save'}</span>}
      </div>
      <p className="mt-1 text-sm leading-relaxed text-ink">{summary?.text || 'Writing a summary…'}</p>
    </Card>
  );
}

function RecipeEditorView({ recipeId, initialDraft, onSaved, onOpenRun }) {
  const isNew = !recipeId || recipeId === 'new';
  const [focus,setFocus]=useState(null);
  const [draftOpen,setDraftOpen]=useState(()=>isNew && hashQuery().draft==='ai');
  const load = useLoad(
    () => (isNew ? startingDraft(initialDraft) : api.get(`/api/recipes/${recipeId}`)),
    `${recipeId || 'new'}:${initialDraft ? 'draft' : 'std'}`,
  );

  const settingsLoad = useLoad(() => api.get('/api/settings/limits').catch(() => ({})), 'recipe-limits');
  const hermesLoad = useLoad(() => api.get('/api/hermes/config').catch(() => ({ agents: [] })), 'recipe-hermes-agents');
  const agents = hermesLoad.data?.agents || [];
  // A one shot runs once: afterwards the button carries it on through new steps, or runs it again.
  const oneShotRun = useLoad(async () => {
    if (isNew) return null;
    const last = (await api.get('/api/runs', { recipeId, limit: 20 })).find((r) => !r.dry_run);
    return last ? api.get(`/api/runs/${last.id}`) : null;
  }, `one-shot-run:${recipeId}`);
  const [recipe, setRecipe] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [validation, setValidation] = useState(null);
  const [pickerIndex, setPickerIndex] = useState(null);
  const [editingStepIdx, setEditingStepIdx] = useState(null);
  const [runTarget, setRunTarget] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [enrolling, setEnrolling] = useState(null);
  const [viewTab, setViewTab] = useState(() => {
    const t = hashQuery().tab;
    return t === 'history' || t === 'errors' ? t : 'steps';
  });
  const [historyCounts, setHistoryCounts] = useState(null);
  useEffect(() => {
    const onHash = () => {
      const t = hashQuery().tab;
      if (t === 'history' || t === 'errors' || t === 'steps') setViewTab(t);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useLoad(
    async () => {
      if (isNew || viewTab !== 'steps') return null;
      const data = await api.get(`/api/recipes/${encodeURIComponent(recipeId)}/history`, { include_dry_run: 'false', counts_only: 'true' });
      if (data?.counts) setHistoryCounts(data.counts);
      return data;
    },
    `recipe-history-counts:${recipeId}:${viewTab === 'steps'}`,
  );

  useEffect(() => {
    if (load.data) {
      setRecipe(JSON.parse(JSON.stringify(load.data)));
      setDirty(Boolean(initialDraft && isNew));
    }
  }, [load.data, initialDraft, isNew]);

  const updateRecipe = (fn) => {
    setRecipe((prev) => (typeof fn === 'function' ? fn(prev) : { ...prev, ...fn }));
    setDirty(true);
    setSavedMsg('');
  };

  useEffect(() => {
    if (!recipe) return undefined;
    const local = validateRecipeLocally(recipe);
    setValidation(local);
    if (!recipe.id) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api.post(`/api/recipes/${recipe.id}/validate`, { recipe })
        .then((res) => {
          if (!live || !res) return;
          setValidation(mergeChecks(res, local));
        })
        .catch(() => {
          if (live) setValidation(local);
        });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [recipe]);

  const save = async (launch=false) => {
    if (!recipe) return null;
    if(recipe.is_one_shot && (!recipe.attached_record_type || !recipe.attached_record_id)) {
      setError(new Error('Choose what it is for before saving.'));return null;
    }
    let toSave = recipe;
    if (isUnnamed(recipe.name)) {
      const name = await askName(recipe);
      if (!name) return null;
      toSave = { ...recipe, name: name.trim() };
      setRecipe(toSave);
    }
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const saved = recipe.id
        ? await api.put(`/api/recipes/${recipe.id}`, toSave)
        : await api.post('/api/recipes', toSave);
      setRecipe(saved);
      setDirty(false);
      setSavedMsg(`Saved v${saved.version}`);
      if(launch!==true) onSaved?.(saved);
      return saved;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const launchRunModal = async (dryRunMode, rerun = false) => {
    if (!dryRunMode && recipe?.attached_record_ids?.length > 1) return openEnrol();
    let targetId = recipe?.id;
    if (!targetId || dirty) {
      const saved = await save(true);
      if (!saved?.id) return;
      targetId = saved.id;
    }
    setRunTarget({ id: targetId, defaultDryRun: dryRunMode, rerun: !dryRunMode && rerun });
  };

  const openEnrol = async () => {
    const saved = recipe?.id && !dirty ? recipe : await save(true);
    if (saved?.id) setEnrolling(saved);
  };

  const lastRun = recipe?.is_one_shot ? oneShotRun.data : null;
  const lastStatus = lastRun?.run?.status;
  const stillGoing = Boolean(lastRun && !RUN_FINISHED.includes(lastStatus));
  const newSteps = lastRun && ['completed', 'failed'].includes(lastStatus) ? stepsToContinue(recipe.steps, lastRun.recipe?.steps) : [];

  const continueRun = async () => {
    if (dirty && !(await save(true))) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/runs/${lastRun.run.id}/continue`, {});
      onOpenRun(lastRun.run.id);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const forType = recipe?.attached_record_type || (recipe?.trigger?.kind === 'event' ? (eventType(recipe.trigger.event)?.record || recipe.trigger.recordType) : null) || null;
  const insertStepAt = (idx, stepDef) => {
    const existingIds = new Set((recipe.steps || []).map((s) => s.id));
    const base = stepDef.type.split('.')[0];
    let n = 1;
    while (existingIds.has(`${base}_${n}`)) n += 1;
    const newStep = {
      id: `${base}_${n}`,
      type: stepDef.type,
      name: stepDef.label,
      config: withRecordTags(JSON.parse(JSON.stringify(stepDef.defaultConfig || {})), forType, (recipe.steps || []).slice(0, idx)),
    };
    // Two steps with the same name can't be told apart when a later one points back at them.
    const names = new Set((recipe.steps || []).map((s) => s.name || s.label));
    for (let again = 2; names.has(newStep.name); again += 1) newStep.name = `${stepDef.label} ${again}`;
    newStep.label = newStep.name;
    const earlier = (recipe.steps || []).slice(0, idx);
    if (sendsTo(newStep)) newStep.config = withPerson(newStep, firstChoice(newStep, earlier, recipe.inputs || [], forType, placeStep(recipe.steps || [], idx, newStep))).config;
    // After a message to several people, wait for their replies and nobody else's.
    const sent = earlier.filter((s) => canonicalType(s.type) === 'email.send').at(-1);
    if (newStep.type === 'wait.event' && sent?.config?.forEach) newStep.config.matchThreadsFrom = sent.id;
    updateRecipe((prev) => ({ ...prev, steps: placeStep(prev.steps || [], idx, newStep) }));
    setPickerIndex(null);
    setEditingStepIdx(idx);
  };

  const moveStep = (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= (recipe.steps || []).length) return;
    updateRecipe((prev) => {
      const steps = [...prev.steps];
      [steps[idx], steps[j]] = [steps[j], steps[idx]];
      return { ...prev, steps };
    });
  };

  const duplicateStep = (idx) => {
    const src = recipe.steps?.[idx];
    if (!src) return;
    const existingIds = new Set((recipe.steps || []).map((s) => s.id));
    let n = 2;
    while (existingIds.has(`${src.id}_copy${n}`)) n += 1;
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = `${src.id}_copy${n}`;
    copy.name = `${src.name || src.label || src.id} (copy)`;
    copy.label = copy.name;
    updateRecipe((prev) => {
      const steps = [...(prev.steps || [])];
      steps.splice(idx + 1, 0, copy);
      return { ...prev, steps };
    });
    setEditingStepIdx(idx + 1);
  };

  const deleteStep = async (idx) => {
    const s = recipe.steps[idx];
    if (!(await confirmDialog({
      title: `Delete “${s.name || s.label || s.id}”?`,
      message: 'The steps after it move up.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    updateRecipe((prev) => ({ ...prev, steps: prev.steps.filter((_, j) => j !== idx) }));
  };

  const exportRecipeJson = () => {
    const blob = new Blob([JSON.stringify(recipe, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${recipe.slug || recipe.id || 'recipe'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteWholeRecipe = async () => {
    if (!recipe?.id) {
      navigate('/recipes');
      return;
    }
    if (!(await confirmDialog({
      title: `Delete “${recipe.name}”?`,
      message: 'What it has already done stays under All runs.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setBusy(true);
    try {
      await api.del(`/api/recipes/${recipe.id}`);
      navigate('/recipes');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !recipe) return <SkeletonDetail />;
  if (load.error && !recipe) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!recipe) return null;
  if (recipe.is_example) return <Card>Examples have moved to the Recipe Marketplace. <Button href="#/recipes/marketplace">Browse marketplace</Button></Card>;

  const steps = recipe.steps || [];
  const words = { steps, inputs: recipe.inputs || [], recordType: forType };
  const routesOf = (step) => routesForCard(step, steps, { check: (r) => ruleWords(r, words), action: ruleAction });
  const visible = new Set();
  const source = steps.findIndex(s=>s.id===focus?.id);
  if(source>=0) {
    const route = routesOf(steps[source])[focus.index];
    const pending = [route?.target ?? steps[source+1]?.id];
    while(pending.length) {
      const id=pending.pop();
      const index=steps.findIndex(s=>s.id===id);
      if(index<0 || visible.has(id)) continue;
      visible.add(id);
      const node=steps[index];
      pending.push(...stepTargetIds(node));
      if(node.next!==null && !node.config?.end && typeof node.next!=='string' &&
          node.next?.onSuccess===undefined && !node.config?.else && !node.config?.defaultNext) pending.push(steps[index+1]?.id);
    }
  }
  const switchRecipe = async (enabled) => {
    updateRecipe((r) => ({ ...r, enabled }));
    if (!recipe.id) return;
    try {
      await api.put(`/api/recipes/${recipe.id}`, { ...recipe, enabled });
    } catch (e) {
      updateRecipe((r) => ({ ...r, enabled: !enabled }));
      setError(e);
    }
  };
  const trigger = recipe.trigger || { kind: 'manual' };
  const limits = recipe.limits || {};
  const estCost = estimateRecipeCost(steps);
  const maxSpend = Number(limits.maxSpendGBP || 0);
  const errCount = validation?.errors?.length || 0;
  const warnCount = validation?.warnings?.length || 0;

  return (
    <div className="space-y-3 pb-20">
      <div className="panel flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <a href={recipe.is_one_shot ? '#/recipes/one-shots' : '#/recipes'} className="text-xs font-medium text-muted hover:text-brand">{recipe.is_one_shot ? 'One-shots' : 'Recipes'}</a>
          <span className="text-xs text-muted">/</span>
          <Input aria-label="Name" placeholder={recipe.is_one_shot ? 'Name this one-shot' : 'Name this recipe'} maxLength={160}
            value={isUnnamed(recipe.name) ? '' : recipe.name} onChange={(e) => updateRecipe({ name: e.target.value })} className="w-56 max-w-full font-semibold sm:w-72" />
          {dirty ? <Tag tone="warning">Not saved</Tag> : recipe.is_one_shot ? null : <Tag tone={recipe.enabled !== false ? 'success' : 'neutral'}>{recipe.enabled !== false ? 'Turned on' : 'Turned off'}</Tag>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <RecipeQuickSearch currentId={recipe.id} />
          <RecordOwner path="recipes" id={recipe.id} owner={recipe.owner_user_id} onSaved={(owner_user_id) => setRecipe((r) => ({ ...r, owner_user_id }))} />
          {isNew && <Button onClick={()=>setDraftOpen(true)}>Describe it</Button>}
          <Button disabled={busy} onClick={() => launchRunModal(true)}>Test it</Button>
          {newSteps.length > 0 && <Button disabled={busy} onClick={() => launchRunModal(false, true)}>Run all again</Button>}
          <Button disabled={busy} onClick={save}>{busy ? 'Saving…' : savedMsg && !dirty ? savedMsg : 'Save'}</Button>
          {recipe.is_one_shot ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={stillGoing ? () => onOpenRun(lastRun.run.id) : newSteps.length ? continueRun : () => launchRunModal(false, Boolean(lastRun))}
              title={newSteps.length ? `Run the ${newSteps.length === 1 ? 'step' : `${newSteps.length} steps`} added since the last run` : undefined}
            >
              {stillGoing ? 'See the run' : newSteps.length ? 'Continue' : lastRun ? 'Run again' : 'Run'}
            </Button>
          ) : recipe.enabled === false ? (
            <Button variant="primary" disabled={busy} onClick={() => switchRecipe(true)}>Turn on</Button>
          ) : (
            <Button variant="primary" disabled={busy} onClick={stillGoing ? () => onOpenRun(lastRun.run.id) : () => launchRunModal(false, Boolean(lastRun))}>{stillGoing ? 'See the run' : 'Run'}</Button>
          )}
          <ActionsMenu icon="more" label="Recipe actions" items={[
            !recipe.is_one_shot && recipe.enabled === false && (!recipe.marketplace_source || stillGoing) && { label: stillGoing ? 'See the run' : 'Run', icon: 'play', onClick: stillGoing ? () => onOpenRun(lastRun.run.id) : () => launchRunModal(false, Boolean(lastRun)) },
            !recipe.is_one_shot && (!recipe.marketplace_source || recipe.enabled) && { label: 'Run for several at once', icon: 'people', onClick: openEnrol },
            { label: recipe.is_one_shot ? 'Change questions and details' : 'Change when it starts', onClick: () => setSettingsOpen(true) },
            { label: 'Change limits', onClick: () => setLimitsOpen(true) },
            recipe.id && { label: 'Duplicate', onClick: () => setDuplicating(true) },
            { label: 'Export', onClick: exportRecipeJson },
            'divider',
            !recipe.is_one_shot && recipe.enabled !== false && { label: 'Turn off', icon: 'ban', onClick: () => switchRecipe(false) },
            { label: 'Delete recipe', danger: true, onClick: deleteWholeRecipe },
          ]} />
        </div>
      </div>

      {recipe.marketplace_source && !recipe.enabled && <Card><p className="text-sm">This Marketplace copy is off. Check when it starts, its questions and its steps, then press Test it. Press Turn on when you’re happy with it.</p></Card>}
      {recipe.trigger?.event==='connector.received' && recipe.id && <Card><p className="break-all text-sm">For the app that sends to it: authenticated POST /api/recipes/{recipe.id}/incoming, with a unique eventId and a payload object.</p></Card>}
      <ErrorNotice error={error} />

      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <Segmented
          value={viewTab}
          onChange={setViewTab}
          options={[
            { value: 'steps', label: 'Steps' },
            { value: 'history', label: 'What it has done' },
            { value: 'errors', label: historyCounts?.totalErrors ? `Problems (${historyCounts.totalErrors})` : 'Problems' },
          ]}
        />
      </div>

      {viewTab === 'steps' && recipe.id && steps.length > 0 && <RecipeSummary recipe={recipe} dirty={dirty} />}

      {viewTab !== 'steps' ? (
        <Suspense fallback={<Loading />}>
          <RecipeHistoryPanel
            recipeId={recipe.id}
            mode={viewTab}
            onOpenRun={onOpenRun}
            onCountsChange={setHistoryCounts}
          />
        </Suspense>
      ) : (
      <>
      {recipe.is_one_shot && <Card title="One-shot" info="Select records. Each gets its own run. Test the first record before enrolling the selection. Afterwards you can add steps at the bottom and press Continue, or run it all again.">
        <RecordAttachmentField label="What is it for?" recordType={recipe.attached_record_type} recordId={recipe.attached_record_id}
          recordIds={recipe.attached_record_ids || (recipe.attached_record_id ? [recipe.attached_record_id] : [])}
          onChange={({recordType,recordId,recordIds=[]})=>updateRecipe({attached_record_type:recordType,attached_record_id:recordId,attached_record_ids:recordIds})}/>
      </Card>}
      {/* 2-Column Builder + Safety Limits */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left Pane: Automation Recipe Builder */}
        <div className="panel p-3 sm:p-4">
          {validation && (errCount > 0 || warnCount > 0) && (
            <div className={cx(
              'mb-3 rounded-lg border px-3 py-2 text-xs',
              errCount > 0 ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-900',
            )}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {errCount > 0 ? `${errCount} thing${errCount === 1 ? '' : 's'} to fix` : `${warnCount} thing${warnCount === 1 ? '' : 's'} to check`}
                </span>
                {validation.unguardedCommitStepId && (
                  <Button
                   
                    variant="primary"
                    onClick={() => updateRecipe((r) => autoFixInsertApproval(r, validation.unguardedCommitStepId))}
                  >
                    Add “Ask me first”
                  </Button>
                )}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {[...validation.errors, ...validation.warnings].map((p, i) => {
                  const at = steps.findIndex((s) => p.stepId && s.id === p.stepId);
                  return <li key={i}>{p.message}{at >= 0 && <> <TextButton tone="inherit" onClick={() => setEditingStepIdx(at)}>Open it</TextButton></>}</li>;
                })}
              </ul>
            </div>
          )}

          <div className="rounded-lg bg-paper/45 p-3 sm:p-4">
            <button type="button" onClick={() => setSettingsOpen(true)} className="panel group flex w-full items-center gap-3 px-3 py-2 text-left transition hover:border-brand/50">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand"><Glyph name="play" className="!h-4 !w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-muted">When</span>
                <span className="block text-sm font-semibold text-ink group-hover:text-brand">{recipe.is_one_shot ? 'I press Run, once' : summariseTrigger(trigger)}</span>
                <span className="block text-xs text-muted">{[
                  !recipe.is_one_shot && recipe.attached_record_type && `For a ${recipe.attached_record_type.replaceAll(/[-_]/g, ' ')}`,
                  (recipe.inputs || []).length ? `Asks first: ${recipe.inputs.map((i) => i.label || 'a question').join(', ')}` : 'Asks no questions first',
                ].filter(Boolean).join(' · ')}</span>
              </span>
              <Glyph name="edit" className="text-muted" />
            </button>
            {steps.length > 0 && <StepConnector onInsert={() => setPickerIndex(0)} label="Add a step here" />}
            {steps.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <p className="max-w-sm text-sm text-muted">Say what you want in your own words, or build it one step at a time.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setDraftOpen(true)}>Describe it</Button>
                  <Button variant="primary" onClick={() => setPickerIndex(0)}>Add the first step</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col">
                {steps.map((s, idx) => {
                  if(source>=0 && idx>source && !visible.has(s.id)) return null;
                  const meta = stepMeta(s.type);
                  const theme = stepTheme(s.type);
                  const routes = routesOf(s);
                  const isLoop = Boolean(s.forEach || s.config?.forEach);
                  return (
                    <div key={`${s.id}-${idx}`} className="flex flex-col">
                      <div
                        onClick={() => setEditingStepIdx(idx)}
                        className="panel group flex items-center justify-between gap-3 px-3 py-2 transition hover:border-brand/50 cursor-pointer"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>
                            {meta.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* The way in by keyboard: the card holds other buttons, so it can't be one itself. */}
                              <button type="button" className="rounded-md text-left text-sm font-semibold leading-snug text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-soft group-hover:text-brand">
                                {s.name || s.label || meta.label}
                              </button>
                              {!String(s.name || s.label || meta.label).startsWith(meta.label) && <Tag>{meta.label}</Tag>}
                              {isLoop && <Tag tone="info">One each</Tag>}
                            </div>
                            <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted">{summariseStep(s, steps, words)}</p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {(() => {
                            const quiet = isStepQuiet(s);
                            return (
                              <IconButton
                                icon={quiet ? 'bellOff' : 'bell'}
                                active={quiet}
                                label={quiet ? 'Quiet on (in-app popup hidden). Click to show popup' : 'In-app popup on. Click to silence'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateRecipe((r) => ({
                                    ...r,
                                    steps: r.steps.map((st, i) => (i === idx ? { ...st, quiet: !quiet } : st)),
                                  }));
                                }}
                              />
                            );
                          })()}
                          <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums', theme.badge)}>
                            {idx + 1}
                          </span>
                        </div>
                      </div>

                      {routes.length > 0 && (
                        <div className="ml-5 mt-1.5 flex flex-wrap gap-2 pl-4 relative before:absolute before:left-0 before:top-0 before:h-4 before:w-3 before:rounded-bl-lg before:border-b-2 before:border-l-2 before:border-line sm:ml-7">
                          {routes.map((rt, ri) => (
                            <button type="button" aria-pressed={source===idx && focus?.index===ri}
                              onClick={()=>setFocus(source===idx && focus?.index===ri ? null : {id:s.id,index:ri})}
                              key={ri}
                              className="panel inline-flex max-w-full items-center gap-1.5 px-3 py-2 text-left text-2xs aria-pressed:ring-2 aria-pressed:ring-brand"
                            >
                              <Tag tone={rt.tone === 'good' ? 'success' : 'warning'}>{rt.badge}</Tag>
                              <span className="font-medium text-ink">{rt.text}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {idx < steps.length - 1 && (
                        <StepConnector
                          top
                          bottom
                          onInsert={() => setPickerIndex(idx + 1)}
                          label={`Add a step after ${s.name || s.label || meta.label}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {steps.length > 0 && <Button className="mt-3 w-full" onClick={() => setPickerIndex(steps.length)}>Add step</Button>}
          </div>
        </div>

        {/* What keeps it safe, in a few words */}
        <div className="panel space-y-3 self-start p-3 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <Heading>Keeping it safe</Heading>
            <ScoreRing score={scoreOf(validation)} />
          </div>
          <ul className="space-y-1.5 text-sm">
            {['You can stop everything at once', 'Every call says it is an AI', 'Never calls anyone marked do not call', 'Never pays or gives card details', 'Keeps a record of every step'].map((rule) => (
              <li key={rule} className="flex items-start gap-2"><Glyph name="check" className="mt-1 text-emerald-700" />{rule}</li>
            ))}
          </ul>
          <TextButton onClick={() => setRulesOpen(true)}>See all {LOCKED_SAFETY_RULES.length} rules</TextButton>
          <div className="space-y-2 border-t border-line pt-3 text-sm">
            <Select
              label="Default AI agent"
              value={recipe.default_ai_agent || ''}
              onChange={(v) => updateRecipe((r) => ({ ...r, default_ai_agent: v || null }))}
              options={[
                { value: '', label: 'App default (Settings)' },
                ...agents.map((a) => ({ value: a.id, label: a.name || a.model || a.id })),
              ]}
            />
          </div>
          <div className="space-y-1.5 border-t border-line pt-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <Heading size="label">Limits for this recipe</Heading>
              <TextButton onClick={() => setLimitsOpen(true)}>Change</TextButton>
            </div>
            <dl className="space-y-1">
              {[
                ['Most it can spend', maxSpend ? `£${maxSpend}` : 'Nothing'],
                ['Can book things', limits.mayCommit ? 'After you say yes' : 'No'],
                ['Can call people', callHoursText(settingsLoad.data, limits)],
                ['Cost to run', `About £${estCost.toFixed(2)}`],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>)}
            </dl>
          </div>
          <SendOverride recipe={recipe} dirty={dirty} save={() => save(true)} onChange={(send_override) => setRecipe((r) => ({ ...r, send_override }))} />
        </div>
      </div>
      </>
      )}

      {pickerIndex !== null && (
        <StepPicker onPick={(s) => insertStepAt(pickerIndex, s)} onClose={() => setPickerIndex(null)} />
      )}

      {editingStepIdx !== null && steps[editingStepIdx] && (
        <StepEditor
          step={steps[editingStepIdx]}
          allSteps={steps}
          inputsList={recipe.inputs || []}
          recordType={forType}
          recipeId={recipe.id}
          agents={agents}
          onClose={() => setEditingStepIdx(null)}
          onMove={(dir) => {
            const nextIdx = editingStepIdx + dir;
            if (nextIdx < 0 || nextIdx >= steps.length) return;
            moveStep(editingStepIdx, dir);
            setEditingStepIdx(nextIdx);
          }}
          onDuplicate={() => duplicateStep(editingStepIdx)}
          onAfterList={afterList(steps, steps[editingStepIdx].id) ? () => { const { id } = steps[editingStepIdx]; updateRecipe((r) => ({ ...r, steps: afterList(r.steps, id) || r.steps })); setEditingStepIdx(null); } : null}
          onDelete={() => {
            const idx = editingStepIdx;
            setEditingStepIdx(null);
            deleteStep(idx);
          }}
          onSave={(updated) => {
            updateRecipe((r) => {
              const was = r.steps[editingStepIdx].id;
              const next = r.steps.map((s, i) => (i === editingStepIdx ? updated : s));
              return { ...r, steps: was === updated.id ? next : renameStep(next, was, updated.id) };
            });
            setEditingStepIdx(null);
          }}
        />
      )}

      {draftOpen && <DraftWithAiModal attached={{ type: recipe.attached_record_type, id: recipe.attached_record_id }} onClose={()=>setDraftOpen(false)} onDrafted={draft=>{
        setDraftOpen(false);
        updateRecipe(current=>({...current,...draft,id:current.id,is_one_shot:current.is_one_shot,
          attached_record_id:current.attached_record_id,attached_record_type:current.attached_record_type,
          trigger:current.is_one_shot ? {kind:'manual'} : draft.trigger || current.trigger}));
      }}/>}
      {settingsOpen && (
        <RecipeStart recipe={recipe} onChange={updateRecipe} onClose={() => setSettingsOpen(false)}
          forWhat={!recipe.is_one_shot && <RecordAttachmentField label="What is it for?" recordType={recipe.attached_record_type || null} recordId={recipe.attached_record_id || null}
            recordIds={recipe.attached_record_ids || (recipe.attached_record_id ? [recipe.attached_record_id] : [])}
            onChange={({ recordType, recordId, recordIds = [] }) => updateRecipe((r) => ({ ...r, attached_record_type: recordType || null, attached_record_id: recordId || null, attached_record_ids: recordIds }))} />} />
      )}

      {limitsOpen && (
        <RecipeLimitsModal recipe={recipe} onChange={updateRecipe} onClose={() => setLimitsOpen(false)} />
      )}

      {rulesOpen && <LockedRulesModal onClose={() => setRulesOpen(false)} />}
      {duplicating && <DuplicateRecipe recipe={recipe} onClose={() => setDuplicating(false)} />}
      {enrolling && <EnrolRecords recipe={enrolling} onClose={() => { setEnrolling(null); if (isNew && recipe.id) onSaved(recipe); }} />}

      {runTarget && (
        <StartRunModal
          recipeId={runTarget.id}
          defaultDryRun={runTarget.defaultDryRun}
          rerun={runTarget.rerun}
          onClose={() => {setRunTarget(null); if(isNew && recipe.id)onSaved(recipe);}}
          onStarted={(res) => {
            setRunTarget(null);
            const rid = res?.run?.id || res?.id;
            if (rid) onOpenRun(rid);
          }}
        />
      )}
    </div>
  );
}


export default RecipeEditorView;
