import { api } from './api.js';

export const startsByHand = (r) => !r?.trigger?.kind || r.trigger.kind === 'manual';

/** A copy to edit and run separately, for the record given or the same one. It keeps the steps and limits, not the runs. */
export function cloneRecipe(r, { name = `${r.name} (copy)`, type = r.attached_record_type, id = r.attached_record_id } = {}) {
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return api.post('/api/recipes', {
    name,
    description: r.description,
    slug: r.slug ? `${r.slug.slice(0, 80)}-copy-${unique}` : undefined,
    is_one_shot: r.is_one_shot,
    attached_record_type: type,
    attached_record_id: id,
    trigger: r.trigger,
    inputs: r.inputs,
    limits: r.limits,
    steps: r.steps,
    tags: r.tags,
    // One that starts by itself stays off until you have looked at it.
    enabled: !r.is_example && !r.marketplace_source && startsByHand(r),
  });
}

const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^(0044|44|0)/, '');

/** Steps with this record's id, email or phone typed in, which a copy for another record would still use. */
export function stepsNaming(recipe, record) {
  const phone = [record?.phone, record?.agentPhone, record?.data?.agentPhone].map(digits).filter((d) => d.length >= 9);
  const words = [record?.id, record?.email, record?.agentEmail, record?.data?.agentEmail].filter((w) => String(w || '').length >= 6).map((w) => String(w).toLowerCase());
  return (recipe?.steps || []).filter((s) => {
    const config = JSON.stringify(s.config || {}).toLowerCase();
    return words.some((w) => config.includes(w)) || phone.some((p) => config.replace(/[\s()-]/g, '').includes(p));
  }).map((s) => s.name || s.label || s.id);
}
