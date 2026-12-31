// What was asked of the top bar and the reports on 28 December (decision 220).
import { expect, test } from './app.mjs';

test('one row on a computer: the tabs, the page’s buttons, then the bell at the far right', async ({ page, open, ids, isMobile }) => {
  const box = (l) => l.boundingBox();
  const width = page.viewportSize().width;
  if (isMobile) {
    await open('/finance');
    const bell = await box(page.getByRole('banner').first().getByRole('button', { name: /^Notifications/ }));
    const maestro = await box(page.locator('[data-tour="voice-maestro-mobile"]'));
    expect(maestro.x).toBeGreaterThanOrEqual(bell.x+bell.width);
    expect(width - maestro.x - maestro.width).toBeLessThan(16);
    return;
  }
  const bar = page.locator('[data-tour="section-bar"]');
  for (const at of ['/finance', '/finance/pnl', '/portfolio', '/tasks', '/dashboards/sales', `/dashboards/${ids.dashboard}`, `/reports/${ids.report}`, `/property/${ids.property}`, `/contact/${ids.contact}`, `/deal/${ids.deal}`]) {
    await open(at);
    const [row, bell, actions] = [await box(bar), await box(bar.getByRole('button', { name: /^Notifications/ })), await box(bar.locator('[data-tour="section-actions"]'))];
    expect(row.height, at).toBeLessThanOrEqual(49);
    expect(width - bell.x - bell.width, at).toBeLessThan(24);
    expect(actions.x + actions.width, at).toBeLessThanOrEqual(bell.x);
  }
  await open('/finance');
  await expect(bar.getByRole('link', { name: 'Transactions' })).toBeVisible();
});

test('each finance report is a page of its own, with its own filters', async ({ page, open }) => {
  await open('/finance/reports');
  const reports = page.getByRole('navigation', { name: 'Reports' });
  await expect(reports.getByRole('button')).toHaveText(['Profit and loss', 'Cashflow', 'Balance sheet']);
  await expect(page.getByText('Running costs').first()).toBeVisible();
  const filters = page.getByRole('group', { name: 'Filters' });
  await filters.getByText('Quarterly').click();
  await expect(page.locator('[data-answer]')).toHaveCount(0);
  await reports.getByRole('button', { name: 'Cashflow' }).click();
  await filters.getByLabel('How far ahead').selectOption('24');
  await expect(page.getByText('Net cash, next 24 months').first()).toBeVisible();
});

test('a report on a dashboard is filtered over the page, and kept only when saved', async ({ page, open, ids, isMobile }) => {
  test.skip(isMobile, 'both share one account, so one of them saves');
  await open(`/dashboards/${ids.dashboard}`);
  await expect(page.getByRole('button', { name: /^Expand and filter / })).toHaveCount(10);
  // One of your own.
  const press = () => page.getByRole('button', { name: 'Expand and filter Deals by stage' }).click();
  await press();
  const popup = page.getByRole('dialog', { name: 'Deals by stage' });
  await popup.getByRole('button', { name: 'Only where…' }).click();
  await popup.getByLabel('Filter 1 field').selectOption({ label: 'stage' });
  await popup.getByLabel('Filter 1 rule').selectOption('eq');
  const ran = page.waitForResponse((r) => r.url().endsWith('/report-builder/run') && r.request().postData().includes('Offered'));
  await popup.getByLabel('Filter 1 value').fill('Offered');
  expect((await (await ran).json()).totals.totalRecords).toBe(1);
  await popup.locator('footer').getByRole('button', { name: 'Close' }).click();
  await expect(popup).toHaveCount(0); // it doesn't ask first
  await press();
  await expect(popup.getByLabel('Filter 1 value')).toHaveCount(0);
  await popup.getByLabel('Dates').selectOption('uk_tax_year');
  await popup.getByRole('button', { name: 'Save to report' }).click();
  await expect(popup).toHaveCount(0);
  await press();
  await expect(popup.getByLabel('Dates')).toHaveValue('uk_tax_year');
  await popup.getByLabel('Dates').selectOption('all_time'); // left as it was found
  await popup.getByRole('button', { name: 'Save to report' }).click();
  await expect(popup).toHaveCount(0);
  // One the app comes with.
  const figures = page.getByRole('dialog', { name: 'Net worth in figures' });
  const pressFigures = () => page.getByRole('button', { name: 'Expand and filter Net worth in figures' }).click();
  await pressFigures();
  await expect(figures.getByText('Total assets')).toBeVisible();
  await figures.getByLabel('Date range').selectOption('2025');
  await figures.locator('footer').getByRole('button', { name: 'Close' }).click();
  await pressFigures();
  await expect(figures.getByLabel('Date range')).toHaveValue('');
  await figures.getByLabel('Date range').selectOption('2025');
  await figures.getByRole('button', { name: 'Save to report' }).click();
  await pressFigures();
  await expect(figures.getByLabel('Date range')).toHaveValue('2025');
  await figures.getByLabel('Date range').selectOption('');
  await figures.getByRole('button', { name: 'Save to report' }).click();
});

test('an iPhone finds one solid colour at the very top, so it draws no fade over the top bar', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'the phone’s layout');
  await open('/');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'default');
  await page.mouse.wheel(0, 600);
  // Safari looks at the middle of the screen, 4px down, for a full-width bar that stays put.
  const bar = await page.evaluate(() => {
    let el = document.elementFromPoint(window.innerWidth / 2, 4);
    const blurs = [];
    while (el && !['fixed', 'sticky'].includes(getComputedStyle(el).position)) { blurs.push(getComputedStyle(el).backdropFilter); el = el.parentElement; }
    const style = getComputedStyle(el);
    return { tag: el.tagName, top: el.getBoundingClientRect().top, gap: window.innerWidth - el.offsetWidth, colour: style.backgroundColor, picture: style.backgroundImage, blurs: [...blurs, style.backdropFilter].filter((b) => b !== 'none') };
  });
  expect(bar).toMatchObject({ tag: 'HEADER', top: 0, gap: 0, picture: 'none', blurs: [] });
  expect(bar.colour).toMatch(/^rgb\(/); // rgba would let the page show through
});
