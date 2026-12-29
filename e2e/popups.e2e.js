// Every popup, on a computer and a phone, light and dark: it opens short, fits, and can be read and closed.
import { barriers, expect, test } from './app.mjs';
import { POPUPS } from './popups.mjs';

const exactly = (words) => (typeof words === 'string' ? new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : words);
const MOST = 8; // boxes and switches before any closed row is opened

for (const { name, at, press = [], phone = true, long = false } of POPUPS) {
  test(name, async ({ page, open, ids, isMobile }) => {
    test.skip(isMobile && !phone, 'not on a phone');
    const errors = await open(at.replace(/:(\w+)/g, (_, key) => ids[key]));
    for (const words of press) {
      const pressed = { name: exactly(words) };
      await page.getByRole('menuitem', pressed).or(page.getByRole('button', pressed)).filter({ visible: true }).first().click();
    }
    const popup = page.getByRole('dialog').last();
    await expect(popup).toBeVisible();
    await expect(popup.locator('[role="status"][aria-label="Loading"]')).toHaveCount(0);

    if (!long) expect(await popup.locator('[data-dialog-body]').locator('input:not([type="file"]), select, textarea').filter({ visible: true }).count(), 'boxes before anything is opened').toBeLessThanOrEqual(MOST);
    expect(await popup.locator('.bg-brand-bright:is(button, a):visible').count(), 'orange buttons').toBeLessThanOrEqual(1);
    await expect(popup.locator('footer').getByRole('button', { name: /^(Cancel|Close|Back)$/ }).first()).toBeVisible();
    const body = popup.locator('[data-dialog-body]');
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth), 'it scrolls sideways').toBeLessThanOrEqual(0);
    if (!long) expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight), 'it has to be scrolled').toBeLessThanOrEqual(0);
    // Pressing a button low down scrolls the page, and what is half under the top bar behind the popup would count as too small.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await barriers(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('a half-filled popup asks before it closes, and says what it still needs', async ({ page, open }) => {
  await open('/contacts?new=contact');
  const popup = page.getByRole('dialog', { name: 'New contact' });
  const save = popup.getByRole('button', { name: 'Save', exact: true });
  await expect(popup.getByText('Still needs a name')).toBeVisible();
  await expect(save).toBeDisabled();
  await popup.getByLabel('Name', { exact: true }).fill('Sam Sample');
  await expect(save).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(popup.getByLabel('Name', { exact: true })).toHaveValue('Sam Sample');
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
});

test('the owner is in the top bar of a popup (F-604), and a task opens its project (F-597)', async ({ page, open, ids }) => {
  await open(`/project/${ids.project}`);
  await page.getByRole('button', { name: 'Instruct broker' }).or(page.getByText('Instruct broker')).filter({ visible: true }).first().click();
  const popup = page.getByRole('dialog', { name: 'Task details' });
  await expect(popup.locator('header').getByLabel(/^Owner: /)).toBeAttached();
  await expect(popup.getByRole('link', { name: /^Open / })).toHaveAttribute('href', `#/project/${ids.project}`);
});

test('a new loan saves with only its lender filled in', async ({ page, open, ids, isMobile }) => {
  test.skip(isMobile, 'once is enough');
  await open(`/property/${ids.property}/loans`);
  await page.getByRole('button', { name: 'Add loan' }).filter({ visible: true }).first().click();
  const popup = page.getByRole('dialog', { name: 'Add loan' });
  await popup.getByLabel('Lender').fill('Another Lender');
  await popup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByText('Another Lender').first()).toBeAttached();
});
