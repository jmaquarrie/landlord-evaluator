// What is behind a figure, whose an event is, and where Settings opens. Nothing here changes a record.
import { expect, test } from './app.mjs';

test('pressing a bar opens the records behind it', async ({ page, open, ids }) => {
  await open(`/dashboards/${ids.dashboard}`);
  await page.locator('main .recharts-bar-rectangle').first().click();
  const window = page.getByRole('dialog', { name: 'Lead' });
  await expect(window.getByRole('row').nth(1)).toContainText('Lead');
  await window.locator('footer').getByRole('button', { name: 'Close' }).click();
  await expect(window).toHaveCount(0);
});

test('an event says whose it is', async ({ page, open }) => {
  await open('/');
  await expect(page.locator('main').getByRole('link', { name: /Viewing: Alpha Avenue/ }).getByRole('img', { name: 'Owner: Sam Sample' })).toBeVisible();
});

test('Settings opens an overview for owners and puts account first on phones', async ({ page, open, isMobile }) => {
  await open('/settings');
  if (isMobile) {
    const first = page.locator('main li a').filter({ visible: true }).first();
    await expect(first).toHaveText('My account');
    await first.click();
  }
  if (isMobile) await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeAttached();
  else await expect(page.getByRole('heading', { name: 'Workspace overview' })).toBeVisible();
});

test('a point on a Finance chart opens the month behind it', async ({ page, open }) => {
  await open('/finance');
  await page.locator('main').getByRole('button', { name: 'Each month' }).click();
  await expect(page.getByRole('dialog', { name: 'Month by month' }).getByRole('row')).toHaveCount(4);
  await open('/finance/cashflow');
  await page.locator('[data-section="cashflow"] .recharts-surface').first().click();
  await expect(page.getByRole('dialog', { name: /^Sample Homes Ltd, / }).getByRole('row', { name: /^Rent/ })).toBeVisible();
});

test('a property shows its returns against the deal', async ({ page, open, ids }) => {
  await open(`/property/${ids.property}/returns`);
  await expect(page.getByRole('row', { name: /^Rent a month/ })).toContainText('£795');
});

test('the old Finance dashboard and Net worth open where they are now', async ({ page, open }) => {
  await open('/dashboards/finance');
  await expect(page).toHaveURL(/#\/finance$/);
  await open('/finance/networth');
  await expect(page.locator('[data-section="balance-sheet"]').getByText('Total assets').first()).toBeVisible();
});

test('a report is made by finishing a sentence', async ({ page, open }) => {
  await open('/reports/new');
  const say = page.getByRole('region', { name: 'What this report shows' });
  await say.getByLabel('Records').selectOption({ label: 'loans & mortgages' });
  await say.getByLabel('Measure').selectOption({ label: 'total balance' });
  await say.getByLabel('Group by').selectOption({ label: 'lender' });
  await say.getByLabel('Shown as').selectOption({ label: 'a table of figures' });
  await expect(page.getByLabel('Report name')).toHaveValue('Total balance of loans & mortgages by lender');
  await expect(page.getByRole('row', { name: /Sample Bank/ }).first()).toContainText('£48,000');
});
