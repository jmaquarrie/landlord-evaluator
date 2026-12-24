// The address of a picture that needs a sign-in to fetch, for an <img>. null until it is ready.
import { useEffect, useState } from 'react';
import { apiBase, getServerConfig } from '../state/sync.js';

export function useAuthImageUrl(att) {
  const [url, setUrl] = useState(null);
  const isImage = /^image\//.test(att?.mime || '') || /\.(png|jpe?g|gif|webp|avif)$/i.test(att?.filename || '');
  useEffect(() => {
    if (!att?.id || !isImage) return undefined;
    let live = true;
    let objectUrl = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && live) {
          objectUrl = URL.createObjectURL(b);
          setUrl(objectUrl);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [att?.id, isImage]);
  return url;
}
