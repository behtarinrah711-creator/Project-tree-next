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

test('phone touch: locked first row, chained six-day bars, quick edit and pan',async({page,context,isMobile})=>{
  test.skip(!isMobile,'Touchscreen');
  await page.route('**/planner-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><body></body>'}));
  await page.goto('/planner-test');
  await page.setViewportSize({width:384,height:760});
  await page.addStyleTag({url:'/src/styles/features/wbs-timeline-details.css'});
  await page.evaluate(async()=>{
    const {openVisualPlanner}=await import('/src/modules/wbs/visualPlanner.js');
    const tasks=[['13','16'],['16','21'],['21','26']].map(([start,end],i)=>({
      id:'a'+i,title:'کار '+i,scheduleStart:'1405/09/'+start,scheduleEnd:'1405/09/'+end,
      completed:i===0,scheduleMode:i?'auto':'manual',scheduleDuration:i?6:4,
      dependencies:i?[{predecessorId:'a'+(i-1),type:'FS',lagDays:-1}]:[]
    }));
    const projects=[{id:'p',tasks:tasks.map((t,i)=>({id:'w'+i,kind:'work',workTasks:[t]}))}];
    window.KarhaAppData={getProjects:()=>projects};
    openVisualPlanner('p',()=>{});
  });
  const modal=page.locator('.vp-screen');
  const bars=modal.locator('[data-drag="move"]');
  const names=await modal.locator('.vp-names').boundingBox();
  for(let i=0;i<3;i++){
    const box=await bars.nth(i).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(names.x+1);
  }
  const session=await context.newCDPSession(page);
  async function swipe(x,y,dx){
    for(let i=0;i<=6;i++){
      await session.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:x+dx*i/6,y}]});
    }
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  const box=await bars.nth(1).boundingBox();
  await swipe(box.x+box.width/2,box.y+18,-box.width/6);
  await expect(modal.locator('[data-k=apply]')).toBeEnabled();
  await expect(modal.locator('.vp-names button').nth(1)).toContainText('۰۹/۱۷');
  await expect(modal.locator('.vp-names button').nth(2)).toContainText('۰۹/۲۲');
  await modal.locator('[data-k=undo]').tap();
  await bars.nth(1).tap();
  await modal.locator('[data-k=later]').tap();
  await expect(modal.locator('.vp-names button').nth(1)).toContainText('۰۹/۱۷');
  await modal.locator('[data-k=done]').tap();
  const offset=()=>modal.locator('.vp-scroll').evaluate(el=>el.scrollLeft);
  const old=await offset();
  await swipe(100,box.y-50,-50);
  expect(await offset()).toBeGreaterThan(old);
});
