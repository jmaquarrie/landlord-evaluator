// The strategy planner: editor on a computer, summary on a phone, and what you change is there next time.
import { expect, test, barriers } from './app.mjs';

const type = async (page, name, value) => { const box = page.getByRole('textbox', { name, exact: true }).first(); await box.fill(value); await box.press('Enter'); };

test('a phone can review the current plan from Portfolio without editing it', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  const saves = [];
  page.on('request', (r) => { if (r.url().endsWith('/strategy/current') && r.method() === 'PUT') saves.push(r); });
  const errors = await open('/portfolio');
  await page.getByRole('link', { name: 'Strategy', exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Strategy', exact: true })).toBeVisible();
  await expect(page.getByText(/Current plan/)).toBeVisible();
  await expect(page.getByText('Cash and funds', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Go back' }).click();
  await expect(page).toHaveURL(/#\/portfolio/);
  await page.getByRole('button', { name: 'Open the menu' }).click();
  await page.getByRole('button', { name: 'Show Portfolio pages' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Strategy' })).toBeVisible();
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('plan, compare, change areas, save a scenario and find it again', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'computers only');
  test.setTimeout(90000);
  const errors = await open('/strategy');
  const say = (words) => expect(page.getByRole('status').filter({ hasText: words }).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0); // no menus
  // A run that stopped half way leaves its plan behind, so start from the records.
  await page.getByRole('button', { name: 'NectarOS' }).or(page.getByRole('link', { name: 'NectarOS' })).first().waitFor();
  await page.getByRole('button', { name: /scenario|^My plan|^Bold/i }).first().click();
  await page.getByRole('button', { name: 'Start again from my records' }).click();
  await page.getByRole('radio', { name: 'Plan', exact: true }).click();
  await type(page, 'Cash I have', '40k');
  await type(page, 'Added each month', '1,000');
  await expect(page.getByRole('table').first().getByRole('row')).toHaveCount(5);
  await expect(page.locator('main [data-answer]')).toHaveCount(1);

  // Drag nothing: the arrow keys move a house, and its panel changes it.
  const house = page.getByRole('button', { name: /^Buy house 1,/ });
  const was = await house.getAttribute('aria-label');
  await house.focus(); await page.keyboard.press('ArrowRight');
  await say('House 1 moved to');
  expect(await house.getAttribute('aria-label')).not.toBe(was);
  await house.click();
  const side = page.getByRole('complementary', { name: 'Side panel' });
  await side.getByLabel('Size after works').selectOption('3');
  await say('House 1 updated');
  await type(side, 'Price', '£70,000');
  await expect(side.getByLabel('Price', { exact: true })).toHaveValue('£70,000');
  expect(await barriers(page)).toEqual([]);

  // Areas: one with figures, a full postcode, one of your own, and taking one off.
  await page.getByRole('radio', { name: 'Compare' }).click();
  await page.getByRole('button', { name: 'Change areas' }).click();
  await side.getByRole('button', { name: 'Add PR1' }).click();
  await side.getByLabel('Postcode area to add').fill('zz9 9zz'); await page.keyboard.press('Enter');
  await side.getByLabel('Place name').fill('Sampleton'); await side.getByLabel('What a typical terrace sells for').fill('90k'); await side.getByPlaceholder('Average rent a month, £').fill('650');
  await side.getByRole('button', { name: 'Add ZZ9' }).click();
  await expect(page.getByRole('rowheader', { name: /ZZ9 Sampleton/ })).toBeVisible();
  await side.getByRole('button', { name: 'Remove FY1 Central' }).click();
  await expect(page.getByRole('rowheader', { name: /FY1/ })).toHaveCount(0);
  expect(await barriers(page)).toEqual([]);

  // Without an AI it follows a few sentences, and changes nothing until you say so.
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await type(side, 'Ask, or say what changed', 'I’m getting £20,000 in June');
  await side.getByRole('button', { name: 'Change my plan' }).click();
  await expect(page.getByText(/Plus £20,000 in Jun/)).toBeVisible();

  await page.getByRole('button', { name: /^My plan/ }).click();
  const name = `Bold ${Date.now()}`;
  await type(side, 'Name for a new scenario', name);
  await expect(side.getByText('Open', { exact: true })).toBeVisible();
  await page.waitForResponse((r) => r.url().endsWith('/strategy/current') && r.ok());
  await page.reload();
  await expect(page.getByRole('button', { name })).toBeVisible();
  await expect(page.getByRole('rowheader', { name: /ZZ9 Sampleton/ })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Cash I have' })).toHaveValue('£40,000');
  await page.getByRole('button', { name }).click();
  await side.getByRole('button', { name: 'Delete' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: /^My plan/ })).toBeVisible();
  await side.getByRole('button', { name: 'Start again from my records' }).click();
  await page.waitForResponse((r) => r.url().endsWith('/strategy/current') && r.ok());
  expect(errors).toEqual([]);
});
