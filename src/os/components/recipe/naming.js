// Naming a recipe: shared by the list, the builder and the page of a run.
import { api } from '../../api.js';
import { promptDialog } from '../../ConfirmDialog.jsx';

const UNNAMED = ['', 'one shot', 'untitled recipe'];
export const isUnnamed = (name) => UNNAMED.includes(String(name || '').trim().toLowerCase());

/** Asks for a name. The suggestion is what the first step does, so just pressing Save is still useful. */
export function askName(recipe, title = recipe.is_one_shot ? 'Name this one-shot' : 'Name this recipe') {
  const first = recipe.steps?.[0];
  return promptDialog({ title, label: 'Name', value: isUnnamed(recipe.name) ? (first?.name || first?.label || '') : recipe.name,
    validate: (v) => (isUnnamed(v) ? 'Enter a name you will recognise later.' : undefined) });
}

/** Rename without opening the recipe. True when it changed. */
export async function renameRecipe(recipe) {
  const name = await askName(recipe, 'Rename');
  if (!name || name.trim() === recipe.name) return false;
  await api.put(`/api/recipes/${recipe.id}`, { name: name.trim() });
  return true;
}
