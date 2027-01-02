import { expect, test } from './app.mjs';

test('record actions follow the button and support keyboard navigation', async ({ page, open, ids }) => {
  const errors = await open('/contact/' + ids.contact);
  const button = page.getByRole('button', { name: 'Actions', exact: true }).first();
  await button.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Record actions' });
  const edit = menu.getByRole('menuitem', { name: 'Edit details' });
  await expect(edit).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(edit).toBeFocused();
  await page.keyboard.type('link');
  await expect(menu.getByRole('menuitem', { name: 'Link to a record' })).toBeFocused();
  const {width, height} = page.viewportSize();
  // The opening scale animation temporarily moves both edges. Measure the settled panel.
  await menu.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const box = await menu.boundingBox();
  const trigger = await button.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(9);
  expect(box.y + box.height).toBeLessThanOrEqual(height - 9);
  expect(box.x).toBeCloseTo(Math.max(10, Math.min(width - 10, trigger.x + trigger.width) - box.width), 0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  expect(errors).toEqual([]);
});

test('a contact can open the full task editor without saving', async ({ page, open, ids }) => {
  const errors = await open('/contact/' + ids.contact);
  await page.getByRole('button', { name: 'Actions', exact: true }).first().click();
  const menu = page.getByRole('menu', { name: 'Record actions' });
  await expect(menu.getByRole('menuitem', { name: 'Add event' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Add task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Task name')).toBeVisible();
  expect(errors).toEqual([]);
});
