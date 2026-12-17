import {test,expect} from '@playwright/test';

for(const [mode,depth] of [['base',1],['none',2],['single',3],['multiple',4]]){
  test(`Gantt settings render final works under new stages in ${mode}`,async ({page})=>{
    await page.clock.setFixedTime(new Date('2026-09-15T09:00:00Z'));
    await page.addInitScript(({mode,depth})=>{
      let leaf={id:'leaf',kind:mode==='multiple'?'stage':'work',text:'مرحله نهایی',subtasks:[],workTasks:[
        {id:'source',workId:'leaf',title:'خرید کابل',type:'',weight:1,progress:100,completed:true,scheduleStart:'1405/06/20',scheduleEnd:'1405/06/22',amount:100},
        {id:'target',workId:'leaf',title:'نصب کابل',type:'',weight:1,progress:50,scheduleStart:'1405/06/23',scheduleEnd:'1405/06/25',predecessorIds:['source'],amount:200}
      ]};
      for(let i=depth-1;i>0;i--) leaf={id:'stage-'+i,kind:'stage',text:'مرحله '+i,subtasks:[leaf],workTasks:[]};
      localStorage.setItem('ptnext-v1:app-data',JSON.stringify({schemaVersion:8,activeTab:'gantt-new',viewMode:'simple',projects:[{id:'gantt-new',name:'گانت',settings:{stageMode:mode},tasks:[leaf]}]}));
    },{mode,depth});
    await page.goto('/index.html#/projects/gantt-new/planning');
    await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
    await expect(page.locator('.wbs-gantt-branch-filter .wbs-tree-toggle')).toBeVisible();
    if(mode==='base'){
      const controls=[
        page.locator('.wbs-timescale-toggle'),
        page.getByRole('button',{name:'لول‌های WBS'}),
        page.getByRole('button',{name:'کانفیگور نمودار گانت'}),
        page.locator('.wbs-gantt-order-toggle'),

      ];
      const boxes=[];
      for(const control of controls){
        await expect(control).toBeVisible();
        await control.scrollIntoViewIfNeeded();
        const box=await control.boundingBox();
        expect(box).not.toBeNull();
        boxes.push(box);
      }
      for(let index=1;index<boxes.length;index++){
        const previous=boxes[index-1], current=boxes[index];
        expect(current.y>=previous.y+previous.height-1 || current.x>=previous.x+previous.width-1).toBe(true);
      }
      for(const [control, menu] of [
        [controls[1], page.locator('#wbsGanttLevelMenu')],
        [controls[2], page.locator('#wbsGanttConfigMenu')],
      ]){
        await control.click();
        const box=await menu.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual((await page.evaluate(()=>window.innerWidth))+.5);
        await control.click();
      }
    }
    const levels=page.getByRole('button',{name:'لول‌های WBS'});
    const lines=page.locator('.wbs-gantt-line');
    await expect(lines).toHaveCount(3);
    const order=page.getByRole('button',{name:'چیدن ترتیب'});
    const ids=()=>lines.evaluateAll(rows=>rows.map(row=>row.dataset.dependencyEntryId));
    await expect.poll(async ()=>(await ids()).slice(0,2)).toEqual(['source','target']);
    const before=await ids();
    await order.click();
    await expect(page.getByRole('button',{name:'پایان چیدن'})).toBeVisible();
    await expect.poll(ids).toEqual(before);
    await page.getByRole('button',{name:'پایان چیدن'}).click();
    for(let i=0;i<depth;i++){
      await levels.click();
      const stage=page.locator('#wbsGanttLevelMenu .wbs-gantt-menu-row',{hasText:'مرحله'}).nth(i).locator('input');
      await expect(stage).not.toBeChecked();
      await stage.check();
    }
    for(let i=0;i<depth;i++) await page.locator('.wbs-tree-toggle').click();
    const target=page.locator('.wbs-gantt-line[data-dependency-entry-id="target"]');
    await expect(target.locator('.wbs-gantt-bar')).toBeVisible();
    await expect(target.locator('.wbs-gantt-detail-title')).toHaveText('نصب کابل');
    await expect(target.locator('.wbs-gantt-detail-date.is-start')).toHaveText('۶/۲۳');
    await expect(target.locator('.wbs-gantt-detail-date.is-finish')).toHaveText('۶/۲۵');
    await expect(target.locator('.wbs-gantt-detail-actual')).toHaveText('٪۵۰');
    const marker=target.locator('.wbs-gantt-planned-marker');
    await expect(marker).toBeVisible();
    const markerX=Number((await marker.getAttribute('points')).split(',')[0]);
    const currentBar=target.locator('.wbs-gantt-scale-foreign').first();
    const barX=Number(await currentBar.getAttribute('x'));
    const barWidth=Number(await currentBar.getAttribute('width'));
    expect(markerX).toBeGreaterThanOrEqual(barX);
    expect(markerX).toBeLessThanOrEqual(barX+barWidth);
    await expect(page.locator('.wbs-gantt-line')).toHaveCount(depth+3);
    const configure=page.getByRole('button',{name:'کانفیگور نمودار گانت'});
    await configure.click();
    const links=page.locator('.wbs-gantt-menu-row',{hasText:'خطوط پیش‌نیاز'}).locator('input');
    await expect(links).toBeChecked();
    await links.uncheck();
    const dependency=page.locator('.wbs-gantt-dependency-link[data-source-id="source"][data-target-id="target"]');
    await expect(dependency).toBeHidden();
    await configure.click();
    await links.check();
    await expect(dependency).toBeVisible();
    await configure.click();
    await page.locator('.wbs-gantt-menu-row',{hasText:'عنوان'}).locator('input').uncheck();
    await expect(target.locator('.wbs-gantt-detail-title')).toBeHidden();
    await configure.click();
    await page.locator('.wbs-gantt-menu-row',{hasText:'عنوان'}).locator('input').check();
    await expect(target.locator('.wbs-gantt-detail-title')).toBeVisible();
    await page.getByRole('button',{name:'لول‌های WBS'}).click();
    const menu=page.locator('#wbsGanttLevelMenu');
    await expect(menu.locator('.wbs-gantt-menu-row')).toHaveCount(depth+1);
    await expect(menu).not.toContainText('زیرکارها');
    await expect(menu.locator('.wbs-gantt-menu-row',{hasText:'کارها'}).locator('input')).toBeChecked();
    await expect(page.locator('#wbsGanttLevelMenu')).not.toContainText('خرده کار');
    await page.locator('#wbsGanttLevelMenu .wbs-gantt-menu-row',{hasText:'مرحله ۱'}).locator('input').uncheck();
    await expect(target.locator('.wbs-gantt-detail-title')).toBeVisible();
    await page.locator('.wbs-timescale-toggle').click();
    await expect(target.locator('.wbs-gantt-detail-actual')).toHaveText('٪۵۰');
    await expect(target.locator('.wbs-gantt-detail-title')).toBeVisible();
    if(mode==='base'){
      await target.locator('.wbs-gantt-bar.is-task').first().click();
      const form=page.locator('#wbsSheetOverlay .wbs-gantt-task-form');
      const opened=form.locator(':scope > details[open]');
      await expect(opened).toHaveCount(1);
      await expect(opened.locator('summary').first()).toContainText('زمان‌بندی');
      await expect(form.locator('.task-schedule-panel')).toHaveCount(1);
      await form.locator('.task-type-panel > summary').click();
      await expect(opened).toHaveCount(1);
      await expect(opened.locator('[name="taskWeight"]')).toBeVisible();
      await expect(form.locator('.task-schedule-panel')).not.toHaveAttribute('open','');
      await form.locator('.task-schedule-panel > summary').click();
      await expect(opened).toHaveCount(1);
      await expect(opened.locator('summary').first()).toContainText('زمان‌بندی');
    }
  });
}
