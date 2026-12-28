// A manager sees the areas they have (calendar, properties, work and contacts in e2e/server.mjs) and nothing else.
import { barriers, expect, test } from './app.mjs';

test.use({ signedInAs: 'managerCookie' });

const OPEN = ['/', '/viewings', '/portfolio', '/property/:property', '/property/:property/tenancy', '/property/:property/documents', '/rental-rules',
  '/tasks', '/project/:project', '/maintenance', '/contacts', '/contact/:contact', '/company/:company', '/settings/account', '/settings/notifications'];
const SHUT = ['/email', '/email/:email', '/calls', '/scan', '/deals', '/deal/:deal', '/finance', '/finance/borrowing', '/statement/:statement', '/owners', '/dashboards', '/reports',
  '/recipes', '/lists', '/history', '/chat', '/ask', '/workflows', '/workshop', '/settings/users', '/settings/ai', '/settings/domain', '/settings/mcp'];
const ELSEWHERE = /^#\/(email|call|scan|deal|finance|statement|owners|entity|dashboards|reports|recipes|lists|history|chat|ask|workflows|workshop|growth)|^#\/settings\/(?!account|appearance|notifications)/;
const at = (screen, ids) => screen.replace(/:(\w+)/, (_, key) => ids[key]);
const shut = (page) => page.getByText('Not part of your account');

test('pages in their areas open, with nothing that leads out of them', async ({ page, open, ids }) => {
  test.setTimeout(90000);
  for (const screen of OPEN) {
    expect(await open(at(screen, ids)), screen).toEqual([]);
    await expect(shut(page), screen).toHaveCount(0);
    // A mention in a sentence stays as plain text (src/index.css), but a menu leaves the page out.
    const links = await page.locator('a[href^="#/"]:visible').evaluateAll((all) => all
      .filter((a) => getComputedStyle(a).pointerEvents !== 'none' || !a.closest('main, [aria-label="Breadcrumb"]')).map((a) => a.getAttribute('href')));
    expect(links.filter((href) => ELSEWHERE.test(href)), screen).toEqual([]);
    expect(await barriers(page), screen).toEqual([]);
  }
});

test('typing the address of any other page says it is not theirs', async ({ page, open, ids }) => {
  test.setTimeout(90000);
  for (const screen of SHUT) {
    await open('/settings/account'); // away from the last one, so its message can't be mistaken for this one's
    await expect(shut(page)).toHaveCount(0);
    await open(at(screen, ids));
    await expect(shut(page), screen).toBeVisible();
  }
});

test('search does not offer pages they do not have', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the same search opens from a button on a phone');
  await open('/');
  await page.getByRole('button', { name: /Search or run/i }).first().click();
  const search = page.getByLabel('Search everything');
  await search.fill('finance');
  await page.waitForTimeout(600);
  await expect(page.locator('a[href^="#/finance"], a[href^="#/settings/ai"]')).toHaveCount(0);
});
