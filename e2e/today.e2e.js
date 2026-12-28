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

test('the month so far is under the greeting in three lines at most', async ({ page, open }) => {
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

test('on a phone the background starts beneath the top bar, Ask is only its sign, and buttons sit beside what needs you', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'the phone’s layout');
  await open('/');
  await page.evaluate(() => {
    localStorage.setItem('nectaros:appearance', JSON.stringify({ mode: 'device', background: true, look: 'clean' }));
    window.dispatchEvent(new Event('nectar:appearance'));
  });
  await expect(page.locator('[data-background]')).toBeVisible();
  const box = (l) => l.boundingBox();
  const bar = await box(page.getByRole('banner').first());
  expect((await box(page.locator('[data-background]'))).y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(page.getByRole('button', { name: 'Ask the assistant' }).getByText('Ask')).toBeHidden();
  const row = page.locator('li', { has: page.getByRole('button', { name: /^More for/ }) }).first();
  const [text, more, action] = [await box(row.locator('div').first()), await box(row.getByRole('button', { name: /^More for/ })), await box(row.getByRole('link'))];
  expect(more.x).toBeGreaterThanOrEqual(text.x + text.width);
  expect(action.x).toBeGreaterThanOrEqual(more.x + more.width);
  expect(Math.abs(action.y - text.y)).toBeLessThan(12);
});
