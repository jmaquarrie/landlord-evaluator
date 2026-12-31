// Pages with nothing in them wait under More, one place says whether each connection works, and records
// start with their answer (decisions 221 to 226).
import { expect, test } from './app.mjs';

// Scans, because whatsapp.e2e.js puts messages in WhatsApp.
test('pages with nothing in them are under More, and still open', async ({ page, open, isMobile }) => {
  await open('/email');
  const tabs = page.getByRole('navigation', { name: 'Pages in Inbox' });
  await expect(tabs.getByRole('link', { name: 'Scans' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More pages in Inbox' }).click();
  await page.getByRole('menuitem', { name: /Scans/ }).click();
  await expect(page).toHaveURL(/#\/scan/);
  await expect(tabs.locator('[aria-current="page"]')).toHaveText('Scans');
  if (isMobile) return;
  await page.locator('[data-menu-group="Inbox"]').getByRole('link', { name: 'Inbox' }).hover(); // pointing at it opens it, and a click would close it again
  await expect(page.locator('[data-menu-group="Inbox"]').getByRole('link', { name: 'WhatsApp' })).toBeVisible();
  await expect(page.getByText('empty so far')).toHaveCount(0); // listed like the rest (F-624)
});

test('a menu opened the moment a page changes stays open', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the side menu');
  await open('/email');
  await page.evaluate(() => {
    const group = document.querySelector('[data-menu-group="Inbox"]');
    const row = group.querySelector('a').parentElement;
    new MutationObserver((_, watch) => { watch.disconnect(); row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); })
      .observe(document.querySelector('[data-tour="section-bar"]'), { childList: true, subtree: true, attributes: true, characterData: true });
    window.location.hash = '#/viewings';
  });
  await expect(page.locator('main')).toContainText('Viewing: Alpha Avenue');
  await expect(page.locator('[data-menu-group="Inbox"]').getByRole('link', { name: 'WhatsApp' })).toBeVisible(); // only in the open menu
});

test('pointing at the menu opens it when what the pointer was on has just closed', async ({ page, open, isMobile }) => {
  test.skip(isMobile, 'the side menu');
  await open('/email');
  // The browser then sends a mouseover from what was underneath, with no mouseout before it.
  await page.evaluate(() => document.querySelector('[data-menu-group="Inbox"] a').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.querySelector('main') })));
  await expect(page.locator('[data-menu-group="Inbox"]').getByRole('link', { name: 'WhatsApp' })).toBeVisible();
});

test('Settings lists every connection and links to where it is set up', async ({ page, open }) => {
  await open('/settings/connections');
  await page.getByRole('button',{name:'Add integration'}).click();
  await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: 'FreeAgent' }).getByText('Not set up')).toBeVisible();
  await page.getByRole('link', { name: 'Set up AI calls' }).click();
  await expect(page.getByRole('heading', { name: /^Providers/ })).toBeInViewport();
});

test('a note is one button, and is kept with the record', async ({ page, open, ids }) => {
  await open(`/project/${ids.project}`);
  await page.getByRole('button', { name: 'Add note' }).click();
  const first = page.getByRole('dialog', { name: 'Add note' });
  await first.getByRole('textbox', { name: 'Note' }).fill('Skip arrives Monday');
  await first.getByText('Also create a task').click();
  await first.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(first).toHaveCount(0);
  await expect(page.getByText('Note and task saved')).toBeVisible();
  await open(`/project/${ids.project}/files`);
  await expect(page.getByText(/\] Skip arrives Monday/)).toBeVisible();
  await open(`/property/${ids.property}`);
  await expect(page.getByRole('textbox', { name: 'Note' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add note' }).click();
  const popup = page.getByRole('dialog', { name: 'Add note' });
  await popup.getByRole('textbox', { name: 'Note' }).fill('Gutter needs clearing');
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByText('Gutter needs clearing').first()).toBeVisible();
});
