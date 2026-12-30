// Requests to a service the owner runs at home, such as n8n, which often has its own (self-signed) certificate.
import http from 'node:http';
import https from 'node:https';

function isLocalOrPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.internal')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** { status, headers, body: Buffer }. Redirects are not followed, so a key in the headers only goes where it was sent. */
export function lanRequest(targetUrl, method, headers, bodyBuf, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const mod = targetUrl.protocol === 'https:' ? https : http;
    const req = mod.request(
      targetUrl,
      {
        method,
        headers,
        // Allow self-signed TLS certificates ONLY when n8n_url points to a local/RFC1918 host (F-80, F-118)
        rejectUnauthorized: !isLocalOrPrivateHost(targetUrl.hostname),
        timeout,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('timeout', () => { req.destroy(new Error('Upstream n8n timed out')); });
    req.on('error', reject);
    if (bodyBuf?.length && !['GET', 'HEAD'].includes(method.toUpperCase())) req.write(bodyBuf);
    req.end();
  });
}

/**
 * Posts JSON to a webhook, usually n8n's. n8n at home has its own certificate, which plain fetch refuses.
 * A redirect counts as a failure: it means a sign-in page, not the workflow.
 */
export async function postWebhook(url, body, { fetchImpl = fetch, headers = {}, timeoutMs } = {}) {
  const sent = { 'content-type': 'application/json', ...headers };
  if (fetchImpl !== fetch || url.protocol !== 'https:' || !isLocalOrPrivateHost(url.hostname)) {
    return fetchImpl(url.href, { method: 'POST', headers: sent, body, signal: AbortSignal.timeout(timeoutMs ?? 15000), redirect: 'error' });
  }
  const bytes = Buffer.from(body);
  const { status, body: answer } = await lanRequest(url, 'POST', { ...sent, 'content-length': bytes.length }, bytes, timeoutMs);
  if (status >= 300 && status < 400) throw new Error('it sent NectarOS to another page');
  return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(answer.toString('utf8')) };
}
