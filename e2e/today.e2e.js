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
    localStorage.setItem('nectaros:appearance', JSON.stringify({ mode: 'device', background: true, pattern: 'streets', look: 'clean' }));
    window.dispatchEvent(new Event('nectar:appearance'));
  });
  await expect(page.locator('[data-background]')).toBeVisible();
  const box = (l) => l.boundingBox();
  const bar = await box(page.getByRole('banner').first());
  expect((await box(page.locator('[data-background]'))).y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(page.getByRole('button', { name: 'Ask the assistant' }).getByText('Ask')).toBeHidden();
  const row = page.locator('li', { has: page.getByRole('button', { name: /^More for/ }) }).first();
  await expect(row.getByText('Open',{exact:true})).toBeHidden();
  const link=row.getByRole('link');
  const href=await link.getAttribute('href');
  const area=await box(row);
  expect((await box(link)).width).toBeGreaterThanOrEqual(area.width-2);
  await row.getByRole('button',{name:/^More for/}).click();
  await expect(page.getByRole('menuitem',{name:/Remind me next month/})).toBeVisible();
  await page.keyboard.press('Escape');
  await row.click({position:{x:50,y:18}});
  await expect.poll(()=>new URL(page.url()).hash).toBe(href);
});
