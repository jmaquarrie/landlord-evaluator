// Getting about without a mouse, no pinch zoom, and what the app says when there is nothing to show.
import { expect, test } from './app.mjs';

const inside = (page, name) => page.evaluate((label) => !!document.activeElement.closest(`[role="dialog"][aria-label="${label}"]`), name);
const desktopOnly = ({ isMobile }) => isMobile;

test('a phone does not pinch zoom', async ({ page, open, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  const touch = await page.context().newCDPSession(page);
  const fingers = (type, apart) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: apart ? [{ x: 190 - apart, y: 400, id: 1 }, { x: 190 + apart, y: 400, id: 2 }] : [] });
  for (const screen of ['/', '/tasks', '/contacts?new=contact']) {
    await open(screen);
    await fingers('touchStart', 30);
    for (let apart = 40; apart <= 150; apart += 10) await fingers('touchMove', apart);
    await fingers('touchEnd');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.visualViewport.scale), screen).toBe(1);
  }
  // An iPhone's own pinch, which ignores the page's setting.
  expect(await page.evaluate(() => document.body.dispatchEvent(new Event('gesturestart', { bubbles: true, cancelable: true })))).toBe(false);
});

test('an address that opens nothing says so, with a way back', async ({ page, open }) => {
  await open('/no-such-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await open('/property/00000000-0000-0000-0000-000000000000');
  await expect(page.getByRole('heading', { name: 'Property not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to properties' }).click();
  await expect(page.getByText('12 Sample Street').first()).toBeVisible();
});

test.describe('on a computer', () => {
  test.skip(desktopOnly, 'a keyboard is for a computer');

  test('the first Tab stop skips the menus', async ({ page, open }) => {
    await open('/tasks');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });

  test('a form starts in its first box, keeps Tab, and gives focus back', async ({ page, open }) => {
    await open('/contacts');
    const opener = page.getByRole('button', { name: 'New contact' }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
    const form = page.getByRole('dialog');
    await expect(form.locator('input:not([type="file"]), textarea').first()).toBeFocused();
    const name = await form.getAttribute('aria-label');
    await page.keyboard.press('Shift+Tab');
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await inside(page, name)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('the bell and the assistant take the keyboard and give it back', async ({ page, open }) => {
    await open('/tasks');
    const bell = page.getByRole('button', { name: /notification/i }).first();
    await bell.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Notification centre' })).toBeVisible();
    expect(await inside(page, 'Notification centre')).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await inside(page, 'Notification centre')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(bell).toBeFocused();

    await page.getByRole('button', { name: 'Ask Property Maestro' }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Maestro' })).toBeVisible();
    expect(await inside(page, 'Maestro')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Ask Property Maestro' })).toBeFocused();
  });

  test('a day on the calendar opens a new event', async ({ page, open }) => {
    await open('/viewings');
    await page.getByRole('button', { name: /new event$/ }).nth(10).press('Enter');
    await expect(page.getByRole('dialog', { name: 'New event' })).toBeVisible();
  });
});

test('a move says so and can be undone, and a save says so', async ({ page, open }) => {
  await open('/deals');
  await page.goto(page.url().replace(/#.*/, '#/deals'));
  const { ids } = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('./.state.json', import.meta.url)));
  await open(`/deal/${ids.deal}`);
  const details = page.locator('.record-page > details > summary');
  if (await details.isVisible()) await details.click();
  const stage = page.getByLabel('Deal stage').locator('[aria-current="step"]');
  const was = await stage.innerText();
  await page.getByLabel('Deal stage').getByRole('button', { name: 'Offered', exact: true }).click();
  await expect(stage).toHaveText('Offered');
  await page.getByRole('status').filter({ hasText: 'Moved to Offered' }).getByRole('button', { name: 'Undo' }).click();
  await expect(stage).toHaveText(was);
  await open(`/property/${ids.property}`);
  await page.getByRole('button', { name: 'Actions', exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit details', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
});
