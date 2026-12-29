import { test, expect } from './app.mjs';

test('a project opens its own messages and recipient picker', async ({ open, page, ids }) => {
  const errors = await open('/project/' + ids.project + '/messages');
  await page.getByRole('button', { name: 'New email', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(errors).toEqual([]);
});

test('reports expand with filter controls', async ({ open, page }) => {
  const errors = await open('/finance');
  await page.getByRole('button', { name: /^Expand and filter/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByText('Save to report', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('property overview has a single activity location', async ({ open, page, ids }) => {
  const errors = await open('/property/' + ids.property);
  await expect(page.getByText('Latest activity', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('property mail loads ten at a time without repeating the boundary row', async ({ page, open, ids }) => {
  const rows = Array.from({length: 21}, (_, i) => ({
    id: 'mail-' + i, subject: 'Message number ' + (i + 1), from_address: 'agent@example.test',
    direction: 'in', status: 'read', received_at: '2026-12-01T08:00:00Z',
  }));
  await page.route('**/api/email?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('property_id') !== ids.property) return route.fallback();
    const offset = Number(params.get('offset'));
    return route.fulfill({ json: rows.slice(offset, offset + Number(params.get('limit'))) });
  });
  const errors = await open('/property/' + ids.property + '/emails');
  const items = page.getByRole('button', { name: /^Message number / });
  await expect(items).toHaveCount(10);
  const more = page.getByRole('button', { name: 'Show more', exact: true });
  await more.click();
  await expect(items).toHaveCount(20);
  await more.click();
  await expect(items).toHaveCount(21);
  await expect(more).toHaveCount(0);
  expect(errors).toEqual([]);
});
