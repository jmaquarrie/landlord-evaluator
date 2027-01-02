// What was asked for on 28 December (F-610 to F-627, and the Companies House key).
import { expect, test } from './app.mjs';

const box = (l) => l.boundingBox();

test('a deal always remortgages, and a price picked from a button can be put back', async ({ page, open }) => {
  const errors = await open('/deal/d3/brr');
  const how = page.getByRole('group', { name: 'How you buy it' }).or(page.getByRole('radiogroup', { name: 'How you buy it' }));
  await expect(how.getByText('Remortgage later')).toBeVisible();
  await expect(page.getByText('Keep mortgage')).toHaveCount(0);
  await expect(page.getByText('Early repayment charge')).toHaveCount(0);
  await how.getByText('Remortgage later').click();
  await expect(page.getByLabel('Months to refinance')).toHaveValue('24');
  const [beds, baths] = [await box(page.getByLabel('Bedrooms')), await box(page.getByLabel('Bathrooms'))];
  expect(beds.y).toBe(baths.y); // side by side, on a phone too

  const price = page.getByLabel('Purchase price');
  const before = await price.inputValue();
  const use = page.getByRole('button', { name: 'Use as purchase price' });
  const words = page.getByText(/^Max offer for/);
  expect((await box(use)).x).toBeCloseTo((await box(words)).x, 0);
  await use.click();
  await expect(price).not.toHaveValue(before);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(price).toHaveValue(before);
  await expect(page.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Today goes from the greeting straight to the figures', async ({ page, open }) => {
  await open('/');
  await expect(page.getByLabel('The month so far')).toHaveCount(0);
});

test('Calls opens a table of contacts to search by name, type or number', async ({ page, open }) => {
  await open('/calls');
  await page.getByRole('button', { name: 'New Call', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'New call' });
  const search = popup.getByLabel('Name or phone number');
  await expect(popup.getByRole('row')).toHaveCount(3); // the headings and two people
  await popup.getByLabel('Type of contact').selectOption('Contractor');
  await expect(popup.getByRole('row')).toHaveCount(2);
  await popup.getByLabel('Type of contact').selectOption('');
  await search.fill('01253 000001');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: /^Priya Agent/ }).click();
  await expect(page.getByRole('dialog', { name: 'Call Priya Agent' })).toBeVisible();
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByLabel('Name or phone number').fill('07700 900999');
  await expect(page.getByText('Nobody saved has this number')).toBeVisible();
});

test('a new date in a list of tasks asks about the tasks waiting for it, and a stray click is not an answer', async ({ page, open, ids, isMobile }) => {
  test.skip(isMobile, 'on a phone the date opens the task');
  for (const where of [`/project/${ids.project}/tasks`, '/tasks']) {
    await open(where);
    await page.getByRole('button', { name: 'Change due date of Instruct solicitor' }).first().click();
    await page.getByLabel('Due date of Instruct solicitor').first().fill(where === '/tasks' ? '2027-02-03' : '2027-01-20');
    const question = page.getByRole('dialog', { name: /waiting tasks? too/ });
    await expect(question).toBeVisible({ timeout: 1000 }); // at once, not after a wait
    await page.mouse.click(5, 5);
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Leave as they are' }).click();
    await expect(question).toHaveCount(0);
  }
});

test('project bars are one height, and a task’s name is level with its box', async ({ page, open }) => {
  await open('/tasks');
  const bar = page.getByRole('button', { name: /^(Collapse|Expand) project/ }).first().locator('..');
  const height = async () => (await box(bar)).height;
  const usual = await height();
  await bar.getByRole('heading').getByRole('link').evaluate((a) => { a.textContent = 'A very long project name that would never fit on one line of any phone or most computers, however it is held'; });
  expect(await height()).toBe(usual);
  const tick = page.getByRole('checkbox', { name: /^Complete / }).first();
  const name = page.getByText((await tick.getAttribute('aria-label')).slice('Complete '.length), { exact: true }).first();
  const middle = async (l) => { const b = await box(l); return b.y + b.height / 2; };
  expect(Math.abs((await middle(tick)) - (await middle(name)))).toBeLessThan(3);
  await expect(page.getByRole('link', { name: 'Add event' }).first()).toBeVisible();
});

test('Show on Today takes no room beside a report’s title', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'it shows when you point at a report');
  await open('/finance/balance-sheet');
  const card = page.locator('[class*="group/card"]').filter({ has: page.getByRole('heading', { name: 'Property assets' }) });
  const header = card.getByRole('heading', { name: 'Property assets' }).locator('xpath=ancestor::div[contains(@class, "min-h-")][1]');
  const before = await box(header);
  await card.hover();
  const link = card.getByRole('button', { name: 'Show on Today' });
  await expect(link).toHaveCSS('opacity', '1');
  expect((await box(header)).height).toBe(before.height);
  await link.evaluate((b) => b.closest('span').remove());
  expect((await box(header)).height).toBe(before.height); // the same with no link at all
});

const ENTRY = { id: 'r1', property_id: 'p', property_name: '12 Sample Street', entity_name: 'Sample Homes Ltd', period_month: '2026-12', due_on: '2026-12-01', expected_amount: 795, received_amount: 0,
  agent_fee_amount: 0, deductions_amount: 0, variance: -795, status: 'arrears', discrepancy_flags: ['unpaid'], ledger_line_id: null };
test('rent received can be changed, and tied to a transaction that fills it in', async ({ page, open }) => {
  let sent = null;
  await page.route('**/api/rent-ledger?*', (r) => r.fulfill({ json: { summary: { expected: 795, received: 0, arrears: 795, unpaidCount: 1, discrepancyCount: 1 }, entries: [ENTRY] } }));
  await page.route('**/api/rent-ledger', (r) => r.fulfill({ json: { summary: { expected: 795, received: 0, arrears: 795, unpaidCount: 1, discrepancyCount: 1 }, entries: [ENTRY] } }));
  await page.route('**/api/rent-ledger/r1/lines', (r) => r.fulfill({ json: [{ id: 'l1', date: '2026-12-03', description: 'Sample payment', category: 'Rent', amount: 715.5 }] }));
  await page.route('**/api/rent-ledger/r1', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: ENTRY }); });
  await open('/finance/rent-ledger');
  await page.getByRole('button', { name: /Change what was received for 12 Sample Street/ }).click();
  const popup = page.getByRole('dialog', { name: /Rent received/ });
  await popup.getByLabel('Transaction').selectOption('l1');
  await expect(popup.getByLabel('Amount received (£)')).toHaveValue('715.5');
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup).toHaveCount(0);
  expect(sent).toEqual({ received_amount: 715.5, ledger_line_id: 'l1' });
});

test('the Companies House key has a box in Settings › Connections', async ({ page, open }) => {
  await open('/settings/connections');
  await page.getByRole('button',{name:'Add integration'}).click();
  await page.getByRole('button', { name: 'Set up Companies House' }).click();
  const popup = page.getByRole('dialog', { name: 'Companies House' });
  await expect(popup.getByRole('button', { name: 'Save key' })).toBeDisabled();
  await popup.getByLabel('API key').fill('sample-key');
  await expect(popup.getByRole('button', { name: 'Save key' })).toBeEnabled();
  await popup.getByRole('button', { name: 'Cancel' }).click();
});
