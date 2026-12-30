const last = (it) => (it.danger ? 3 : /^activity\b/i.test(it.label) ? 2 : /^(ignore|not useful)\b/i.test(it.label) ? 1 : 0);

/**
 * Every menu ends the same way, wherever the page listed them: Ignore, Activity, then the red choices such
 * as Delete (F-507, F-514). No line is left hanging.
 */
export function menuOrder(items) {
  const given = items.filter(Boolean);
  const rest = given.filter((it) => it === 'divider' || !last(it));
  const end = given.filter((it) => it !== 'divider' && last(it)).sort((a, b) => last(a) - last(b));
  const all = end.length ? [...rest, 'divider', ...end] : [...rest, ...end];
  const result = [];
  for (const item of all) {
    if (item === 'divider' && (!result.length || result.at(-1) === 'divider')) continue;
    result.push(item);
  }
  if (result.at(-1) === 'divider') result.pop();
  return result;
}
