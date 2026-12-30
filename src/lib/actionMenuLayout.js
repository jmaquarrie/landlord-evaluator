// Coordinates are in layout-viewport pixels, including when the phone keyboard is up.
export function actionMenuLayout(anchor, viewport, { wide = false, start = false, height = Infinity } = {}) {
  const margin = 10;
  const gap = 5;
  const left = (viewport.offsetLeft || 0) + margin;
  const top = (viewport.offsetTop || 0) + margin;
  const right = left + viewport.width - margin * 2;
  const bottom = top + viewport.height - margin * 2;
  const width = Math.max(0, Math.min(wide ? 420 : 264, right - left));
  const below = bottom - anchor.bottom - gap;
  const above = anchor.top - top - gap;
  const flip = below < height && above > below;
  const maxHeight = Math.max(0, Math.min(bottom - top, flip ? above : below));
  const y = flip ? anchor.top - gap - Math.min(height, maxHeight) : anchor.bottom + gap;
  return {
    width, maxHeight,
    left: Math.max(left, Math.min(right - width, start ? anchor.left : anchor.right - width)),
    top: Math.max(top, Math.min(y, bottom - Math.min(height, maxHeight))),
  };
}
