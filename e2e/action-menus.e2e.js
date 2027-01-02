import { expect, test } from './app.mjs';

test('record actions follow the button and support keyboard navigation', async ({ page, open, ids }) => {
  const errors = await open('/contact/' + ids.contact);
  const button = page.getByRole('button', { name: 'Actions', exact: true }).first();
  await button.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Record actions' });
  const edit = menu.getByRole('menuitem', { name: 'Edit details' });
  await expect(edit).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(edit).toBeFocused();
  await page.keyboard.type('link');
  await expect(menu.getByRole('menuitem', { name: 'Link to a record' })).toBeFocused();
  const {width, height} = page.viewportSize();
  // The opening scale animation temporarily moves both edges. Measure the settled panel.
  await menu.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const box = await menu.boundingBox();
  const trigger = await button.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(9);
  expect(box.y + box.height).toBeLessThanOrEqual(height - 9);
  expect(box.x).toBeCloseTo(Math.max(10, Math.min(width - 10, trigger.x + trigger.width) - box.width), 0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  expect(errors).toEqual([]);
});

test('a contact can open the full task editor without saving', async ({ page, open, ids }) => {
  const errors = await open('/contact/' + ids.contact);
  await page.getByRole('button', { name: 'Actions', exact: true }).first().click();
  const menu = page.getByRole('menu', { name: 'Record actions' });
  await expect(menu.getByRole('menuitem', { name: 'Add event' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Add task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Task name')).toBeVisible();
  expect(errors).toEqual([]);
});

test('SMS detail opens the contact editor and sends once via the selected line', async ({page,open})=>{
  const sms={id:'sms-telnyx-demo',media:'sms',provider:'telnyx',contact_phone:'+447700900123',inbox_state:'read',direction:'inbound',summary:'Keys delivered',started_at:new Date().toISOString()};
  const path='**/api/calls/'+sms.id;
  const messages=[sms];
  const requests=[];
  await page.route(path,r=>r.fulfill({json:sms}));
  await page.route(path+'/texts',r=>r.fulfill({json:{phone:sms.contact_phone,from:'+441632960000',messages}}));
  await page.route(path+'/reply',r=>{
    const body=r.request().postDataJSON();
    requests.push(body);
    messages.push({...sms,direction:'outbound',summary:body.text,id:'reply',send_status:'accepted'});
    return r.fulfill({json:{status:'accepted'}});
  });
  const errors=await open('/calls/'+sms.id);
  await expect(page.getByRole('log',{name:'SMS conversation'})).toContainText('Keys delivered');
  await page.getByRole('button',{name:'Create contact',exact:true}).click();
  await expect(page.locator('input[value="+447700900123"]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel(/Reply via Telnyx/).fill('Thank you');
  await page.getByRole('button',{name:'Send SMS'}).click();
  await expect(page.getByRole('log',{name:'SMS conversation'})).toContainText('Thank you');
  expect(requests).toEqual([expect.objectContaining({text:'Thank you',from:'+441632960000'})]);
  expect(errors).toEqual([]);
});

test('Inbox keeps the email in context and offers contact importance',async({page,open})=>{
  const errors=await open('/inbox');
  await page.locator('main a[href^="#/inbox/email/"]').filter({hasText:'EICR for 12 Sample Street'}).first().click();
  await expect(page).toHaveURL(/#\/inbox\/email\//);
  await expect(page.getByRole('button',{name:'Mark contact important'}).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('New SMS confirms the selected contact and line before sending',async({page,open})=>{
  const sent=[];
  await page.route('**/api/settings/direct-calls',route=>route.fulfill({json:{fromNumber:'+441632960000',hasKey:true}}));
  await page.route('**/api/calls/new-sms',route=>{
    sent.push(route.request().postDataJSON());
    return route.fulfill({json:{status:'rejected'}});
  });
  const errors=await open('/calls');
  await page.getByRole('button',{name:'New SMS',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'New SMS'});
  await dialog.getByRole('button',{name:/^Priya Agent/}).click();
  await dialog.getByLabel('Message',{exact:true}).fill('Hello');
  await dialog.getByRole('button',{name:'Send SMS'}).click();
  await expect(dialog).toContainText('Telnyx rejected');
  expect(sent).toEqual([expect.objectContaining({text:'Hello',phone:'+441253000001',from:'+441632960000'})]);
  expect(errors).toEqual([]);
});
