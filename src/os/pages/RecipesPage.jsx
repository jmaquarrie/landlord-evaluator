import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { todayIso } from '../format.js';
import { hashQuery, navigate, useNewLink } from '../../router.js';
import { RowTick, TickedBar, useTicked } from '../components/SelectRows.jsx';
import { isSequence } from '../../lib/sequence.js';
import { plainDetails } from '../../lib/recipeDetails.js';
import { summariseTrigger } from '../../lib/recipeStartText.js';
import { renameRecipe } from '../components/recipe/naming.js';
import { RUN_FILTERS, RUN_FINISHED, explainProblem, londonTime, runState } from '../../lib/runWords.js';
import { stepMeta } from '../components/recipe/stepCatalogue.jsx';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { FigureRow, Stat, Modal, Button, Card, EmptyState, Heading, Notice, Tag, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { useSession } from '../session.jsx';
import { blankRecipe } from '../../lib/recipeLockedRules.js';
const StartRunModal = lazy(() => import('../components/StartRunModal.jsx'));

const Decisions = lazy(()=>import('../components/CallsInbox.jsx').then(m=>({default:m.PendingApprovalsStrip})));
function AutomationOverview({recipes}) {
  const runs=useLoad(()=>api.get('/api/recipes/runs'),'runs:');
  const rows=Array.isArray(runs.data)?runs.data:runs.data?.runs||[];
  const failures=rows.filter(r=>r.status==='failed'&&!r.retired_recipe);
  const live=recipes.filter(r=>!r.is_example&&!r.is_one_shot&&r.enabled);
  return <>
    <ErrorNotice error={runs.error} onRetry={runs.reload}/>
    <Card title="Automation overview" actions={<Button href="#/recipes/runs">Activity</Button>}>
      <FigureRow>
        <Stat label="Enabled recipes" value={live.length}/>
        <Stat label="Open runs" value={runs.data?rows.filter(r=>!RUN_FINISHED.includes(r.status)).length:'—'} href="#/recipes/runs"/>
        <Stat label="Recent failures" value={runs.data?failures.length:'—'} href="#/recipes/runs?status=failed"/>
      </FigureRow>
      {failures[0] && <a className="block truncate text-sm hover:underline" href={'#/recipes/runs/'+failures[0].id}>{failures[0].recipe_name} · {runNow(failures[0])}</a>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button href="#/queue">Scheduled</Button><Button href="#/history?approvals=1">Approval history</Button>
        <Button href="#/settings/autopilot">Automation rules</Button>
      </div>
    </Card>
    <Suspense fallback={<Loading/>}><Decisions onChanged={runs.reload}/></Suspense>
  </>;
}
const RecipeRunPage = lazy(() => import('./RecipeRunPage.jsx'));
const RecipeEditorView = lazy(() => import('./RecipeEditorView.jsx'));
const SequenceBuilder = lazy(() => import('../components/SequenceBuilder.jsx'));
const DuplicateRecipe = lazy(() => import('../components/DuplicateRecipe.jsx'));
const EnrolRecords = lazy(() => import('../components/EnrolRecords.jsx'));

// ================================================================= Runs List View

/** Where a run has got to, in one line. */
function runNow(r) {
  const step = r.current_step_name ? `“${plainDetails(r.current_step_name, { steps: [] })}”` : '';
  if (r.status === 'failed') return [step && `At ${step}.`, explainProblem(r.error).what].filter(Boolean).join(' ');
  if (RUN_FINISHED.includes(r.status)) return r.finished_at ? londonTime(r.finished_at) : '';
  return step ? `At ${step}` : 'Getting started';
}

function RunsListView() {
  const [duplicating, setDuplicating] = useState(null);
  const [statusFilter, setStatusFilter] = useState(()=>hashQuery().status==='failed'?'failed':'');
  const runsLoad = useLoad(
    () => api.get('/api/recipes/runs', statusFilter ? { status: statusFilter } : undefined),
    `runs:${statusFilter}`,
  );

  const rows = (Array.isArray(runsLoad.data) ? runsLoad.data : runsLoad.data?.runs || []).filter(r=>r.status!=='failed'||!r.retired_recipe);
  const [skipError, setSkipError] = useState(null);
  const skip = async (r) => {
    if (!(await confirmDialog({
      title: 'Skip this step?',
      message: `“${r.recipe_name || 'This run'}” carries on from the step after ${r.current_step_name ? `“${plainDetails(r.current_step_name, { steps: [] })}”` : 'this one'}.`,
      confirmLabel: 'Skip', danger: false,
    }))) return;
    setSkipError(null);
    try { await api.post(`/api/runs/${r.id}/skip-step`, { stepRunId: r.active_step_run_id }); } catch (e) { setSkipError(e); }
    runsLoad.reload();
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <ErrorNotice error={skipError || runsLoad.error} onRetry={runsLoad.reload} />

      <ListFrame>
        <ListBar first={false}
          filters={[{ key: 'status', label: 'State', value: statusFilter, onChange: setStatusFilter, options: RUN_FILTERS.map((f) => ({ value: f.value, label: f.label })) }]}
          onClear={() => setStatusFilter('')}
          facts={`${rows.length} run${rows.length === 1 ? '' : 's'}`}
        />
        {runsLoad.loading && !runsLoad.data ? (
          <div className="p-3 sm:p-5"><Loading /></div>
        ) : (
          <ListTable
            name="recipe-runs"
            label="Recipe runs"
            rows={rows}
            onRowClick={(r) => navigate(`/recipes/runs/${r.id}`)}
            phone={(r) => ({ title: r.recipe_name || 'Deleted recipe', sub: [r.record_label, runNow(r)].filter(Boolean).join(' · '), right: runState(r.status).label })}
            empty={
              <div className="p-4">
                {statusFilter
                  ? <EmptyState title="Nothing here" body="No recipe is in this state right now." />
                  : <EmptyState title="Nothing has run yet" body="Press Run on a recipe and you can follow it here." />}
              </div>
            }
            columns={[
              {
                key: 'recipe',
                label: 'Recipe',
                wrap: true,
                render: (r) => (
                  <div className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink">{r.recipe_name || 'Deleted recipe'}</span>
                      {r.dry_run && <Tag tone="warning">Test</Tag>}
                      {r.one_shot && <Tag>One-shot</Tag>}
                    </span>
                    {r.record_label && <span className="block text-xs text-muted">{r.record_label}</span>}
                    <span className="block text-xs text-ink sm:hidden">{runNow(r)}</span>
                  </div>
                ),
              },
              { key: 'status', label: 'Now', render: (r) => { const now = runState(r.status); return <Tag tone={now.tone}>{now.label}</Tag>; } },
              { key: 'step', label: 'Where it is', wrap: true, className: 'hidden sm:table-cell', render: runNow },
              { key: 'started', label: 'Started', className: 'hidden sm:table-cell', render: (r) => londonTime(r.started_at) },
              {
                key: 'act',
                label: '',
                align: 'right',
                render: (r) => <ActionsMenu icon="more" label={`Actions for ${r.recipe_name || 'this run'}`} items={[
                  { label: 'Open', onClick: () => navigate(`/recipes/runs/${r.id}`) },
                  r.active_step_run_id && { label: 'Skip this step', onClick: () => skip(r) },
                  r.recipe_id && { label: 'Duplicate', onClick: () => setDuplicating(r) },
                ]} />,
              },
            ]}
          />
        )}
      </ListFrame>
      {duplicating && <DuplicateRecipe recipeId={duplicating.recipe_id} run={duplicating} onClose={() => setDuplicating(null)} />}
    </div>
  );
}

/** How the last run went, as a link to it. */
function LastRun({ run }) {
  if (!run?.id) return null;
  const now = runState(run.status);
  return (
    <a href={`#/recipes/runs/${run.id}`} className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-brand">
      {run.dry_run ? 'Last test' : 'Last run'}{run.started_at ? ` ${londonTime(run.started_at)}` : ''} <Tag tone={now.tone}>{now.label}</Tag>
    </a>
  );
}

// ================================================================= One Shots View (F-130)

/** Delete several after one question. What could not be deleted stays ticked, with the reason. */
async function deleteRecipes(list, noun) {
  const many = list.length > 1;
  if (!(await confirmDialog({
    title: many ? `Delete ${list.length} ${noun}s?` : `Delete this ${noun}?`,
    message: `${list.slice(0, 5).map((r) => `“${r.name}”`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}. What they have already done stays under All runs.`,
    confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true,
  }))) return null;
  const failed = [];
  let error = null;
  for (const r of list) {
    try { await api.del(`/api/recipes/${r.id}`); } catch (e) { failed.push(r.id); error = e; }
  }
  return { failed, error };
}

function OneShotsView({ onOpenRun }) {
  useNewLink('one-shot', () => chooseOneShot());
  const [includeHidden, setIncludeHidden] = useState(false);
  const oneShotsLoad = useLoad(
    () => api.get('/api/recipes', { is_one_shot: 'true', ...(includeHidden ? { include_hidden: 'true' } : {}) }),
    `oneshots:${includeHidden}`,
  );

  const [error,setError]=useState(null);
  const oneShots=oneShotsLoad.data || [];
  // Another tab or a phone may have started one since this list was read.
  const reload = oneShotsLoad.reload;
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  const [duplicating, setDuplicating] = useState(null);
  const ticked = useTicked(oneShots.filter((r) => r.is_one_shot).map((r) => r.id));
  const [deleting, setDeleting] = useState(false);
  const deleteTicked = async () => {
    setDeleting(true);
    setError(null);
    try {
      const result = await deleteRecipes(oneShots.filter((r) => ticked.ids.includes(r.id)), 'one-shot');
      if (!result) return;
      await reload();
      ticked.set(result.failed);
      setError(result.error);
    } finally { setDeleting(false); }
  };
  const deleteOneShot = async (r) => {
    if (!(await confirmDialog({
      title: `Delete “${r.name}”?`,
      message: 'You can’t undo this.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    try {
      await api.del(`/api/recipes/${r.id}`);
      await oneShotsLoad.reload();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <ErrorNotice error={error}/>
      <Card
        title="Recent one-shots"
        info="A recipe for one record, run once. Each one is hidden 90 days after you make it: turn on Show older ones to see them."
        actions={
          <Toggle label="Show older ones" checked={includeHidden} onChange={setIncludeHidden} />
        }
      >
        <ErrorNotice error={oneShotsLoad.error} onRetry={oneShotsLoad.reload} />
        {oneShotsLoad.loading ? (
          <Loading />
        ) : oneShots.length === 0 ? (
          <EmptyState
            title="No active one-shots"
            body="Press New one-shot. It stays here for 90 days after you make it."
          />
        ) : (
          <div className="divide-y divide-line">
            <TickedBar ticked={ticked} busy={deleting} total={oneShots.filter((r) => r.is_one_shot).length} onDelete={deleteTicked} />
            {oneShots.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 gap-2.5">
                {r.is_one_shot && <RowTick ticked={ticked} id={r.id} name={r.name} />}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a href={`#/recipes/${r.id}`} className="text-sm font-semibold text-ink hover:text-brand">{r.name}</a>
                    {r.agent_key_id && <Tag tone="warning">Built by an agent · check it</Tag>}
                    <LastRun run={r.last_run} />
                  </div>
                  <div className="text-xs text-muted">
                    {r.created_at && `Made ${londonTime(r.created_at)} · `}{r.description || `${(r.steps || []).length} step${(r.steps || []).length === 1 ? '' : 's'}`}
                    {r.hidden_after && ` · Hidden after ${londonTime(r.hidden_after)}`}
                  </div>
                </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {r.last_run?.id && <Button onClick={() => onOpenRun(r.last_run.id)}>See how it went</Button>}
                  <ActionsMenu icon="more" label={`Actions for ${r.name}`} items={[
                    { label: 'Edit steps', onClick: () => navigate(`/recipes/${r.id}`) },
                    { label: 'What it has done', icon: 'clock', onClick: () => navigate(`/recipes/${r.id}?tab=history`) },
                    { label: 'Problems', icon: 'shield', onClick: () => navigate(`/recipes/${r.id}?tab=errors`) },
                    { label: 'Rename', onClick: async () => { try { if (await renameRecipe(r)) reload(); } catch (e) { setError(e); } } },
                    { label: 'Duplicate', onClick: () => setDuplicating(r) },
                    r.is_one_shot && 'divider',
                    r.is_one_shot && { label: 'Delete', danger: true, onClick: () => deleteOneShot(r) },
                  ]} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      {duplicating && <Suspense fallback={null}><DuplicateRecipe recipe={{ ...duplicating, is_one_shot: true }} onClose={() => setDuplicating(null)} onDone={reload} /></Suspense>}
    </div>
  );
}

// ================================================================= Recipe List Card

function RecipeListCard({ r, ticked, busy, onEdit, onToggle, onRun, onEnrol, onDuplicate, onDelete }) {
  return (
    <Card>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 gap-2.5">
        <RowTick ticked={ticked} id={r.id} name={r.name} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <a
              href={`#/recipes/${r.id}`}
              onClick={isSequence(r) ? (e) => { e.preventDefault(); onEdit(r); } : undefined}
              className="font-display text-base font-semibold text-ink hover:text-brand"
            >
              {r.name}
            </a>
            {r.is_example && <Tag tone="accent">Sample</Tag>}
            {r.agent_key_id && <Tag tone="warning">Built by an agent · check it</Tag>}
          </div>
          {r.description && <p className="text-sm leading-snug text-muted ">{r.description}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
            {isSequence(r) ? (
              <span>{r.steps.filter((s) => s.type !== 'approval.ask').map((s) => stepMeta(s.type).label).join(' → ')}</span>
            ) : (
              <>
                <span>When: {summariseTrigger(r.trigger).replace(/^I press Run$/, 'you press Run')}</span>
                <span>{(r.steps || []).length} step{(r.steps || []).length === 1 ? '' : 's'}</span>
              </>
            )}
            <LastRun run={r.last_run} />
          </div>
        </div>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 border-t border-line/70 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
          <div className="mr-auto sm:mr-0"><Toggle label="Turned on" checked={r.enabled !== false} onChange={() => onToggle(r)} /></div>
          <ActionsMenu disabled={busy} items={[
            { label: 'Edit', onClick: () => onEdit(r) },
            !r.is_example && { label: 'What it has done', icon: 'clock', onClick: () => navigate(`/recipes/${r.id}?tab=history`) },
            !r.is_example && { label: 'Problems', icon: 'shield', onClick: () => navigate(`/recipes/${r.id}?tab=errors`) },
            (!r.marketplace_source || r.enabled) && { label: 'Run for several at once', icon: 'people', onClick: () => onEnrol(r) },
            { label: r.is_example ? 'Copy to My recipes' : 'Duplicate', onClick: () => onDuplicate(r) },
            'divider',
            { label: 'Delete', danger: true, onClick: () => onDelete(r) },
          ]} />
          <Button disabled={Boolean(r.marketplace_source && !r.enabled)} title={r.marketplace_source && !r.enabled ? 'Turn it on first' : undefined} onClick={() => onRun(r)}>Run</Button>
        </div>
      </div>
    </Card>
  );
}

// ================================================================= Main RecipesPage

function parseRecipesHash() {
  if (typeof window === 'undefined') return {};
  const raw = (window.location.hash || '').replace(/^#\/?/, '');
  const parts = raw.split('?')[0].split('/').filter(Boolean);
  if (parts[0] !== 'recipes') return {};
  if (parts[1] === 'runs') {
    return { sub: 'runs', runId: parts[2] || null };
  }
  if (parts[1] === 'one-shots') return { sub: 'one-shots', runId: null };
  if (parts[1] === 'automations') return { sub: 'recipes', runId: null }; // an old address
  if (parts[1]) return { sub: 'editor', recipeId: parts[1], runId: null };
  return { sub: 'recipes', runId: null };
}

export default function RecipesPage({ id, tab, initialTab, runId }) {
  const session = useSession();
  const [hashState, setHashState] = useState(parseRecipesHash);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [recordTypeFilter, setRecordTypeFilter] = useState('');
  const [quickRecipe, setQuickRecipe] = useState(null);
  const [create,choose]=useState(false);
  useNewLink('recipe', () => choose(true));
  const [unsavedDraft, setUnsavedDraft] = useState(()=>{
    const q=hashQuery();
    if (!(id === 'new' && q.once)) return null;
    const typeLabel = q.once === 'new' ? 'Record' : `${q.once[0].toUpperCase()}${q.once.slice(1).replaceAll('-', ' ')}`;
    const today = todayIso();
    return { ...blankRecipe(), is_one_shot: true, from: q.from || null, name: `${typeLabel} - ${today}`,
      attached_record_type: q.once === 'new' ? null : q.once, attached_record_id: q.target || null };
  });
  const [runModal, setRunModal] = useState(null);
  const [enrolling, setEnrolling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    const onHash = () => setHashState(parseRecipesHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const resolvedRunId = runId || hashState.runId || null;
  const effectiveId = (id === 'automations' ? null : id) ?? hashState.recipeId ?? null;
  const activeTabProp = tab || initialTab || null;

  const isRunsTab = !resolvedRunId && (effectiveId === 'runs' || hashState.sub === 'runs' || activeTabProp === 'runs');
  const isOneShotsTab = !resolvedRunId && (effectiveId === 'one-shots' || hashState.sub === 'one-shots' || activeTabProp === 'one-shots');
  const isEditor = !resolvedRunId && Boolean(effectiveId && !['runs', 'one-shots'].includes(effectiveId));
  const showLibrary = session.status === 'ready' && session.isOwner && !resolvedRunId && !isEditor && !isRunsTab && !isOneShotsTab;

  const recipesLoad = useLoad(
    () => (showLibrary ? api.get('/api/recipes') : Promise.resolve([])),
    `recipes:${showLibrary}`,
  );
  const killSwitchLoad = useLoad(
    () => (session.status === 'ready' ? api.get('/api/settings/kill-switch') : Promise.resolve({ enabled: false })),
    `kill-switch:${session.status}`,
  );

  const toggleKillSwitch = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const current = killSwitchLoad.data || {};
      const next = await api.put('/api/settings/kill-switch', {
        enabled: !current.enabled,
        reason: !current.enabled ? 'Paused from Recipes page' : '',
      });
      killSwitchLoad.setData(next);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (r) => {
    setActionError(null);
    try {
      const updated = await api.put(`/api/recipes/${r.id}`, { ...r, enabled: !r.enabled });
      recipesLoad.setData((list) => (list || []).map((x) => (x.id === r.id ? updated : x)));
    } catch (e) {
      setActionError(e);
    }
  };

  const [duplicating, setDuplicating] = useState(null);
  const duplicateRecipe = setDuplicating;
  const deleteRecipe = async (r) => {
    if (!(await confirmDialog({
      title: `Delete “${r.name}”?`,
      message: 'What it has already done stays under All runs.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setActionError(null);
    try {
      await api.del(`/api/recipes/${r.id}`);
      recipesLoad.setData((list) => (list || []).filter((x) => x.id !== r.id));
    } catch (e) {
      setActionError(e);
    }
  };

  const allRecipes = recipesLoad.data || [];

  const recordTypeOptions = useMemo(() => {
    const types = [...new Set(allRecipes.filter((r) => !r.is_one_shot && !r.is_example && r.attached_record_type).map((r) => r.attached_record_type))].sort();
    return types.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1).replaceAll('-', ' ') }));
  }, [allRecipes]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRecipes.filter((r) => {
      if (r.is_one_shot || r.is_example) return false;
      if (statusFilter === 'enabled' && r.enabled === false) return false;
      if (statusFilter === 'paused' && r.enabled !== false) return false;
      if (recordTypeFilter && r.attached_record_type !== recordTypeFilter) return false;
      if (!q) return true;
      return [r.name, r.description, r.attached_record_type].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [allRecipes, search, statusFilter, recordTypeFilter]);

  const myRecipes = filteredRecipes;
  const ticked = useTicked(myRecipes.map((r) => r.id));
  const deleteTicked = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await deleteRecipes(allRecipes.filter((r) => ticked.ids.includes(r.id)), 'recipe');
      if (!result) return;
      await recipesLoad.reload();
      ticked.set(result.failed);
      setActionError(result.error);
    } finally { setBusy(false); }
  };

  const killEnabled = Boolean(killSwitchLoad.data?.enabled);
  const onList = !resolvedRunId && !isEditor && !isOneShotsTab && !isRunsTab;

  return (
    <RequireServer title="Recipes">
      <div className="space-y-3 sm:space-y-4">
        <PageHeader
          title="Recipes"
          menu={[
            !resolvedRunId && !isEditor && { label: killEnabled ? 'Resume automations' : 'Pause all automations', icon: killEnabled ? 'play' : 'ban', disabled: busy || !killSwitchLoad.data, onClick: toggleKillSwitch },
          ]}
          main={onList ? { label: 'Create automation', onClick: () => choose(true) } : isOneShotsTab && !isEditor && !resolvedRunId && { label: 'New one-shot', onClick: () => chooseOneShot() }}
        />

        {killEnabled && (
          <Notice tone="danger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Everything is paused.</strong> No recipe will call, text or email anyone until you turn them back on.
                {killSwitchLoad.data?.reason && <span className="ml-1">Reason: {killSwitchLoad.data.reason}</span>}
              </div>
              <Button variant="primary" disabled={busy} onClick={toggleKillSwitch}>Resume automations</Button>
            </div>
          </Notice>
        )}

        <ErrorNotice error={killSwitchLoad.error} onRetry={killSwitchLoad.reload} />
        <ErrorNotice error={actionError} />

        {onList && showLibrary && !recipesLoad.loading && <AutomationOverview recipes={allRecipes}/>}
        {create && onList && <Modal open title="Create automation" onClose={()=>choose(false)}>
          <div className="grid gap-2">
            <Button variant="primary" onClick={()=>{choose(false);navigate('/recipes/new?draft=ai');}}>Describe it to Maestro</Button>
            <Button href="#/recipes/marketplace" onClick={()=>choose(false)}>Choose a template</Button>
            <Button onClick={()=>{choose(false);setQuickRecipe({});}}>Start a simple sequence</Button>
            <Button onClick={()=>{choose(false);setUnsavedDraft(blankRecipe());navigate('/recipes/new');}}>Build step by step</Button>
            <Button onClick={()=>{choose(false);chooseOneShot();}}>Run once</Button>
          </div>
        </Modal>}
        {/* View switcher */}
        {resolvedRunId ? (
          <Suspense fallback={<Loading />}><RecipeRunPage key={resolvedRunId} runId={resolvedRunId} /></Suspense>
        ) : isEditor ? (
          <Suspense fallback={<Loading />}>
            <RecipeEditorView
              key={`${effectiveId}:${unsavedDraft ? 'draft' : 'saved'}`}
              recipeId={effectiveId}
              initialDraft={effectiveId === 'new' ? unsavedDraft : null}
              onSaved={(saved) => {
                setUnsavedDraft(null);
                if (effectiveId === 'new' && saved?.id) navigate(`/recipes/${saved.id}`);
              }}
              onOpenRun={(rid) => navigate(`/recipes/runs/${rid}`)}
            />
          </Suspense>
        ) : isOneShotsTab ? (
          <OneShotsView onOpenRun={(rid) => navigate(`/recipes/runs/${rid}`)} />
        ) : isRunsTab ? (
          <RunsListView />
        ) : (
          <ListFrame>
            <ListBar
              first={false}
              filters={[
                { key: 'status', label: 'Status', value: statusFilter, off: '', options: [{ value: '', label: 'All statuses' }, { value: 'enabled', label: 'Enabled' }, { value: 'paused', label: 'Paused' }], onChange: setStatusFilter },
                recordTypeOptions.length > 0 && { key: 'record_type', label: 'Record type', value: recordTypeFilter, off: '', options: [{ value: '', label: 'All records' }, ...recordTypeOptions], onChange: setRecordTypeFilter },
              ]}
              search={{ label: 'Search recipes', placeholder: 'Search recipes', value: search, onChange: setSearch }}
              onClear={search.trim() || statusFilter || recordTypeFilter ? () => { setSearch(''); setStatusFilter(''); setRecordTypeFilter(''); } : undefined}
              facts={`${myRecipes.length} ${myRecipes.length === 1 ? 'recipe' : 'recipes'}`}
            />
            <div className="space-y-3 p-3 sm:space-y-4 sm:p-5">
              <ErrorNotice error={recipesLoad.error} onRetry={recipesLoad.reload} />

              {recipesLoad.loading ? (
                <Loading />
              ) : filteredRecipes.length === 0 ? (
                !search.trim() && !statusFilter && !recordTypeFilter ? (
                  <EmptyState
                    title="Make your first recipe"
                    body="A recipe does a job for you, such as asking for quotes, chasing a reply or reminding you. It asks you before it calls or writes to anyone."
                    action={<Button onClick={()=>choose(true)}>Get started</Button>}
                  />
                ) : <EmptyState title="No matching recipes" body="Try other words, or clear the filters." />
              ) : (
                <div className="space-y-3 sm:space-y-4">
                  <TickedBar ticked={ticked} busy={busy} total={myRecipes.length} onDelete={deleteTicked} />
                  {/* F-119: My recipes */}
                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Heading as="h2">My recipes ({myRecipes.length})</Heading>
                    </div>
                    <div className="grid gap-2">
                      {myRecipes.map((r) => (
                        <RecipeListCard
                          key={r.id}
                          r={r}
                          ticked={ticked}
                          busy={busy}
                          onEdit={(item) => (isSequence(item) ? setQuickRecipe(item) : navigate(`/recipes/${item.id}`))}
                          onToggle={toggleEnabled}
                          onRun={(item) => setRunModal({ recipeId: item.id })}
                          onEnrol={setEnrolling}
                          onDuplicate={duplicateRecipe}
                          onDelete={deleteRecipe}
                        />
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
          </ListFrame>
        )}

        {quickRecipe && (
          <Suspense fallback={null}>
            <SequenceBuilder
              recipe={quickRecipe.id ? quickRecipe : null}
              onClose={() => setQuickRecipe(null)}
              onSaved={() => { setQuickRecipe(null); recipesLoad.reload(); }}
            />
          </Suspense>
        )}
        {duplicating && <Suspense fallback={null}><DuplicateRecipe recipe={duplicating} onClose={() => setDuplicating(null)} onDone={recipesLoad.reload} /></Suspense>}
        {enrolling && <Suspense fallback={null}><EnrolRecords recipe={enrolling} onClose={() => setEnrolling(null)} onDone={recipesLoad.reload} /></Suspense>}
        {runModal && (
          <Suspense fallback={<Loading />}><StartRunModal
            recipeId={runModal.recipeId}
            onClose={() => setRunModal(null)}
            onStarted={(res) => {
              setRunModal(null);
              const rid = res?.run?.id || res?.id;
              if (rid) navigate(`/recipes/runs/${rid}`);
            }}
          /></Suspense>
        )}
      </div>
    </RequireServer>
  );
}

