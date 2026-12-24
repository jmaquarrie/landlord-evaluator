// What a search did, step by step, kept with its run so a failure can be traced later (F-458).
// Keys and passwords are never kept: headers and what was sent are left out, and the key is blanked wherever it turns up.
const MAX_LINES = 400;
const MAX_REPLY = 3000;
const one = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** An error with everything underneath it, as short lines. */
export function errorLines(err) {
  const lines = [];
  for (let e = err, depth = 0; e && depth < 4; e = e.cause, depth++) {
    lines.push([e.name, e.code, one(e.message || e, 400)].filter(Boolean).join(' · '));
  }
  const where = String(err?.stack || '').split('\n').slice(1, 5).map((l) => l.trim().replace(/\(?file:\/\/\S*?\/(server|node_modules)\//, '($1/'));
  return [...lines, ...where.filter(Boolean)];
}

export function runLogger() {
  const lines = [];
  const secrets = [];
  let setup = null;
  let site = null;
  let reply = null;
  const clean = (text) => secrets.reduce((t, s) => t.replaceAll(s, '[hidden]'), String(text))
    .replace(/\b(Bearer\s+)\S+/gi, '$1[hidden]')
    .replace(/\b(api[_-]?key|token|password|secret)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2[hidden]');
  function add(text, level = 'info', more = null) {
    const line = { at: new Date().toISOString(), level, ...(site ? { site } : {}), text: clean(text), ...(more?.length ? { more: more.map(clean) } : {}) };
    const before = lines.at(-1);
    // Hermes is asked "are you done?" every few seconds: one line that counts, not a hundred.
    if (before && !more && before.text === line.text && before.site === line.site) {
      before.times = (before.times || 1) + 1;
      before.until = line.at;
    } else if (lines.length < MAX_LINES) lines.push(line);
  }

  /** Reads what a gateway said without using up the answer. */
  async function said(res) {
    if (!/json|text\/plain/.test(res.headers?.get?.('content-type') || '')) return null;
    try {
      const text = await res.clone().text();
      try { return { text, body: JSON.parse(text) }; } catch { return { text }; }
    } catch { return null; }
  }

  return {
    add,
    error: (text, err) => add(text, 'error', errorLines(err)),
    hide: (secret) => { if (String(secret || '').length >= 6) secrets.push(String(secret)); },
    setup: (v) => { setup = JSON.parse(clean(JSON.stringify(v))); },
    site: (v) => { site = v; reply = null; },
    reply: () => reply,
    saved: () => ({ log: lines.map((l) => ({ ...l })), setup }),
    /** The same fetch, noting each call: where it went, what came back and how long it took. */
    watch: (fetchImpl) => async (url, options) => {
      const u = new URL(url);
      const name = `${options?.method || 'GET'} ${u.host}${u.pathname}`;
      const from = Date.now();
      let res;
      try {
        res = await fetchImpl(url, options);
      } catch (err) {
        add(`${name} got no answer after ${Date.now() - from} ms`, 'error', errorLines(err));
        throw err;
      }
      const poll = /\/runs\/[^/]+$/.test(u.pathname);
      const heard = u.pathname.endsWith('/events') ? null : await said(res);
      const state = typeof heard?.body?.status === 'string' ? `, status ${one(heard.body.status, 40)}` : '';
      const why = !res.ok ? one(heard?.text, 500) : one(heard?.body?.error?.message || (typeof heard?.body?.error === 'string' ? heard.body.error : ''), 500);
      add(`${name} answered HTTP ${res.status}${state}${poll ? '' : ` in ${Date.now() - from} ms`}`, res.ok ? 'info' : 'warning', why ? [why] : null);
      const answer = heard?.body?.choices?.[0]?.message?.content ?? heard?.body?.output;
      if (typeof answer === 'string') reply = clean(answer).slice(0, MAX_REPLY);
      return res;
    },
  };
}
