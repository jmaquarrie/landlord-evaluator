// The menu: main items, pinned pages, and on a phone the Menu button (decision 203).
import { expect, test } from './app.mjs';

const MENU = ['Today','Inbox','Calendar','Portfolio','Opportunities','Deals','Work','Finance','Contacts','Automations','Reports'];

test('the simplified sidebar shows the main destinations', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the computer’s menu');
  await open('/');
  const items = await page.getByRole('navigation', { name: 'Main' }).locator('a:visible').allInnerTexts();
  expect(items.map((t) => t.split('\n')[0].trim())).toEqual(MENU);
});

test('a property is pinned by its star, by name, and taken off again', async ({ page, open, ids, isMobile }) => {
  test.skip(isMobile, 'both share one account, so one of them pins');
  await open(`/property/${ids.property}`);
  await page.getByRole('button', { name: 'Pin to the menu' }).click();
  const pinned = page.getByRole('group', { name: 'Pinned' }).getByRole('link', { name: '12 Sample Street' });
  await expect(pinned).toHaveAttribute('aria-current', 'page');
  await open('/finance');
  await pinned.click();
  await page.getByRole('button', { name: 'Take off the menu' }).click();
  await expect(page.getByRole('group', { name: 'Pinned' })).toHaveCount(0);
});

test('on a phone Menu opens every page, and closes again', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await open('/');
  await page.getByRole('button', { name: 'Open the menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  const rows = (await menu.getByRole('navigation').locator('li > div > a').allInnerTexts()).map((t) => t.trim());
  expect(MENU.filter((name) => !rows.includes(name))).toEqual([]);
  await menu.getByRole('button', { name: 'Show Portfolio pages' }).click();
  await menu.getByRole('link', { name: 'Rental rules' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/rental-rules/);
});

test('the search box can open Help and Feedback', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the same box opens from a button on a phone');
  await open('/');
  await page.getByRole('button', { name: 'Help and feedback' }).click();
  await page.getByRole('button', { name: 'Feedback on this page' }).click();
  await expect(page.getByRole('dialog', { name: /feedback/i })).toBeVisible();
});
