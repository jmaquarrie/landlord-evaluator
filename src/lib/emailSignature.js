// An HTML signature for an email account (F-402): what is kept of the pasted HTML, and the HTML copy of
// an email that carries it. Settings › Email shows the same result that is sent.

export const SIGNATURE_LIMIT = 100000; // characters; Gmail cuts off long emails at about this size

/** The part that belongs in an email: no page wrapper, scripts, forms or click handlers. */
export function cleanSignature(raw) {
  let html = String(raw || '');
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (body) html = body[1];
  let before;
  do { // again until nothing changes, so removing one thing can't put another together
    before = html;
    html = html
      .replace(/<!--(?!\[if)[\s\S]*?-->/g, '')
      .replace(/<(script|iframe|object|form|title)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<!doctype[^>]*>|<\/?(?:html|head|body|script|iframe|object|embed|form|input|button|link|meta|base|title)\b[^>]*>/gi, '')
      .replace(/(<[^>]*?)[\s/]on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
      .replace(/(\b(?:href|src)\s*=\s*["']?\s*)(?:javascript|vbscript)\s*:[^"'\s>]*/gi, '$1#');
  } while (html !== before);
  return html.trim();
}

/** Pictures other people won't see: they need a web address, not a file on your computer. */
export const signatureHasLocalImages = (html) => /<img\b[^>]*\bsrc\s*=(?!["'\s]*https?:)/i.test(String(html || ''));

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The email's text as HTML with the signature under it. `plain` is the text signature: it is left out when the text ends with it. */
export function htmlEmail(text, signature, plain = '') {
  let body = String(text || '').replace(/\r\n?/g, '\n').trimEnd();
  const typed = String(plain || '').replace(/\r\n?/g, '\n').trim();
  if (typed && body.endsWith(typed) && /(^|\n)$/.test(body.slice(0, -typed.length))) body = body.slice(0, -typed.length).trimEnd();
  const lines = escapeHtml(body)
    .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (url) => `<a href="${url}">${url}</a>`)
    .replace(/\n/g, '<br>\n');
  return `<div>${lines}</div>\n<br>\n<div>${cleanSignature(signature)}</div>`;
}
