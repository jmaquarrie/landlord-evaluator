/** Red choices go to the bottom, wherever the page listed them (F-507), with no line left hanging. */
export function menuOrder(items) {
  const given = items.filter(Boolean);
  const red = given.filter((it) => it.danger);
  const rest = given.filter((it) => !it.danger);
  const all = red.length && given.includes('divider') ? [...rest, 'divider', ...red] : [...rest, ...red];
  return all.filter((it, i) => it !== 'divider' || (i > 0 && all[i - 1] !== 'divider' && i < all.length - 1));
}
