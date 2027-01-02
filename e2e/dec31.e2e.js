import { expect, test } from './app.mjs';

test('Calls and SMS opens a text without a transcript and filters by media',async({page,open})=>{
  await page.route('**/api/calls?*',route=>{
    const media=new URL(route.request().url()).searchParams.get('media');
    return route.fulfill({json:media==='calls'?[]:[sms]});
  });
  const sms={id:'sms-test',media:'sms',provider:'vapi',direction:'inbound',contact_phone:'+447700900001',inbox_state:'read',started_at:'2026-12-30T12:00:00Z',summary:'Tenant has the keys'};
  await page.route('**/api/calls/sms-test',r=>r.fulfill({json:sms}));
  await page.route('**/api/calls/sms-test/texts',r=>r.fulfill({json:{phone:sms.contact_phone,messages:[sms],reason:'No line configured'}}));
  const errors=await open('/calls');
  await page.getByRole('combobox',{name:'Type',exact:true}).selectOption('calls');
  await expect(page.getByText('No matching calls or messages')).toBeVisible();
  await page.getByRole('combobox',{name:'Type',exact:true}).selectOption('sms');
  await page.getByRole('button',{name:/Tenant has the keys/}).first().click();
  await expect(page.getByText('From +447700900001')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Contacts support tenant type and optional property link',async({page,open})=>{
  const errors=await open('/contacts?new=contact');
  const dialog=page.getByRole('dialog',{name:'New contact'});
  await dialog.getByLabel('Type',{exact:true}).selectOption('Tenant');
  await expect(dialog.getByLabel('Link property')).toBeVisible();
  expect(errors).toEqual([]);
});

test('New task starts in General and never selects the first unrelated project',async({page,open})=>{
  const errors=await open('/tasks?new=task');
  const dialog=page.getByRole('dialog',{name:'New task'});
  await expect(dialog.getByLabel('Project',{exact:true}).locator('option:checked')).toHaveText(/^General/);
  expect(errors).toEqual([]);
});
