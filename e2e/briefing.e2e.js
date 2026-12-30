// Today shows the briefing directly and omits the retired weekly summary (F-734, F-698).
import { expect, test } from './app.mjs';

test('business briefing opens directly without the retired weekly summary', async ({ page, open }) => {
  const words = 'Rent is in and nothing is late at 12 Sample Street. '.repeat(12).trim();
  await page.route('**/api/today/briefing*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.weekly = { ...body.weekly, summary: { week_key: '2026-W52', generated_at: '2026-12-25T18:00:00Z', summary: words } };
    await route.fulfill({ response: res, json: body });
  });
  const errors = await open('/');
  await page.getByRole('button', { name: 'Business briefing', exact: true }).click();
  const views = page.getByRole('navigation', { name: 'Briefing view' });
  await expect(views).toBeVisible();
  await expect(page.getByText(/^Rent is in and nothing is late/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show briefing and all runs' })).toHaveCount(0);
  await views.getByRole('button', { name: 'Cashflow' }).click();
  await expect(views.getByRole('button', { name: 'Cashflow' })).toHaveAttribute('aria-current', 'page');
  expect(errors).toEqual([]);
});
