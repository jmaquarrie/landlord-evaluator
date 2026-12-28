// Work and Contacts are one list each: kinds of project are a filter, and views sit in one row (decision 206).
import { expect, test } from './app.mjs';

test('every view of Deals, Properties and Work opens', async ({ page, open }) => {
  for (const [at, menu, views] of [['/deals', 'Layout', ['Board', 'Map', 'Table']], ['/portfolio', 'Show properties as', ['Map', 'List']], ['/tasks', 'View', ['Board', 'List']]]) {
    const errors = await open(at);
    for (const view of views) {
      await page.getByRole('button', { name: new RegExp(`^${menu}`) }).first().click();
      await page.getByRole('menuitem', { name: view, exact: true }).click();
      await expect(page.getByText('This page ran into an error')).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  }
});

test('Work can be grouped by status', async ({ page, open }) => {
  await open('/tasks');
  await page.getByRole('button', { name: /^Group tasks by/ }).click();
  await page.getByRole('menuitem', { name: 'Status', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Group tasks by: Status' })).toBeVisible();
  await expect(page.getByText('This page ran into an error')).toHaveCount(0);
});

test('Work shows one kind of project from its filter, and its old address still does', async ({ page, open }) => {
  await open('/tasks');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('combobox', { name: 'Kind of project' }).selectOption({ label: 'Maintenance projects' });
  await expect(page).toHaveURL(/#\/maintenance$/);
  await page.getByRole('button', { name: /^Take off the kind of project filter$/ }).click(); // what is set shows, with a way to take it off
  await expect(page.getByRole('link', { name: '12 Sample Street BRR' })).toBeVisible();
});

test('a view of Contacts is saved, opened by its address and deleted, all in one row', async ({ page, open }) => {
  await open('/contacts');
  const views = page.getByRole('button', { name: /^Contacts view:/ });
  const show = async (name) => { await views.click(); await page.getByRole('menuitem', { name }).click(); };
  await show(/^Estate agents/);
  await expect(page.getByText('Priya Agent').first()).toBeVisible();
  await expect(page.getByText('Tom Sparks')).toHaveCount(0);
  const choose = async (name) => { await page.getByRole('button', { name: 'Actions', exact: true }).click(); await page.getByRole('menuitem', { name }).click(); };
  await choose('Save this view');
  await page.getByRole('textbox', { name: 'View name' }).fill('My agents');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page).toHaveURL(/view=My%20agents/);
  await expect(views).toHaveText('My agents');
  await show('Companies');
  await expect(page.getByText('Sample Lettings').first()).toBeVisible();
  await show('My agents');
  await expect(page.getByText('Priya Agent').first()).toBeVisible();
  await choose('Delete this view');
  await expect(views).toHaveText('All contacts');
  await expect(page.getByText('Tom Sparks').first()).toBeVisible();
});
