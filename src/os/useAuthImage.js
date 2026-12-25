// The address of a property photo, which needs a sign-in to fetch, for an <img>. null until it is ready.
import { useEffect, useState } from 'react';
import { apiBase, getServerConfig } from '../state/sync.js';
import { smallPhoto } from '../lib/shrinkPhoto.js';

const photos = new Map(); // photo id and sign-in -> its address, so going back to a page shows it at once

/**
 * A photo at the size of a list or card. The server keeps a small copy; the first time a photo is
 * shown this makes one from the original and hands it over (F-521).
 */
export function usePhotoUrl(id) {
  const cfg = getServerConfig();
  const key = `${id}:${cfg.token || ''}`;
  const [, shown] = useState(0);
  useEffect(() => {
    if (!id || photos.has(key)) return undefined;
    let live = true;
    const base = `${apiBase(cfg.url)}/api/attachments/file/${id}`;
    const headers = cfg.token ? { authorization: `Bearer ${cfg.token}` } : {};
    (async () => {
      const small = await fetch(`${base}/small`, { headers });
      let blob = small.status === 200 ? await small.blob() : null;
      if (!blob) {
        const whole = await fetch(base, { headers });
        if (!whole.ok) return;
        const original = await whole.blob();
        blob = await smallPhoto(original);
        if (blob) {
          const form = new FormData();
          form.append('file', blob, 'small.jpg');
          fetch(`${base}/small`, { method: 'PUT', headers, body: form }).catch(() => {}); // someone who can only look can't save it
        } else blob = original;
      }
      if (!photos.has(key)) photos.set(key, URL.createObjectURL(blob));
      if (live) shown((n) => n + 1);
    })().catch(() => {});
    return () => { live = false; };
  }, [key]);
  return id ? photos.get(key) || null : null;
}
