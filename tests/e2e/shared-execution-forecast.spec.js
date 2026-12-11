import { test, expect } from '@playwright/test';
import { captureBaseline } from '../../src/domain/wbs/baseline.js';
import { collectTodayItems } from '../../src/domain/wbs/todayDomain.js';
import { collectShoppingItems } from '../../src/domain/wbs/shoppingDomain.js';

test('reported completion updates work and purchase forms, execution lists and cost together',async({page})=>{
  const raw={id:'forecast-test',name:'پروژهٔ پیش‌بینی',tasks:[{id:'package',kind:'work',text:'فونداسیون',workTasks:[
    {id:'a',title:'اجرای پایه',type:'اجرا',scheduleStart:'1405/09/01',scheduleEnd:'1405/09/07'},
    {id:'b',title:'خرید آهن',type:'خرید',amount:70,scheduleStart:'1405/09/09',scheduleEnd:'1405/09/15',
      dependencies:[{predecessorId:'a',type:'FS'}]},
    {id:'c',title:'نصب آهن',type:'اجرا',amount:70,scheduleMode:'auto',scheduleDuration:7,scheduleStart:'1405/09/16',scheduleEnd:'1405/09/22',
      dependencies:[{predecessorId:'b',type:'FS'}]},
    {id:'d',title:'اجرای پله',type:'اجرا',scheduleStart:'1405/09/15',scheduleEnd:'1405/09/24'},
  ]}]};
  const {project}=captureBaseline(raw);
  const a=project.tasks[0].workTasks[0];
  Object.assign(a,{actualStart:'1405/09/01',completed:true,progress:100,actualFinishDay:'1405/09/05',
    executionHistory:[
      {type:'planned_pause',multiday:true,day:'1405/09/02',resumedOn:'1405/09/03'},
      {type:'execution_obstacle',multiday:true,day:'1405/09/04',resumedOn:'1405/09/05'},
      {type:'marked_complete',day:'1405/09/05'},
    ]});
  Object.assign(project.tasks[0].workTasks[3],{actualStart:'1405/09/03',progress:25,
    executionReports:[{reportDay:'1405/09/19',description:'بخشی از کار اجرا شد'}],
    executionHistory:[{type:'daily_status',status:'inactive',day:'1405/09/16',reason:'عدم حضور پیمانکار'}]});
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00Z'));

  expect(collectShoppingItems(project,'1405/09/07')[0].entity.scheduleStart).toBe('1405/09/07');
  expect(collectTodayItems(project,'1405/09/14').find(item=>item.id==='c').entity.scheduleStart).toBe('1405/09/14');
  await page.route(url=>url.origin!=='http://127.0.0.1:4173',route=>route.abort());
  await page.route('**/src/config/deploymentConfig.js',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text()).replace('cloudEnabled: !isSaosaDeployment','cloudEnabled: false')});
  });
  await page.addInitScript(seed=>{
    localStorage.clear();
    localStorage.setItem('saosa:v1:sms-session',JSON.stringify({accountId:'e2e',phone:'09120000000',token:'test',expiresAt:Date.now()+3600000}));
    localStorage.setItem('ptnext-v1:app-data',JSON.stringify({schemaVersion:8,projects:[seed],activeTab:seed.id,viewMode:'simple',starredOrder:[]}));
  },project);
  await page.goto('/index.html#/projects/forecast-test/planning');
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await page.locator('.wbs-gantt-branch-filter .wbs-tree-toggle').click();
  const gantt=page.locator('.wbs-gantt');
  await expect(gantt.locator('.wbs-gantt-actual-bar')).toHaveCount(2);
  const row=title=>gantt.locator('.wbs-gantt-line').filter({has:page.locator('.wbs-gantt-detail-title',{hasText:title})});
  const completed=row('اجرای پایه');
  await expect(completed.locator('.wbs-gantt-actual-bar rect')).toHaveCount(3);
  await expect(completed.locator('.wbs-gantt-remaining-bar rect')).toHaveCount(0);
  const actualHeight=await completed.locator('.wbs-gantt-actual-bar rect').first().getAttribute('height');
  for(const kind of ['allowed','unallowed']){
    const stop=completed.locator('.wbs-gantt-stop-bar.is-'+kind);
    await expect(stop).toHaveCSS('fill','rgb(180, 35, 24)');
    await expect(stop).toHaveAttribute('height',actualHeight);
  }
  await expect(completed.locator('.wbs-gantt-detail-actual')).toHaveCount(1);
  expect(await completed.evaluate(line=>{
    const percent=line.querySelector('.wbs-gantt-detail-actual').getBoundingClientRect();
    return [...line.querySelectorAll('.wbs-gantt-stop-bar')].some(stop=>{
      const red=stop.getBoundingClientRect();
      return percent.left<red.right && percent.right>red.left && percent.top<red.bottom && percent.bottom>red.top;
    });
  })).toBe(false);
  const stopButton=completed.getByRole('button',{name:'توقف مجاز · اجرای پایه',includeHidden:true});
  await stopButton.click();
  const stopDetails=page.locator('#wbsSheetOverlay');
  await expect(stopDetails).toContainText('توقف مجاز');
  await stopDetails.locator('.close-btn').click();
  const inProgress=row('اجرای پله');
  await expect(inProgress.locator('.wbs-gantt-delay-dash.is-inactive')).toHaveCount(1);
  await expect(inProgress.locator('.wbs-gantt-actual-progress-fill').first()).toBeVisible();
  const filledShare=await inProgress.evaluate(line=>{
    const sum=selector=>Array.from(line.querySelectorAll(selector))
      .reduce((width,segment)=>width+Number(segment.getAttribute('width')),0);
    return sum('.wbs-gantt-actual-progress-fill')/sum('.wbs-gantt-actual-bar rect,.wbs-gantt-remaining-bar rect');
  });
  expect(filledShare).toBeCloseTo(0.25,8);

  const actualY=await inProgress.locator('.wbs-gantt-actual-bar rect').first().getAttribute('y');
  await expect(inProgress.locator('.wbs-gantt-remaining-bar rect')).toHaveAttribute('y',actualY);
  await expect(inProgress.locator('.wbs-gantt-detail-date.is-start')).toHaveText('۹/۱۵');
  await expect(inProgress.locator('.wbs-gantt-detail-date.is-finish')).toHaveText('۹/۲۴');

  const sheet=page.locator('#wbsSheetOverlay');
  for(const [title,baseline,start,end] of [
    ['خرید آهن','1405/09/09','1405/09/07','1405/09/13'],
    ['نصب آهن','1405/09/16','1405/09/14','1405/09/20'],
  ]){
    await gantt.locator('.wbs-gantt-line').filter({has:page.locator('.wbs-gantt-detail-title',{hasText:title})}).locator('.wbs-gantt-bar').click();
    await expect(sheet.locator('[name="taskStart"]')).toHaveAttribute('data-value',baseline);
    await expect(sheet.locator('[name="taskStart"]')).toBeDisabled();
    await expect(sheet.locator('[name="updatedTaskStart"]')).toHaveAttribute('data-value',start);
    await expect(sheet.locator('[name="updatedTaskEnd"]')).toHaveAttribute('data-value',end);
    if(title==='نصب آهن'){
      await sheet.getByRole('button',{name:'دیرتر',exact:true}).click();
      await expect(sheet.locator('[name="updatedTaskStart"]')).toHaveAttribute('data-value','1405/09/15');
      await sheet.locator('[name="updatedTaskDuration"]').click();
      await page.locator('#numpadBackspace').click();
      await page.locator('.numpad-key[data-d="9"]').click();
      await page.locator('#numpadDoneBtn').click();
      await expect(sheet.locator('[name="updatedTaskEnd"]')).toHaveAttribute('data-value','1405/09/23');
      await expect(sheet.locator('[name="taskEnd"]')).toHaveAttribute('data-value','1405/09/22');
      await expect(sheet.locator('[name="taskEnd"]')).toBeDisabled();
      await sheet.locator('.wbs-sheet-save').click();
      await expect(sheet).toBeHidden();
      await gantt.locator('.wbs-gantt-line').filter({has:page.locator('.wbs-gantt-detail-title',{hasText:title})}).locator('.wbs-gantt-bar').click();
      await expect(sheet.locator('[name="updatedTaskStart"]')).toHaveAttribute('data-value','1405/09/15');
      await expect(sheet.locator('[name="updatedTaskEnd"]')).toHaveAttribute('data-value','1405/09/23');
      await expect(sheet.locator('[name="taskEnd"]')).toHaveAttribute('data-value','1405/09/22');
    }
    await sheet.locator('.close-btn').click();
  }

  await page.locator('.wbs-tab[aria-label="برآورد هزینه"]').click();
  const source=page.getByRole('combobox',{name:'مبنای برآورد هزینه'});
  await expect(source).toHaveValue('actual');
  const currentPeriods=await page.locator('.wbs-costline-col').count();
  expect(currentPeriods).toBeGreaterThan(0);
  await source.selectOption('1');
  await expect(page.getByRole('combobox',{name:'مبنای برآورد هزینه'})).toHaveValue('1');
  await expect(page.getByRole('table').getByText('خرید آهن',{exact:true}).first()).toBeVisible();
});
