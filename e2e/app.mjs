// A signed-in page for the browser tests, with the records e2e/server.mjs made.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, test as base } from '@playwright/test';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const state = () => JSON.parse(readFileSync(path.join(import.meta.dirname, '.state.json'), 'utf8'));

export { expect };
export const test = base.extend({
  signedInAs: ['cookie', { option: true }], // or 'managerCookie': see e2e/server.mjs
  ids: async ({}, use) => use(state().ids),
  /** open(path) goes to a page and waits until it has loaded. `errors` are the faults since. */
  open: async ({ page, context, baseURL, signedInAs }, use) => {
    const [name, ...value] = state()[signedInAs].split('=');
    await context.addCookies([{ name, value: value.join('='), url: baseURL }]);
    await context.route((url) => url.origin !== baseURL, (route) => route.abort()); // maps, fonts and price data
    await context.addInitScript(() => localStorage.setItem('nectaros:appearance', JSON.stringify({ mode: 'device' }))); // light or dark from the first moment, as on a second visit
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
    await use(async (to) => {
      errors.length = 0;
      await page.goto(`/#${to}`);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
      await expect(page.locator('main [role="status"][aria-label="Loading"]')).toHaveCount(0);
      return errors;
    });
  },
});

/** What axe finds that would stop someone using the page. */
export async function barriers(page) {
  // meta-viewport is off: no pinch zoom on a phone is Josh's choice.
  // No half-faded colours: a button can still be changing when the check runs.
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], rules: { 'meta-viewport': { enabled: false } }, resultTypes: ['violations'] }))
    .violations
    // Behind an open popup nothing can be pressed, and what its edge half covers only looks too small. screens.e2e.js checks every page uncovered.
    .map((v) => (v.id === 'target-size' && document.querySelector('[role="dialog"]') ? { ...v, nodes: v.nodes.filter((n) => document.querySelector(n.target[0])?.closest('[role="dialog"]')) } : v))
    .filter((v) => v.nodes.length)
    .map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.html.slice(0, 160)).join('\n   ')}`));
}
