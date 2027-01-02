// Settings: six headings, and on a phone they come first (decision 208).
import { expect, test } from './app.mjs';

const SIX = ['Personal', 'Workspace', 'Property management', 'Integrations', 'AI and automation', 'Advanced'];

test('the side menu has six headings, with one open', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the computer’s menu');
  await open('/settings/portfolio');
  const menu = page.getByRole('navigation', { name: 'Settings' });
  expect((await menu.getByRole('button').allInnerTexts()).map((t) => t.trim())).toEqual(SIX);
  await expect(menu.getByRole('link', { name: 'Finance and FreeAgent' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'n8n' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Advanced' }).click();
  await menu.getByRole('link', { name: 'System administration' }).click();
  await page.getByRole('navigation',{name:'Related settings'}).getByRole('link',{name:'n8n'}).click();
  await expect(page).toHaveURL(/settings\/workflows/);
});

test('on a phone the headings come first, and a page goes back to them', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await open('/settings');
  for (const name of SIX) await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.getByRole('link',{name:'Connected services'}).click();
  await page.getByRole('link', { name: 'Files and scans' }).click();
  await expect(page.getByRole('heading', { name: 'Files and scans' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'All settings' }).click();
  await expect(page.getByRole('heading', { name: 'Advanced' })).toBeVisible();
});

test('a reserve can be a share of the value or a set figure, for one home or all of them', async ({ page, open }) => {
  await page.route('**/api/config/settings/reserves', (route) => route.fulfill({ json: {} })); // what is saved is shared with the other tests
  const errors = await open('/settings/finance');
  const head = page.getByRole('button', { name: /^Reserves/ });
  if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
  const row = page.getByRole('listitem').filter({ hasText: '12 Sample Street' });
  await expect(row).toContainText('£4,750');
  await page.getByLabel('Reserve for every home', { exact: true }).fill('2.5');
  await expect(row).toContainText('£2,375');
  await row.getByLabel('Reserve for 12 Sample Street').selectOption('gbp');
  await row.getByLabel('Pounds for 12 Sample Street').fill('3000');
  const saved = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/settings/reserves'));
  await page.getByRole('button', { name: 'Save reserves' }).click();
  const { value } = (await saved).postDataJSON();
  expect(value).toMatchObject({ basis: 'percent', percent: 2.5 });
  expect(Object.values(value.homes)).toEqual([{ basis: 'gbp', gbp: 3000 }]);
  expect(errors).toEqual([]);
});
