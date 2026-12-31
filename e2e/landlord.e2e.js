import { expect, test } from './app.mjs';

test('cancelling an issued invoice edit leaves it untouched', async ({ page, open, ids }) => {
  const revisions = [];
  page.on('request', r => { if (r.url().endsWith('/revise')) revisions.push(r.url()); });
  const errors = await open('/invoice/' + ids.invoice);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByText('Void this invoice and edit a copy?')).toBeVisible();
  await page.getByRole('button', {name:'Cancel',exact:true}).click();
  expect(revisions).toEqual([]);
  expect(errors).toEqual([]);
});

test('a linked task opens in its project and activity is available on edit', async ({ page, open, ids }) => {
  await open('/tasks/' + ids.project);
  const [task] = await (await page.request.get('/api/tasks?project_id=' + ids.project)).json();
  const errors = await open('/tasks/' + ids.project + '/' + task.id);
  const link = page.locator('[id="linked-task-' + task.id + '"]');
  await expect(link).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await link.click();
  await page.getByRole('button', { name: /Log activity/ }).click();
  await expect(page.getByLabel('Activity note')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a saved floor plan can be panned before editing', async ({ page, open, ids }) => {
  await page.route('**/api/properties/*/floor-plan', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response, json:{...data, revision:1, floors:[{id:'ground',name:'Ground',walls:[],rooms:[],notes:{}}]}});
  });
  const errors = await open('/property/' + ids.property + '/floor-plan');
  const grid = page.getByLabel('Floor plan drawing grid');
  await grid.scrollIntoViewIfNeeded();
  await expect(grid).toHaveAttribute('viewBox', /.+/);
  const before = await grid.getAttribute('viewBox');
  const box = await grid.boundingBox();
  await page.mouse.move(box.x + 140, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 80, {steps:5});
  await page.mouse.up();
  await expect(grid).not.toHaveAttribute('viewBox', before);
  expect(errors).toEqual([]);
});
