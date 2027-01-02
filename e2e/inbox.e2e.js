// Email, Calls and WhatsApp have the same bar, and an email conversation is one row (decision 248).
import { expect, test } from './app.mjs';

const api = (page, method, url, body) => page.evaluate(async ([m, u, b]) => {
  const res = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b && JSON.stringify(b) });
  return res.json();
}, [method, url, body]);

test('the bar is the same on all three, with the choices each one needs', async ({ page, open, isMobile }) => {
  const seen = [];
  for (const [at, name, first, chip, menus] of [
    ['/email', 'Email', 'Active', 'Needs attention', ['Sender type', 'Filter by tag']],
    ['/calls', 'Calls & SMS', 'Active', 'Urgent', ['Type','Direction', 'Source', 'Category']],
    ['/whatsapp', 'WhatsApp', 'Active', 'Needs reply', ['Who from', 'Property', 'Filter by tag']],
  ]) {
    const errors = await open(at);
    const bar = page.getByRole('search', { name, exact: true });
    await expect(bar.getByRole('radio', { name: first, exact: true })).toBeChecked();
    await expect(bar.getByRole('button', { name: new RegExp(`^${chip}`) })).toBeVisible();
    for (const m of menus) await expect(bar.getByRole('combobox', { name: m })).toBeVisible();
    await expect(bar.getByRole('searchbox')).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Clear' })).toHaveCount(0);
    const box = await bar.getByRole('radiogroup').boundingBox();
    seen.push([box.x, box.height]);
    await bar.getByRole('radio', { name: 'Archived' }).click();
    if (name !== 'Email') { await bar.getByRole('button', { name: 'Clear' }).click(); await expect(bar.getByRole('radio', { name: first, exact: true })).toBeChecked(); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} fits ${isMobile ? 'a phone' : 'a computer'}`).toBe(true);
    expect(errors).toEqual([]);
  }
  expect(new Set(seen.map(String)).size).toBe(1);
});

test('an email you sent and its automatic reply are one row, and it opens with both', async ({ page, open, isMobile }) => {
  const key = isMobile ? 'phone' : 'computer';
  await open('/email');
  const mail = { mailbox: 'sam@example.com', to: ['sam@example.com'], from: 'Priya Agent <priya@agent.example>', thread_ref: `docs-${key}` };
  await api(page, 'POST', '/api/email/intake', { ...mail, message_id: `docs-1-${key}`, subject: `Documents needed ${key}`, text: 'Could you send these?', date: '2026-12-20T09:00:00Z' });
  await api(page, 'POST', '/api/email/intake', { ...mail, message_id: `docs-2-${key}`, subject: `Automatic reply: Documents needed ${key}`, text: 'I am out of the office.', date: '2026-12-20T10:12:00Z' });
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: `Documents needed ${key}` });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('2 emails');
  await row.getByRole('button').first().click();
  const talk = page.getByRole('list', { name: /^Email conversation/ });
  await expect(talk.getByRole('button', { name: /Documents needed/, expanded: true })).toHaveCount(2); // both unread, so both open
  // Both are read now, and archiving the row takes the pair.
  await open('/email');
  await row.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Archive', exact: true }).first().click();
  await expect(page.getByRole('status').filter({ hasText: '1 archived' }).first()).toBeVisible();
  await expect(row).toHaveCount(0);
});
