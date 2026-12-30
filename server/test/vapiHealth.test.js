import { expect, it, vi } from 'vitest';
import { vapiHealth } from '../src/domain/recipes/vapiHealth.js';

const config = { calls: 'vapi', vapiPhoneNumberId: 'phone', vapiAssistantId: 'out' };
const context = (settings = config) => ({
  db: { query: async sql => ({ rows: sql.includes('app_secrets') ? [] : [{ value: settings }] }) },
  env: { VAPI_API_KEY: 'private-key' },
  fetchImpl: vi.fn(async url => Response.json([{ id: url.endsWith('assistant') ? 'out' : 'phone' }])),
  check: true, runRecipes: true,
});

it('checks saved resources without placing calls or exposing credentials', async () => {
  const ctx = context();
  const result = await vapiHealth(ctx);
  expect(result).toMatchObject({ configured: true, live: true, checked: true, signed: false, issues: [] });
  expect(JSON.stringify(result)).not.toContain('private-key');
  expect(result.checks).toContainEqual(['Outbound results', 'Polling Vapi']);
  expect(ctx.fetchImpl).toHaveBeenCalledTimes(2);
  for (const [url, options] of ctx.fetchImpl.mock.calls) {
    expect(options.method || 'GET').toBe('GET');
    expect(url).toMatch(/\/(assistant|phone-number)$/);
  }
});

it('distinguishes missing resources, unavailable automation and unsigned inbound delivery', async () => {
  const ctx = context({ ...config, vapiAssistantId: 'gone', vapiInboundAssistantId: 'in' });
  const result = await vapiHealth({ ...ctx, runRecipes: false });
  const issues = result.issues.join(' ');
  for (const warning of ['recipe worker', 'webhook secret', 'outbound assistant', 'inbound assistant']) {
    expect(issues).toContain(warning);
  }
});

it('skips provider requests for local status and sanitises connection errors', async () => {
  const ctx = context();
  expect((await vapiHealth({ ...ctx, check: false })).checked).toBe(false);
  expect(ctx.fetchImpl).not.toHaveBeenCalled();
  ctx.fetchImpl.mockRejectedValue(new Error('private-key'));
  const result = await vapiHealth(ctx);
  expect(result.checked).toBe(false);
  expect(result.error).toContain('Could not verify');
  expect(JSON.stringify(result)).not.toContain('private-key');
});

it('does not treat an unexpected success payload as verified resources', async () => {
  const ctx = context();
  ctx.fetchImpl.mockImplementation(async () => Response.json({ error: 'private-key' }));
  const result = await vapiHealth(ctx);
  expect(result.checked).toBe(false);
  expect(result.issues).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('private-key');
});
