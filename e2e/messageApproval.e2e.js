// Settings › Message approval, and the warning before one recipe may send without asking (decision 246).
import { expect, test } from './app.mjs';

const call = (page, method, url, body) => page.evaluate(async ([m, u, b]) => {
  const res = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b && JSON.stringify(b) });
  return res.json();
}, [method, url, body]);
const shot = async (page, name, info) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${info.project.name}.png`, fullPage: true }); };

test('a switch asks before it is turned off', async ({ page, open, isMobile }, info) => {
  // Every test shares one server, so the computer and the phone each keep to a switch of their own.
  const [key, name] = isMobile ? ['recipe_whatsapp', 'WhatsApp'] : ['recipe_text', 'Text message'];
  const errors = await open('/settings/sending');
  const card = page.locator('.panel').filter({ hasText: 'A recipe sends it' }).last();
  const box = card.getByRole('checkbox', { name: `Ask me first: ${name}` });
  const now = async () => (await call(page, 'GET', '/api/message-approval')).ways[key];
  await expect(box).toBeChecked();
  await shot(page, 'settings', info);
  await box.click({ force: true });
  const dialog = page.getByRole('dialog', { name: `Send without asking: ${name}` });
  await shot(page, 'turn-off', info);
  await dialog.getByRole('button', { name: 'Keep asking me' }).click();
  await expect(box).toBeChecked();
  await box.click({ force: true });
  await dialog.getByRole('button', { name: 'Send without asking' }).click();
  await expect(box).not.toBeChecked();
  expect(await now()).toBe('send');
  await box.click({ force: true }); // on again needs no question
  await expect(box).toBeChecked();
  await expect.poll(now).toBe('ask');
  expect(errors).toEqual([]);
});

test('the button says so when WhatsApp waits for you', async ({ page, open }, info) => {
  await page.route('**/api/message-approval', async (route) => {
    const res = await route.fetch();
    const cfg = await res.json();
    await route.fulfill({ response: res, json: { ...cfg, ways: { ...cfg.ways, direct_whatsapp: 'ask' } } });
  });
  await open('/whatsapp');
  await call(page, 'POST', '/api/whatsapp/intake', { from: '+447700900789', sender_name: 'Sam Sample', body: 'Hello' });
  await open('/whatsapp/%2B447700900789');
  const talk = page.getByRole('region', { name: 'Conversation' });
  await expect(talk.getByText('You asked to approve these first.')).toBeVisible();
  await expect(talk.getByRole('button', { name: 'Send for approval' })).toBeVisible();
  await shot(page, 'whatsapp-ask', info);
});

test('one recipe can send without asking, once the warning is ticked', async ({ page, open }, info) => {
  const errors = await open('/recipes');
  const recipe = await call(page, 'POST', '/api/recipes', { name: `Ask the roofer ${info.project.name}`, steps: [{ id: 'ring', type: 'call.place', name: 'Ring the roofer', config: { to: '+447700900123', brief: 'Ask if they can visit on Tuesday.' } }] });
  await open(`/recipes/${recipe.id}`);
  await expect(page.getByText('You approve its calls each time.')).toBeVisible();
  await shot(page, 'recipe', info);
  await page.getByRole('button', { name: 'Send without asking me…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send without asking me?' });
  const go = dialog.getByRole('button', { name: 'Send without asking' });
  await expect(go).toBeDisabled();
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  await shot(page, 'override', info);
  await dialog.getByRole('checkbox', { name: 'I understand these go without my approval' }).check();
  await go.click();
  await expect(page.getByText(/Sends without asking you\. You accepted this on/)).toBeVisible();
  await shot(page, 'recipe-overridden', info);
  await page.getByRole('button', { name: 'Ask me again' }).click();
  await expect(page.getByText('You approve its calls each time.')).toBeVisible();
  expect((await call(page, 'GET', `/api/recipes/${recipe.id}`)).send_override).toBeNull();
  expect(errors).toEqual([]);
});
