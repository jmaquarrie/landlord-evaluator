// The weekly summary on Today is four lines on a phone, with a button for the rest.
import { expect, test } from './app.mjs';

test('a long weekly summary is cut on a phone and opens', async ({ page, open, isMobile }) => {
  const words = 'Rent is in and nothing is late at 12 Sample Street. '.repeat(12).trim();
  await page.route('**/api/today/briefing*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.weekly = { ...body.weekly, summary: { week_key: '2026-W52', generated_at: '2026-12-25T18:00:00Z', summary: words } };
    await route.fulfill({ response: res, json: body });
  });
  await open('/');
  await page.getByRole('button', { name: 'Show briefing and all runs' }).click();
  const text = page.getByText(/^Rent is in and nothing is late/);
  const lines = () => text.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
  await expect(text).toBeVisible();
  const more = page.getByRole('button', { name: 'Show more' });
  if (!isMobile) { await expect(more).toHaveCount(0); return; }
  expect(await lines()).toBe(4);
  await more.click();
  expect(await lines()).toBeGreaterThan(4);
  await page.getByRole('button', { name: 'Show less' }).click();
  expect(await lines()).toBe(4);
});
