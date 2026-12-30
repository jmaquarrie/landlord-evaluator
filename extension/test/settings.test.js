import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, checkServer, cleanServer, errorHtml } from '../settings.js';

const answer = (status, body, extra = {}) => ({ status, ok: status < 300 && status >= 200, type: 'basic', json: async () => { if (typeof body === 'string') throw new Error('not JSON'); return body; }, ...extra });
const answers = (r) => { const f = vi.fn(async () => { if (r instanceof Error) throw r; return r; }); vi.stubGlobal('fetch', f); return f; };
const web = { server: 'https://app.example.com', token: 'abc' };
afterEach(() => vi.unstubAllGlobals());

describe('the NectarOS address', () => {
  it.each([
    ['192.168.1.152:8787/', 'http://192.168.1.152:8787'],
    ['localhost:8787', 'http://localhost:8787'],
    ['nectar.local', 'http://nectar.local'],
    ['app.example.com', 'https://app.example.com'],
    ['http://app.example.com', 'https://app.example.com'],
    ['https://app.example.com/#/deals', 'https://app.example.com'],
    ['', ''],
  ])('%s -> %s', (typed, clean) => expect(cleanServer(typed)).toBe(clean));
  it('refuses something that is not a web address', () => expect(() => cleanServer('ftp://x.example.com')).toThrow());
});

describe('what the extension says when a call fails', () => {
  it('sends cookies, and always a token so NectarOS never goes by the cookie', async () => {
    const f = answers(answer(200, { ok: true }));
    await api({ server: web.server }, 'GET', '/api/health');
    expect(f.mock.calls[0][1]).toMatchObject({ credentials: 'include', redirect: 'manual', headers: { Authorization: 'Bearer none' } });
  });
  it.each([
    ['a redirect', answer(0, '', { type: 'opaqueredirect' })],
    ['a refusal that is not from NectarOS', answer(403, '<html>')],
  ])('knows a sign-in page by %s', async (_, res) => {
    answers(res);
    const e = await api(web, 'GET', '/api/auth/me').catch((x) => x);
    expect(e.gate).toBe(true);
    expect(errorHtml(e, web.server)).toContain('Sign in there</a>');
  });
  it('asks for the authenticator code', async () => {
    answers(answer(401, { error: 'Enter the code from your authenticator app.', details: { twoStep: true } }));
    await expect(api(web, 'POST', '/api/auth/login', {})).rejects.toMatchObject({ twoStep: true, message: 'Enter the code from your authenticator app.' });
  });
  it('tells a dead server, another site and a wrong address apart', async () => {
    answers(answer(502, '<html>'));
    await expect(api(web, 'GET', '/api/health')).rejects.toThrow(/NectarOS behind it doesn't/);
    answers(answer(200, '<html>'));
    await expect(checkServer(web.server)).rejects.toThrow(/isn't NectarOS/);
    answers(answer(200, { hello: 1 }));
    await expect(checkServer(web.server)).rejects.toThrow(/isn't NectarOS/);
    answers(new TypeError('Failed to fetch'));
    await expect(api(web, 'GET', '/api/health')).rejects.toThrow(/Check the spelling/);
    await expect(api({ server: 'http://192.168.1.2:8787' }, 'GET', '/api/health')).rejects.toThrow(/home network/);
  });
});
