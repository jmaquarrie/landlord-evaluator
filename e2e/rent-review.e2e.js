import { test, expect } from './app.mjs';

test('rent reconciliation opens a scoped preview and closing leaves the ledger untouched', async ({ page, open }) => {
  const writes = [];
  let previews = 0;
  page.on('request', req => {
    if (req.url().includes('/api/rent-ledger/preview')) previews++;
    if (req.url().includes('/api/rent-ledger') && req.method() !== 'GET') writes.push(req.url());
  });
  const errors = await open('/finance/rent-ledger');
  const response = page.waitForResponse(r => r.url().includes('/api/rent-ledger/preview'));
  await page.getByRole('button', { name: 'Review & reconcile' }).click();
  expect((await response).status()).toBe(200);
  const dialog = page.getByRole('dialog', { name: 'Review rent reconciliation' });
  await expect(dialog.getByLabel('From', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('To', { exact: true })).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // The ledger can refresh while the user reviews a fixed set of changes.
  const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/rent-ledger');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('nectar:refresh'));
    window.dispatchEvent(new CustomEvent('nectar:revalidate', { detail: { topics: ['rent-ledger'] } }));
  });
  await refreshed;
  expect(previews).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
