// What was asked of Today and a contact's timeline on 27 December (F-599, F-603, F-605).
import { expect, test } from './app.mjs';

test('one card of a long report goes on Today, not the whole report', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'both share one account, so one of them adds the card');
  const errors = await open('/finance/balance-sheet');
  const card = page.locator('.panel', { has: page.getByRole('heading', { name: 'Loans & liabilities' }) });
  await card.getByRole('button', { name: 'Show on Today' }).press('Enter'); // the test computer has no mouse to point with
  await expect(card.getByRole('button', { name: 'Remove from Today' })).toBeAttached();
  await open('/');
  await expect(page.getByText('Sample Bank').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Property assets' })).toHaveCount(0);
  await open('/finance/balance-sheet'); // left as it was found
  await card.getByRole('button', { name: 'Remove from Today' }).press('Enter');
  await expect(card.getByRole('button', { name: 'Show on Today' })).toBeAttached();
  expect(errors).toEqual([]);
});

test('the month so far is beside the greeting in three lines at most', async ({ page, open }) => {
  await page.route('**/api/review/month-so-far*', (r) => r.fulfill({ json: { words: 'December so far: £1,590 in and £412 of costs, so £1,178 profit. 3 viewings and 6 tasks done. '.repeat(4), by_ai: false } }));
  await open('/');
  const words = page.getByText('December so far');
  const lines = await words.evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
  expect(Math.round(lines)).toBe(3);
});

test('an entry on a contact’s timeline folds to its title', async ({ page, open, ids }) => {
  await open(`/contact/${ids.contact}`);
  const title = page.locator('article button[aria-expanded]').first();
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await title.click();
  await expect(title).toHaveAttribute('aria-expanded', 'false');
});
