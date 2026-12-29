import { expect, test } from './app.mjs';

test('property operating profile opens and saves', async ({ page, open, ids }) => {
  const errors = await open('/property/' + ids.property);
  await page.getByRole('button', { name: 'Operating profile' }).click();
  await page.getByLabel('Automatic repair ceiling (£)').fill('150');
  await page.getByRole('button', { name: 'Save this level' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Operating profile' }).click();
  await expect(page.getByLabel('Automatic repair ceiling (£)')).toHaveValue('150');
  expect(errors).toEqual([]);
});

test('column settings offer manual recipes', async ({ page, open }) => {
  const errors = await open('/deals');
  await page.getByRole('button', { name: 'Stage options for Lead' }).click();
  await page.getByRole('menuitem', { name: 'Column settings' }).click();
  await expect(page.getByText('When a deal enters this stage')).toBeVisible();
  expect(errors).toEqual([]);
});
