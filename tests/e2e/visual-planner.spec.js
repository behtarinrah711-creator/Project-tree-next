import {test,expect} from '@playwright/test';

test('visual planner stages a drag and connection, cancels and applies separately',async({page})=>{
  await page.route('**/planner-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><body></body>'}));
  await page.goto('/planner-test');
  await page.addStyleTag({url:'/src/styles/features/wbs-timeline-details.css'});
  await page.evaluate(async()=>{
    const {openVisualPlanner}=await import('/src/modules/wbs/visualPlanner.js');
    const tasks=['a','b'].map(id=>({id,title:id,scheduleStart:'1405/02/01',scheduleEnd:'1405/02/02',scheduleMode:'manual',scheduleDuration:2}));
    let projects=[{id:'p',tasks:[{id:'w',kind:'work',workTasks:tasks}]}];
    window.KarhaAppData={getProjects:()=>projects,setProjects:p=>projects=p,persistLocal:()=>true};
    window.openEditor=()=>openVisualPlanner('p',()=>{});
    window.openEditor();
  });
  const modal=page.locator('.vp-screen');
  const bar=modal.locator('[data-drag="move"]').first();
  const start=()=>page.evaluate(()=>window.KarhaAppData.getProjects()[0].tasks[0].workTasks[0].scheduleStart);
  async function drag(){
    const b=await bar.boundingBox();
    const x=b.x+b.width/2,y=b.y+b.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x-40,y,{steps:5});
    await page.mouse.up();
    await expect(modal.locator('.vp-names button').first()).toContainText('۰۲/۰۲');
  }
  await drag();
  expect(await start()).toBe('1405/02/01');
  await modal.locator('[data-k=undo]').click();
  await expect(modal.locator('[data-k=apply]')).toBeDisabled();
  await modal.locator('[data-k=redo]').click();
  page.once('dialog',d=>d.accept());
  await modal.locator('[data-k=cancel]').click();
  await expect(modal).toHaveCount(0);
  expect(await start()).toBe('1405/02/01');
  await page.evaluate(()=>window.openEditor());
  await drag();
  await modal.locator('[data-k=link]').click();
  await modal.locator('[data-drag=F][data-i="0"]').click();
  await modal.locator('[data-drag=S][data-i="1"]').click();
  await modal.locator('[data-k=ok]').click();
  await modal.locator('[data-k=apply]').click();
  await expect(modal).toHaveCount(0);
  expect(await start()).toBe('1405/02/02');
  expect(await page.evaluate(()=>window.KarhaAppData.getProjects()[0].tasks[0].workTasks[1].scheduleStart)).toBe('1405/02/04');
});
