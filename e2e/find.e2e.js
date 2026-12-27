// The one box: finds records and pages, starts things, and asks (decision 207).
import { expect, test } from './app.mjs';

const find = async (page, words) => {
  await page.getByRole('button', { name: /Search or run|^Search/i }).filter({ visible: true }).first().click();
  await page.getByLabel('Search everything').fill(words);
  return page.getByRole('dialog', { name: 'Search and commands' });
};

test('finds a person and offers to email them', async ({ page, open }) => {
  await open('/');
  const box = await find(page, 'priya');
  await expect(box.getByRole('button', { name: /^Priya Agent/ })).toBeVisible();
  await box.getByRole('button', { name: 'Email Priya Agent' }).click();
  await expect(page).toHaveURL(/#\/contact\//);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Subject' })).toBeVisible();
});

test('starts a project at the property it found', async ({ page, open }) => {
  await open('/');
  const box = await find(page, '12 sample');
  await box.getByRole('button', { name: 'Start a project at 12 Sample Street' }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Property' })).toHaveValue(/.+/);
});

test('a question can be asked, or looked for inside documents', async ({ page, open }) => {
  await open('/');
  let box = await find(page, 'when does the boiler cover end?');
  await expect(box.getByRole('button').filter({ hasText: 'Ask “' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  box = await find(page, 'boiler cover');
  await box.getByRole('button', { name: /inside your documents/ }).click();
  await expect(page.getByRole('textbox', { name: 'Question' })).toHaveValue('boiler cover');
});
