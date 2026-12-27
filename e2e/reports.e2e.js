// Print and Save as PDF: what is on the page is in the file, and the menus are not.
import { readFile } from 'node:fs/promises';
import { extractText, getDocumentProxy } from 'unpdf';
import { expect, test } from './app.mjs';

const choose = async (page, name) => {
  await page.locator('main').getByRole('button', { name: 'Actions', exact: true }).first().click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};
/** The amounts on screen now. Read from the page, because another test agrees a price on one of the same deals. */
const amounts = (page) => page.locator('main').locator('[data-figure], [data-line], td').filter({ visible: true }).allInnerTexts()
  .then((all) => [...new Set(all.join(' ').match(/£[\d,]*\d/g))].filter((a) => a !== '£0'));
const REPORTS = [
  ['/dashboards', ['Finance dashboard', 'Portfolio value', 'Rental cashflow, next 12 months']],
  ['/dashboards/sales', ['Sales dashboard', 'Lead 0%', 'Dec 20']],
  ['/dashboards/:dashboard', ['My numbers', 'Deal value by strategy', 'Priya Agent']],
  ['/reports/:report', ['Deals by stage', 'Matching records', 'Offered', 'Total']],
  ['/finance/reports', ['Profit and loss', 'Running costs']],
];

for (const [screen, has] of REPORTS) {
  test(`${screen} as a PDF`, async ({ page, open, ids }) => {
    await page.route('**/api/events*', (route) => route.abort()); // nothing changes on screen while the file is made
    await open(screen.replace(/:(\w+)/, (_, key) => ids[key]));
    const shown = await amounts(page);
    if (screen.startsWith('/dashboards')) expect(shown.length).toBeGreaterThan(1);
    const [file] = await Promise.all([page.waitForEvent('download'), choose(page, 'Save as PDF')]);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(await readFile(await file.path()))), { mergePages: true });
    for (const words of [...has, ...shown]) expect(text).toContain(words);
    for (const words of ['Show on Today', 'Actions', 'Stress test', 'Add report']) expect(text).not.toContain(words);
  });
}

test('Print opens the print window on a computer, and offers the PDF on a phone', async ({ page, open, isMobile }) => {
  // The test browser has no PDF viewer, so this stands in for one.
  await page.addInitScript(() => {
    new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach((n) => n.title === 'Report to print' && n.dispatchEvent(new Event('load'))))).observe(document, { childList: true, subtree: true });
    navigator.canShare = undefined;
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true });
    const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      get() { return this.title === 'Report to print' ? { focus() {}, print: () => { window.printed = this.src; } } : real.get.call(this); },
    });
  });
  await open('/dashboards/sales');
  await choose(page, 'Print');
  if (isMobile) await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  else await expect.poll(() => page.evaluate(() => window.printed)).toMatch(/^blob:/);
});
