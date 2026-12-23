// Browser protection: which files may open in the app, and what the app's own page may load.
import { createHash } from 'node:crypto';

// Everything else is saved instead of opened. An HTML or SVG file opened from the app would run as the
// app, with the reader's sign-in, and files arrive by email from anyone.
const OPENS = /^(application\/pdf|image\/(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff)|text\/plain|audio\/[\w.+-]+|video\/[\w.+-]+)$/;

/** Headers for a stored file. Its type came from whoever sent it, so it is never trusted. */
export function fileHeaders(reply, mime, filename = 'file') {
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const opens = OPENS.test(type);
  const name = String(filename);
  reply.header('content-type', opens ? type : 'application/octet-stream');
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-disposition', `${opens ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
}

/** The rules for the app's page. Scripts come only from this server and Google's file picker. */
export function pagePolicy(html) {
  const inline = [...String(html).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'self'",
    `script-src 'self' ${[...inline, 'https://apis.google.com'].join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' blob: data: https: http:",
    "media-src 'self' blob: data: https: http:",
    // The app can be pointed at a server elsewhere, and n8n's editor is often a plain address at home.
    "connect-src 'self' https: http: ws: wss:",
    "frame-src 'self' blob: https: http:",
    "worker-src 'self' blob:",
    "object-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}
