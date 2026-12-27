// Haggling over a deal's price, from the limit to a price agreed.
import { barriers, expect, test } from './app.mjs';

test('a price is judged, noted, kept and agreed', async ({ page, open, isMobile }) => {
  test.setTimeout(60000);
  await open(isMobile ? '/deal/d2/notes' : '/deal/d3/notes'); // each screen size keeps to its own deal
  await page.getByRole('button', { name: 'Negotiate price' }).last().click();
  const window = page.getByRole('dialog', { name: /^Negotiate/ });
  await window.getByLabel('Your limit').fill('87000');
  await window.getByRole('button', { name: 'Set limit' }).click();

  const price = window.getByLabel('Price being talked about');
  await price.fill('84000');
  await window.getByRole('button', { name: 'I offered it' }).click();
  await price.fill('92000');
  await window.getByRole('button', { name: 'They said it' }).click();
  await expect(window.getByRole('status')).toContainText('£5,000 over your limit');
  await expect(window.getByText('You are £8,000 apart')).toBeVisible();
  expect(await barriers(page)).toEqual([]);

  await expect(page.getByText('Connected').first()).toBeAttached();
  await page.waitForTimeout(2500); // the deal saves shortly after the last change
  await page.reload();
  await page.getByRole('button', { name: 'Negotiate price' }).last().click();
  await expect(price).toHaveValue('£92,000');
  await window.getByRole('button', { name: /^Halfway/ }).click();
  await window.getByRole('button', { name: 'Agree price' }).click();
  const ask = page.getByRole('dialog', { name: 'Agree above your limit' }).or(page.getByRole('alertdialog'));
  await ask.getByRole('button', { name: 'Agree price' }).click();
  await expect(window).toHaveCount(0);
  await expect(page.getByText('Accepted').first()).toBeAttached();
});
