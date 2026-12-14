import {test,expect} from '@playwright/test';

test('React board opens separately and discards a staged edge',async({page})=>{
  await page.route('**/react-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><body></body>'}));
  await page.goto('/react-test');
  await page.evaluate(async()=>{
    const {openReactGantt}=await import('/src/modules/wbs/reactGantt.js');
    const workTasks=['a','b'].map(id=>({id,title:id,scheduleStart:'1405/02/01',scheduleEnd:'1405/02/02',scheduleDuration:2}));
    const projects=[{id:'p',tasks:[{id:'w',kind:'work',workTasks}]}];
    window.KarhaAppData={getProjects:()=>projects};
    await openReactGantt('p',()=>{});
  });
  const board=page.locator('dialog.saosa-flow');
  await expect(board.locator('.react-flow__node')).toHaveCount(2);
  await board.locator('[data-id="a"] .source').click();
  await board.locator('[data-id="b"] .target').click();
  await board.getByText('ثبت رابطه',{exact:true}).click();
  await expect(board.locator('.react-flow__edge')).toHaveCount(1);
  page.once('dialog',d=>d.accept());
  await board.getByText('انصراف',{exact:true}).click();
  await expect(board).toHaveCount(0);
  expect(await page.evaluate(()=>window.KarhaAppData.getProjects()[0].tasks[0].workTasks[1].scheduleStart)).toBe('1405/02/01');
});
