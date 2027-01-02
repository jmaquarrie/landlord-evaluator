import { expect, test } from './app.mjs';

test('settings release keeps approvals, spending and diagnostic data off the AI page', async ({ page, open }) => {
  const seen = [];
  page.on('request', (r) => seen.push(r.url()));
  const errors = await open('/settings/ai');
  await expect(page.getByText('AI agents by function',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Show advanced settings'}).click();
  await expect(page.getByText('AI agents by function', { exact: true }).first()).toBeVisible();
  expect(seen.some((url) => url.includes('/api/approvals?limit=50'))).toBe(false);
  await page.getByRole('navigation', { name: 'Related settings' }).getByText('Usage and spending').click();
  await expect(page.getByText('AI spending cap', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Advanced AI pricing' }).click();
  await expect(page.getByText('AI pricing', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('settings release keeps safety links and call guidance together with their controls', async ({ page, open }) => {
  const errors = await open('/settings/recipes?card=Global%20kill%20switch');
  await expect(page).toHaveURL(/settings\/sending/);
  await expect(page.getByText('Pause all recipes', { exact: true }).first()).toBeVisible();
  await page.getByRole('navigation', { name: 'Related settings' }).getByText('Approval history').click();
  await expect(page.getByText('Recent decisions', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  await open('/settings/recipes');
  const guidance = page.getByLabel('How should the agent sound and act?');
  await expect(guidance).toBeVisible();
  await page.getByText('How agents handle calls', { exact: true }).click();
  await expect(page.locator('main textarea:visible').nth(1)).toBeVisible();
});
