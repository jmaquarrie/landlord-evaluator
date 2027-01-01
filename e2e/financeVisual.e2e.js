import { test, expect } from './app.mjs';
test('connected Finance shows visual reports and can preview a scenario', async ({ page, open }) => {
  await page.route('**/api/reports/books?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({
      response,
      json: { ...data, connected: [{ entity_id: 'demo', last_sync_at: new Date().toISOString() }], notConnected: [] },
    });
  });
  const errors = await open('/finance');
  const main = page.locator('main');
  await expect(main.getByText('Where money goes', { exact: false }).first()).toBeVisible();
  await expect(main.getByLabel('Rank properties by')).toBeVisible();
  await main.getByRole('button', { name: 'What if?' }).click();
  await page.getByRole('button', { name: 'Preview forecast' }).click();
  await main.getByRole('button', { name: 'Reset scenario' }).click();
  await expect(main.getByRole('button', { name: 'What if?' })).toBeVisible();
  expect(errors).toEqual([]);
});
