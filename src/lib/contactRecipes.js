// Files a contact's recipes for their page: what is still going, and what is finished.

export const FINISHED_RUN = new Set(['completed', 'failed', 'cancelled', 'expired']);

/**
 * @param {Array<object>} attached  recipes attached to the contact
 * @param {Array<object>} runs      runs for the contact, newest first
 * @returns {{ active: Array<object>, complete: Array<object> }} items of { key, recipe, run, runs }
 *   active: runs in progress, attached recipes, and one shots that have not run yet.
 *   complete: every finished run. A one shot that has run is only its run, never listed twice.
 */
export function contactRecipes(attached = [], runs = []) {
  const recipes = new Map(attached.map((r) => [r.id, r]));
  const runsOf = (id) => runs.filter((r) => r.recipe_id === id);
  const fromRun = (run) => ({
    key: `run:${run.id}`,
    recipe: recipes.get(run.recipe_id) || null,
    run,
    runs: recipes.has(run.recipe_id) ? runsOf(run.recipe_id) : [run],
  });
  const live = runs.filter((r) => !FINISHED_RUN.has(r.status));
  const waiting = attached.filter((r) => {
    const own = runsOf(r.id);
    if (own.some((run) => !FINISHED_RUN.has(run.status))) return false; // its run is already listed
    return !(r.is_one_shot && own.some((run) => !run.dry_run));
  });
  return {
    active: [...live.map(fromRun), ...waiting.map((r) => ({ key: `recipe:${r.id}`, recipe: r, run: null, runs: runsOf(r.id) }))],
    complete: runs.filter((r) => FINISHED_RUN.has(r.status)).map(fromRun),
  };
}
