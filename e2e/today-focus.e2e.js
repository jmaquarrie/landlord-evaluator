import { expect, test } from './app.mjs';

test('Focus shows owner tools', async ({ page, open }) => {
  const errors = await open('/');
  const focus = page.getByRole('heading', { name: 'Portfolio health' });
  await expect(focus).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today’s schedule' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Automations' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask Maestro' })).toBeVisible();
  await page.getByRole('button', { name: 'Snooze Chase the EICR for 12 Sample Street' }).click();
  await expect(page.getByRole('dialog', { name: 'Snooze until' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Focus keeps priorities available with no approvals', async ({ page, open }) => {
  await page.route('**/api/approvals?*', route => route.fulfill({ json: [] }));
  const errors = await open('/');
  await expect(page.getByRole('region', { name: 'Pending approvals' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Priorities' })).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('Account layout', () => {
  test.use({ signedInAs: 'managerCookie' });
  test('Focus and Original views persist through reload and support the same settings button', async ({ page, open }) => {
    const errors = await open('/');
    const settings = page.getByRole('button', { name: 'Today settings' });
    const focus = page.getByRole('heading', { name: 'Today’s schedule' });
    await expect(focus).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Portfolio health' })).toBeHidden();
    const choose = async name => {
      await settings.click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    try {
      await choose('Original view');
      await expect(page.getByText('Headline figures', { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText('Headline figures', { exact: true })).toBeVisible();
      await expect(focus).toBeHidden();
      await choose('Focus view');
      await expect(focus).toBeVisible();
      await page.reload();
      await expect(focus).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await page.request.patch('/api/auth/preferences', { data: { todayLayout: 'focus' } });
    }
  });
});

test('Focus drills into gross rent by entity and property separately from Finance', async ({ page, open }) => {
  await page.route('**/api/today/briefing*', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const homes = [{ id: 'home', name: 'House A', received: 250, expected: 1000 }];
    data.rent = { received: 250, expected: 1500, collectedPct: 17, byEntity: [
      { id: 'one', name: 'First owner', received: 250, expected: 1000, homes },
      { id: 'two', name: 'Second owner', received: 0, expected: 500, homes: [{ id: 'other', name: 'House B', received: 0, expected: 500 }] },
    ], finance: { received: 900, byEntity: [{ id: 'one', name: 'First owner', received: 900, homes: [] }] } };
    await route.fulfill({ response, json: data });
  });
  const errors = await open('/');
  await page.getByText('Rent received by entity').click();
  await page.getByText('First owner', { exact: true }).filter({visible:true}).click();
  const row = page.getByRole('link', {name:/House A/});
  await expect(row).toContainText('£250');
  await expect(row).toHaveAttribute('href', '#/property/home/money');
  await expect(page.getByRole('link', {name:/House B/})).toBeHidden();
  await expect(page.getByText('Rent booked in Finance · £900')).toBeVisible();
  expect(errors).toEqual([]);
});
