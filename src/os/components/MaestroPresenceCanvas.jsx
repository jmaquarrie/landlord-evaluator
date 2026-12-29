// Fade between the three local renders without remounting on voice state changes.
import { memo } from 'react';
import leftUrl from '../../assets/maestro/left.webp';
import frontUrl from '../../assets/maestro/front.webp';
import rightUrl from '../../assets/maestro/right.webp';

// Keep the front render opaque behind both angles so the crossfade never dims.
export default memo(function MaestroPresenceCanvas() {
  return <div aria-hidden="true" className="maestro-rig pointer-events-none absolute inset-0">
    <img alt="" src={frontUrl} className="maestro-layer" />
    <img alt="" src={rightUrl} className="maestro-layer maestro-angle" />
    <img alt="" src={leftUrl} className="maestro-layer maestro-angle maestro-left" />
  </div>;
});
