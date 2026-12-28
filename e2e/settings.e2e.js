// Settings: six headings, and on a phone they come first (decision 208).
import { expect, test } from './app.mjs';

const SIX = ['You and your team', 'Connections, email and files', 'Properties and money', 'Fields, lists and templates', 'AI and automation', 'Advanced'];

test('the side menu has six headings, with one open', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the computer’s menu');
  await open('/settings/portfolio');
  const menu = page.getByRole('navigation', { name: 'Settings' });
  expect((await menu.getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(SIX);
  await expect(menu.getByRole('link', { name: 'Finance and FreeAgent' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'n8n' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Advanced' }).click();
  await menu.getByRole('link', { name: 'n8n' }).click();
  await expect(page).toHaveURL(/settings\/workflows/);
});

test('on a phone the headings come first, and a page goes back to them', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await open('/settings');
  for (const name of SIX) await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.getByRole('link', { name: 'Files and scans' }).click();
  await expect(page.getByRole('heading', { name: 'Files and scans' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'All settings' }).click();
  await expect(page.getByRole('heading', { name: 'Advanced' })).toBeVisible();
});
