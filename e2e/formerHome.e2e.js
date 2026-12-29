import { expect, test } from './app.mjs';

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

test('the dates you lived in a home split its gain into exempt and taxable', async ({ page, open }, info) => {
  await open('/portfolio');
  const add = async (path, data) => { const r = await page.request.post(`/api/${path}`, { data }); expect(r.ok()).toBe(true); return r.json(); };
  const entity = await add('entities', { name: `Joint ${info.project.name} ${info.retry}`, kind: 'joint' });
  const property = await add('properties', { entity_id: entity.id, name: '7 Example Road', status: 'owned', nation: 'england', acquired_on: daysAgo(3650), purchase_price: 235000, purchase_costs: 0 });
  await add('valuations', { property_id: property.id, valued_on: daysAgo(14), amount: 310000, source: 'estimate' });

  const errors = await open(`/property/${property.id}/value`);
  await expect(page.getByText('Gain if sold at value £75,000')).toBeVisible();
  await page.getByRole('button', { name: 'Add dates' }).click();
  const form = page.getByRole('dialog');
  await expect(form.getByLabel('Moved in')).toHaveValue(daysAgo(3650));
  await form.getByLabel('Moved out').fill(daysAgo(1825));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  // Half the time lived in, and the last 9 months: about 57.5% of £75,000.
  await expect(page.getByText(/Exempt as your home \(57\.\d%\)/)).toBeVisible();
  await expect(page.getByText(/Gain £75,000, taxable £31,/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);

  // With two owners, only the one who lived there is exempt on their share.
  for (const name of ['Alex Sample', 'Robin Sample']) {
    const person = await add('people', { name: `${name} ${info.project.name} ${info.retry}` });
    await add('entity-shares', { entity_id: entity.id, person_id: person.id, share: 0.5, effective_from: daysAgo(3650) });
  }
  await page.reload();
  await page.getByRole('cell', { name: 'Every owner' }).click();
  await page.getByRole('dialog').getByLabel('Who lived there').selectOption({ label: `Alex Sample ${info.project.name} ${info.retry}` });
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Exempt as your home \(28\.\d%\)/)).toBeVisible();
  await expect(page.getByText(/Alex Sample .*: 57\.\d% exempt · Robin Sample .*: 0% exempt/)).toBeVisible();
});
