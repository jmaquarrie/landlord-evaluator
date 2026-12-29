// A reply is typed, waits in Approvals, and is sent or says why it wasn't.
import { expect, test } from './app.mjs';

const api = (page, method, url, body) => page.evaluate(async ([m, u, b]) => {
  const res = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b && JSON.stringify(b) });
  return res.json();
}, [method, url, body]);

test('a WhatsApp reply can be typed, waits for approval, and says why it was not sent', async ({ page, open, isMobile }) => {
  const phone = isMobile ? '+447700900456' : '+447700900123';
  await open('/whatsapp');
  await api(page, 'POST', '/api/whatsapp/intake', { from: phone, sender_name: 'Jo Tenant', body: 'Is the boiler man coming?' });
  const errors = await open(`/whatsapp/${encodeURIComponent(phone)}`);
  const talk = page.getByRole('region', { name: 'Conversation' });
  const box = talk.getByRole('textbox', { name: 'Draft reply' });
  await box.click();
  await page.keyboard.type('Yes, [at] 10. c n g d / ok?'); // single letters and brackets are shortcuts elsewhere
  await expect(box).toHaveValue('Yes, [at] 10. c n g d / ok?');
  await talk.getByRole('button', { name: 'Queue reply for approval' }).click();
  await expect(talk.getByText('Waiting in Approvals')).toBeVisible();
  await expect(box).toHaveValue('');

  // A message that arrives shows without a refresh.
  await api(page, 'POST', '/api/whatsapp/intake', { from: phone, body: 'Great, see you then' });
  await expect(talk.getByText('Great, see you then')).toBeVisible();

  // Nothing is set up to send it, so approving says so here.
  const { pending_approvals: [item] } = await api(page, 'GET', `/api/whatsapp/threads/${encodeURIComponent(phone)}`);
  await api(page, 'POST', `/api/approvals/${item.id}/decide`, { decision: 'approve' });
  await expect(talk.getByText('Not sent')).toBeVisible();
  await expect(talk.getByText(/Configure a WhatsApp n8n webhook/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a WhatsApp message can be typed in the log and on a contact', async ({ page, open, ids }) => {
  await open('/whatsapp');
  await page.getByRole('button', { name: 'Log message' }).click();
  const log = page.getByRole('dialog', { name: 'Log WhatsApp message' });
  await log.getByRole('textbox', { name: 'Message' }).pressSequentially('Keys left');
  await expect(log.getByRole('textbox', { name: 'Message' })).toHaveValue('Keys left');
  await open(`/contact/${ids.contact}/messages`);
  const quick = page.getByRole('textbox', { name: 'Quick WhatsApp reply' });
  await quick.pressSequentially('Thanks');
  await expect(quick).toHaveValue('Thanks');
});
