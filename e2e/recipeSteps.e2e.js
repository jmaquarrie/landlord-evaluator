// A step in the recipe builder opens by keyboard, and the bell beside it does its own job.
import { expect, test } from './app.mjs';

test('a step opens by keyboard, and its bell only silences it', async ({ page, open, ids }) => {
  await open(`/recipes/${ids.recipe}`);
  const loud = page.getByRole('button', { name: /^In-app popup on/ });
  await expect(loud.first()).toBeVisible();
  const before = await loud.count();
  const card = page.locator('.panel.group').filter({ has: loud }).first();
  const name = await card.getByRole('button').first().innerText();
  await loud.first().focus();
  await page.keyboard.press('Enter');
  await expect(loud).toHaveCount(before - 1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name, exact: true }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
});
