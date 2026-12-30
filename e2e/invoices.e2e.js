// An invoice from start to finish: written, seen as it will print, issued with its own number, paid, and grouped by sender.
import { expect, test } from './app.mjs';

test('write, issue and pay an invoice', async ({ page, open, isMobile }) => {
  const errors = await open('/invoice/new');
  await page.getByLabel('From').selectOption({ label: 'Sample Homes Ltd' });
  await page.getByLabel('To', { exact: true }).fill('Casey Client');
  await page.getByLabel('Their address').fill('9 Sample Lane');
  await page.getByRole('button', { name: 'Labour' }).click();
  await page.getByLabel('Qty').fill('2');
  await page.getByLabel('Price (£)').fill('45.50');
  if (isMobile) await page.getByRole('button', { name: 'Preview' }).or(page.getByRole('radio', { name: 'Preview' })).or(page.getByRole('tab', { name: 'Preview' })).first().click();
  const paper = page.getByRole('region', { name: 'Preview' });
  await expect(paper.getByText('Casey Client')).toBeVisible();
  await expect(paper.getByText('£91.00').first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' }).first()).toBeAttached();
  await expect(page).not.toHaveURL(/invoice\/new/);

  await page.getByRole('button', { name: 'Issue', exact: true }).click();
  const popup = page.getByRole('dialog', { name: /^Issue SH-\d{4}$/ });
  await expect(popup.getByRole('switch', { name: /FreeAgent/ })).toHaveCount(0); // this sender has no account
  const saved = page.waitForEvent('download');
  await popup.getByRole('button', { name: 'Issue', exact: true }).click();
  expect((await saved).suggestedFilename()).toMatch(/\.pdf$/);

  const email = page.getByRole('dialog').last();
  await expect(email.getByLabel('Subject')).toHaveValue(/^Invoice SH-\d{4} from Sample Homes Ltd$/);
  await expect(email.getByText('Hermes can’t send files')).toBeVisible(); // nothing else is set up here
  await email.getByRole('button', { name: 'Cancel' }).click();
  const drop = page.getByRole('button', { name: 'Close without saving' }).or(page.getByRole('button', { name: 'Discard' }));
  if (await drop.count()) await drop.first().click();

  await page.getByRole('button', { name: 'Mark paid' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark paid' }).click();
  await expect(page.locator('main').getByText('Paid', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator('main').getByText('Paid', { exact: true }).first()).toBeVisible();

  await open('/finance/invoices');
  await expect(page.getByText('Casey Client').filter({ visible: true }).first()).toBeVisible();
  for (const name of ['Sample Homes Ltd', 'Alex Sample']) await expect(page.locator('main').getByText(name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a sender is set up in Settings', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'once is enough');
  await open('/settings/finance');
  await page.getByRole('button', { name: /^Invoices you send/ }).click();
  const row = page.getByRole('row', { name: /Sam Sample/ });
  await row.getByRole('button', { name: 'Set up' }).click();
  const popup = page.getByRole('dialog', { name: 'Invoices from Sam Sample' });
  await popup.getByLabel('Address').fill('4 Sample Road');
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(row.getByText('SS-0001')).toBeVisible();
});
