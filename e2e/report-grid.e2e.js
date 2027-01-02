import { expect, test } from './app.mjs';

test('resize a Focus report by grid units, scroll and restore automatic height', async ({page,open,isMobile}) => {
  test.skip(isMobile, 'Phone layouts stack the columns');
  const saved=[];
  await page.route('**/api/auth/preferences',async route=>{
    const patch=route.request().postDataJSON();
    saved.push(patch.todayCards?.widths?.['focus:health']);
    await route.fulfill({json:{preferences:{todayLayout:'focus',...patch}}});
  });
  const errors=await open('/');
  const handle=page.getByRole('button',{name:/^Resize Portfolio health/});
  const card=handle.locator('..');
  await handle.scrollIntoViewIfNeeded();
  const bounds=await handle.boundingBox();
  const x=bounds.x+10, y=bounds.y+10;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-100,y-500);
  await expect(page.locator('.report-guide')).toBeVisible();
  await page.mouse.up();
  await expect.poll(()=>saved.at(-1)).toEqual({columns:11,rows:3});
  await expect(card).toHaveCSS('height','128px');
  const content=card.locator('.report-content').first();
  expect(await content.evaluate(el=>el.scrollHeight>el.clientHeight && el.scrollWidth<=el.clientWidth)).toBe(true);
  await handle.press('ArrowRight');
  await expect.poll(()=>saved.at(-1)).toEqual({columns:12,rows:3});
  await handle.press('Enter');
  await expect.poll(()=>saved.at(-1)).toEqual({columns:12,rows:0});
  await expect(card).not.toHaveCSS('height','128px');
  expect(errors).toEqual([]);
});
