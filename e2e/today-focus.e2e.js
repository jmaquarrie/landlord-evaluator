import { expect, test } from './app.mjs';

test('Focus shows owner tools', async ({ page, open }) => {
  await page.route(/\/api\/today\?/,async route=>{
    const response=await route.fetch();
    const data=await response.json();
    await route.fulfill({response,json:{...data,automation:{completed:0,next:{id:'sample',at:new Date().toISOString(),name:'Check documents'}}}});
  });
  const errors = await open('/');
  const focus = page.getByRole('heading', { name: 'Portfolio health' });
  await expect(focus).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today’s schedule' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Automations' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask Maestro' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Snooze Chase the EICR for 12 Sample Street' }).click();
  await expect(page.getByRole('dialog', { name: 'Snooze until' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Focus keeps priorities available with no approvals', async ({ page, open }) => {
  await page.route('**/api/approvals?*', route => route.fulfill({ json: [] }));
  const errors = await open('/');
  await expect(page.getByRole('heading',{name:'Automations'})).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Pending approvals' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Priorities' })).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('Account layout', () => {
  test.use({ signedInAs: 'managerCookie' });
  test('Extra lists persist without losing the main schedule', async ({ page, open }) => {
    const errors = await open('/');
    const settings = page.getByRole('button', { name: 'Today settings' });
    const focus = page.getByRole('heading', { name: 'Today’s schedule' });
    await expect(focus).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Portfolio health' })).toBeHidden();
    const choose = async name => {
      await settings.click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    try {
      await choose('Separate task and calendar lists');
      const tasks = page.getByRole('link', {name:'All tasks',exact:true});
      await expect(tasks).toBeVisible();
      await page.reload();
      await expect(tasks).toBeVisible();
      await expect(focus).toBeVisible();
      await choose('Separate task and calendar lists');
      await expect(tasks).toBeHidden();
      await expect(focus).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await page.request.patch('/api/auth/preferences', { data: { todayLayout: 'focus' } });
    }
  });
});

test('Focus shows booked rent and signed profit by entity', async ({ page, open }) => {
  await page.route('**/api/today/briefing*', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const homes = [{ id: 'home', name: 'House A', received: 250, expected: 1000 }];
    data.profit = -120;
    data.rent = { contributions:[{id:'one',name:'First owner',rent:900,profit:-120}], received: 250, expected: 1500, collectedPct: 17, byEntity: [
      { id: 'one', name: 'First owner', received: 250, expected: 1000, homes },
      { id: 'two', name: 'Second owner', received: 0, expected: 500, homes: [{ id: 'other', name: 'House B', received: 0, expected: 500 }] },
    ], finance: { received: 900, byEntity: [{ id: 'one', name: 'First owner', received: 900, homes: [] }] } };
    await route.fulfill({ response, json: data });
  });
  await page.route('**/api/reports/books?**', route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('entity_id') !== 'one' || query.get('detail') !== 'rent') return route.continue();
    return route.fulfill({json:{lines:[{id:'payment', date:query.get('to'), amount:900, description:'Agent payout', category:'Rental income'}]}});
  });
  const errors = await open('/');
  await page.getByRole('button',{name:/First owner · £900/}).click();
  const dialog = page.getByRole('dialog', {name:'Rent collected · First owner'});
  await expect(dialog.getByText('Agent payout')).toBeVisible();
  await expect(dialog.getByText('1 line · £900')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button',{name:/First owner.*120 loss/})).toBeVisible();
  await expect(page.getByText('Rent received by entity')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Expand message'})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:/Good (morning|afternoon|evening)/i})).toBeVisible();
  expect(errors).toEqual([]);
});

test('workspace focus filters Today and can be reset', async ({page, open}) => {
  await page.route('**/api/auth/preferences', route => route.fulfill({json:{preferences:route.request().postDataJSON()}}));
  const errors = await open('/');
  const health = page.getByRole('heading', { name: 'Portfolio health' });
  await expect(health).toBeVisible();
  for (const label of ['Manage refurbishments','Everything']) {
    await page.getByRole('button',{name:'Today settings'}).click();
    await page.getByRole('menuitem',{name:'Personalise workspace'}).click();
    await page.getByText(label,{exact:true}).last().click();
    await page.getByRole('button',{name:'Save workspace'}).click();
    await expect(health).toHaveCount(label === 'Everything' ? 1 : 0);
  }
  expect(errors).toEqual([]);
});

test('owner can review Maestro work from Today', async ({page,open})=>{
  const errors=await open('/');
  await page.getByRole('link',{name:'Review Maestro'}).click();
  await expect(page.getByText('Needs your approval',{exact:false}).first()).toBeVisible();
  await expect(page.getByText('Letting agent checks',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Back to Today'}).click();
  await expect(page.getByRole('heading',{name:'Portfolio health'})).toBeVisible();
  expect(errors).toEqual([]);
});
