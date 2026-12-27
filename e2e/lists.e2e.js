// Work and Contacts are one list each: kinds of project are a filter, and views sit in one row (decision 206).
import { expect, test } from './app.mjs';

test('Work shows one kind of project from its filter, and its old address still does', async ({ page, open }) => {
  await open('/tasks');
  const kind = page.getByRole('combobox', { name: 'Kind of project' });
  await kind.selectOption({ label: 'Maintenance projects' });
  await expect(page).toHaveURL(/#\/maintenance$/);
  await expect(kind).toHaveValue('maintenance');
  await kind.selectOption({ label: 'All work' });
  await expect(page.getByRole('link', { name: '12 Sample Street BRR' })).toBeVisible();
});

test('a view of Contacts is saved, opened by its address and deleted, all in one row', async ({ page, open }) => {
  await open('/contacts');
  const row = page.getByRole('navigation', { name: 'Pages in Contacts' });
  await row.getByRole('link', { name: /^Estate agents/ }).click();
  await expect(page.getByText('Priya Agent').first()).toBeVisible();
  await expect(page.getByText('Tom Sparks')).toHaveCount(0);
  const choose = async (name) => { await page.getByRole('button', { name: 'Actions', exact: true }).click(); await page.getByRole('menuitem', { name }).click(); };
  await choose('Save this view');
  await page.getByRole('textbox', { name: 'View name' }).fill('My agents');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page).toHaveURL(/view=My%20agents/);
  await expect(row.getByRole('link', { name: 'My agents' })).toHaveAttribute('aria-current', 'page');
  await row.getByRole('link', { name: 'Companies' }).click();
  await expect(page.getByRole('link', { name: 'Sample Lettings' })).toBeVisible();
  await row.getByRole('link', { name: 'My agents' }).click();
  await expect(page.getByText('Priya Agent').first()).toBeVisible();
  await choose('Delete this view');
  await expect(row.getByRole('link', { name: 'My agents' })).toHaveCount(0);
  await expect(page.getByText('Tom Sparks').first()).toBeVisible();
});
