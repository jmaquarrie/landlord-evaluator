// What can be started now comes first, on a project and in Work (decision 214), and the target return is in Buy box (215).
import { expect, test } from './app.mjs';

test('a project shows what is ready, and the rest when asked', async ({ page, open, ids }) => {
  await open(`/project/${ids.project}`);
  await expect(page.getByRole('checkbox', { name: 'Done: Confirm owning entity' })).toBeVisible();
  const waits = page.getByRole('checkbox', { name: 'Done: Mortgage offer' });
  await expect(waits).toHaveCount(0);
  await page.getByRole('button', { name: /waiting for another task/ }).click();
  await expect(waits).toBeVisible();
  await page.getByRole('button', { name: 'Show every task' }).click();
  await expect(page.getByRole('checkbox', { name: 'Done: EPC' })).toBeVisible();
  await page.getByRole('button', { name: 'Show what’s ready' }).click();
  await expect(waits).toHaveCount(0);
});

test('a half-written description survives a look at another tab', async ({ page, open, ids }) => {
  await open(`/project/${ids.project}/files`);
  await page.getByRole('textbox', { name: 'Project description' }).fill('Two bed terrace');
  await page.getByRole('button', { name: 'Budget', exact: true }).or(page.getByRole('tab', { name: 'Budget' })).first().click();
  await expect(page.getByRole('heading', { name: 'Budget lines' })).toBeVisible();
  await page.getByRole('button', { name: 'Files', exact: true }).or(page.getByRole('tab', { name: 'Files', exact: true })).first().click();
  await expect(page.getByRole('textbox', { name: 'Project description' })).toHaveValue('Two bed terrace');
});

test('Work folds waiting tasks', async ({ page, open }) => {
  await open('/tasks');
  const waits = page.getByRole('checkbox', { name: 'Complete Mortgage offer' });
  await expect(page.getByRole('checkbox', { name: 'Complete Confirm owning entity' })).toBeVisible();
  await expect(waits).toHaveCount(0);
  await page.getByRole('button', { name: /waiting for another task/ }).click();
  await expect(waits).toBeVisible();
});

test('the target return is with the other deal numbers and is kept', async ({ page, open, isMobile }) => {
  await open('/buy-box');
  const field = page.getByLabel('Target 10-year IRR');
  const saved = page.waitForResponse((r) => r.url().endsWith('/brr_targets') && r.request().method() === 'PUT');
  const wanted = isMobile ? '21' : '20.5'; // the runs share a server
  await field.fill(wanted);
  await field.blur();
  await expect(field).toHaveValue(wanted);
  expect((await saved).ok()).toBe(true);
  await open('/deals');
  await open('/buy-box');
  await expect(field).toHaveValue(wanted);
});

test('a project waits for the order of its stages before it opens one', async ({ page, open, ids }) => {
  await open('/tasks');
  let release; const held = new Promise((go) => { release = go; });
  await page.route('**/api/config/templates/*', async (route) => { await held; await route.continue(); });
  const asked = page.waitForRequest('**/api/config/templates/*');
  const tasks = page.waitForResponse((r) => /\/api\/tasks\?.*project_id=/.test(r.url()));
  await page.goto(`/#/project/${ids.project}`);
  await Promise.all([asked, tasks]);
  await page.waitForTimeout(300); // time to draw the wrong one, if it is going to
  const more = page.getByRole('button', { name: /waiting for another task/ });
  await expect(more).toHaveCount(0);
  release();
  await expect(more).toHaveCount(1);
});
