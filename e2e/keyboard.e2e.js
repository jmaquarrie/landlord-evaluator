// Getting about without a mouse, zooming, and what the app says when there is nothing to show.
import { expect, test } from './app.mjs';

const inside = (page, name) => page.evaluate((label) => !!document.activeElement.closest(`[role="dialog"][aria-label="${label}"]`), name);
const desktopOnly = ({ isMobile }) => isMobile;

test('two fingers can zoom', async ({ page, open }) => {
  await open('/tasks');
  expect(await page.locator('meta[name="viewport"]').getAttribute('content')).not.toMatch(/user-scalable|maximum-scale/);
  expect(await page.evaluate(() => window.getComputedStyle(document.documentElement).touchAction)).toMatch(/pinch-zoom|manipulation/);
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
    await expect(page.getByRole('dialog', { name: 'Notification center' })).toBeVisible();
    expect(await inside(page, 'Notification center')).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await inside(page, 'Notification center')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(bell).toBeFocused();

    await page.getByRole('button', { name: 'Ask the assistant' }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
    expect(await inside(page, 'Assistant')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Ask the assistant' })).toBeFocused();
  });

  test('a day on the calendar opens a new event', async ({ page, open }) => {
    await open('/viewings');
    await page.getByRole('button', { name: /new event$/ }).nth(10).press('Enter');
    await expect(page.getByRole('dialog', { name: 'New event' })).toBeVisible();
  });
});
