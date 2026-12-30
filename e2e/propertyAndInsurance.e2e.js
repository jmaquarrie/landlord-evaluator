import { expect, test } from './app.mjs';

test('Location loads its map on demand and recreates it after reopening', async ({ page, open, ids }) => {
  let requests = 0;
  await page.route('https://api.postcodes.io/postcodes/**', (route) => {
    requests++;
    return route.fulfill({ json: { result: { postcode: 'FY3 9AA', latitude: 53.8, longitude: -3.03, country: 'England' } } });
  });
  const errors = await open(`/property/${ids.property}`);
  const button = page.getByRole('button', { name: /^Location/ });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(requests).toBe(0);
  const marker = page.locator('.nectar-property-pin');
  await button.click();
  await expect(marker).toBeVisible();
  await button.click();
  await expect(marker).toHaveCount(0);
  await button.click();
  await expect(marker).toBeVisible();
  expect(errors).toEqual([]);
});

test('changing the insurance entity clears and filters the property', async ({ page, open, ids }) => {
  const other = 'ce14fceb-7845-42c1-87e7-ac14b402a109';
  await page.route('**/api/entities?*', async (route) => {
    const response = await route.fetch();
    const entities = await response.json();
    await route.fulfill({ response, json: [...entities, { ...entities[0], id: other, name: 'Second owner' }] });
  });
  const errors = await open('/finance/insurance');
  await page.getByRole('button', { name: 'Add policy' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Entity' }).selectOption(ids.entity);
  const property = dialog.getByRole('combobox', { name: 'Property' });
  await property.selectOption(ids.property);
  await dialog.getByRole('combobox', { name: 'Entity' }).selectOption(other);
  await expect(property).toHaveValue('');
  await expect(property.locator('option')).toHaveCount(1);
  expect(errors).toEqual([]);
});
