// What is behind a figure, whose an event is, and where Settings opens. Nothing here changes a record.
import { expect, test } from './app.mjs';

test('pressing a bar opens the records behind it', async ({ page, open, ids }) => {
  await open(`/dashboards/${ids.dashboard}`);
  await page.locator('main .recharts-bar-rectangle').first().click();
  const window = page.getByRole('dialog', { name: 'Lead' });
  await expect(window.getByRole('row').nth(1)).toContainText('Lead');
  await window.getByRole('button', { name: 'Close' }).click();
  await expect(window).toHaveCount(0);
});

test('an event says whose it is', async ({ page, open }) => {
  await open('/');
  await expect(page.locator('main').getByRole('link', { name: /Viewing: Alpha Avenue/ }).getByRole('img', { name: 'Owner: Sam Sample' })).toBeVisible();
});

test('Settings opens on your own account', async ({ page, open }) => {
  await open('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeAttached();
});
