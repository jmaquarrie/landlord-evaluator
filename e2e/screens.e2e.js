// Every screen, on a computer and a phone, light and dark: it opens, has a title, fits, and can be read and used.
import { barriers, expect, test } from './app.mjs';

const SETTINGS = ['account', 'connections', 'appearance', 'notifications', 'domain', 'email', 'ai', 'freeagent', 'drive', 'calendar', 'research', 'fields', 'lists', 'templates', 'rules', 'autopilot', 'agents', 'workflows', 'recipes', 'server', 'users', 'mcp', 'enhancements'];
const SCREENS = [
  '/', '/inbox', '/email', '/email/:email', '/whatsapp', '/calls', '/viewings', '/scan', '/portfolio', '/owners', '/entity/:entity', '/rental-rules', '/strategy',
  '/property/:property', '/property/:property/tenancy', '/property/:property/maintenance', '/property/:property/finances', '/property/:property/documents', '/property/:property/messages',
  '/deals', '/deal/:deal', '/deal/:deal/options', '/deal/:deal/viewing', '/deal/:deal/messages', '/deal/:deal/notes', '/deal/:deal/files', '/buy-box', '/deal-inbox', '/outreach', '/areas', '/rents',
  '/tasks', '/project/:project', '/project/:project/budget', '/project/:project/files', '/project/:project/review', '/tenant-projects', '/maintenance', '/dashboards', '/dashboards/sales', '/dashboards/:dashboard', '/reports', '/reports/new', '/reports/:report', '/reports/:pivot',
  '/finance', '/finance/transactions', '/finance/reports', '/finance/borrowing', '/finance/insurance', '/finance/suppliers', '/finance/invoices', '/invoice/new', '/invoice/:draftinvoice', '/invoice/:invoice', '/invoice/:editedinvoice', '/statement/:statement', '/lender-pack?entity=:entity', '/growth',
  '/contacts', '/contact/:contact', '/contact/:contact/messages', '/companies', '/company/:company', '/lists', '/recipes', '/recipes/:recipe', '/recipes/runs', '/recipes/runs/:run', '/recipes/:recipe?tab=history', '/recipes/:recipe?tab=errors', '/recipes/one-shots', '/recipes/marketplace', '/recipes/tables', '/recipes/data',
  '/chat', '/ask', '/changelog', '/history', '/history/logs', ...SETTINGS.map((s) => `/settings/${s}`),
];

// Pages about one thing say the answer first. No page has two.
const ANSWERS = ['/deal/:deal', '/project/:project', '/finance', '/statement/:statement', '/lender-pack?entity=:entity'];

for (const screen of SCREENS) {
  test(screen, async ({ page, open, ids }) => {
    const errors = await open(screen.replace(/:(\w+)/, (_, key) => ids[key]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'the page is wider than the screen').toBeLessThanOrEqual(0);
    expect(await page.locator('main .bg-brand-bright:is(button, a):not(:disabled):visible').allInnerTexts().then((all) => (all.length > 1 ? all : [])), 'more than one orange button').toEqual([]);
    const answers = await page.locator('main [data-answer]:visible').count();
    if (ANSWERS.includes(screen)) expect(answers, 'the answer comes first').toBe(1);
    else expect(answers, 'one answer to a page').toBeLessThanOrEqual(1);
    if (['/property/:property', '/deal/:deal'].includes(screen)) await expect(page.getByRole('group', { name: 'Key figures' }).locator('[data-figure]')).toHaveCount(6);
    if (screen === '/changelog') {
      await page.getByRole('searchbox', { name: 'Search changes' }).fill('#220');
      await expect(page.getByRole('link', { name: 'View pull request 220', exact: true })).toBeVisible();
    }
    expect(await barriers(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}
