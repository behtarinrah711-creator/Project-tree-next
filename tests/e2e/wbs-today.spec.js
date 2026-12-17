import { test, expect } from '@playwright/test';
import { tehranTodayJalali } from '../../src/domain/wbs/todayDomain.js';

const today = tehranTodayJalali();
const todayShort = new Intl.NumberFormat('fa-IR').format(Number(today.split('/')[1]))
  + '/' + new Intl.NumberFormat('fa-IR').format(Number(today.split('/')[2]));

const project={id:'e2e-today',name:'پروژه امروز',location:'تهران',contacts:[{id:'a',name:'مهندس احمدی',phone:'09120000000'},{id:'c',name:'پیمانکار قرارداد'}],contracts:[{id:'contract',projectItemId:'w1',workTaskId:'today-task',contractorId:'c'}],tasks:[{id:'s1',kind:'stage',text:'سازه',subtasks:[
  {id:'w1',kind:'work',text:'فونداسیون',type:'اجرا',scheduleStart:'1405/06/01',scheduleEnd:'1405/06/30',workTasks:[
    {id:'today-task',workId:'w1',title:'قالب‌بندی',type:'اجرا',scheduleStart:today,scheduleEnd:today,priority:'high',assigneeContactId:'a',approvalContactId:'a',weight:1,executionComments:[
      {id:'c1',text:'نظر اول',createdBy:{id:'a',name:'الف'},createdAt:1},{id:'c2',text:'نظر دوم',createdBy:{id:'a',name:'الف'},createdAt:2},{id:'c3',text:'نظر سوم',createdBy:{id:'a',name:'الف'},createdAt:3},
    ]},
    {id:'unscheduled-task',workId:'w1',title:'بدون تاریخ',type:'پیگیری',scheduleStart:'',scheduleEnd:'',priority:'normal',weight:1},
  ]},
  {id:'future-work',kind:'work',text:'کار آینده',type:'خدمات',scheduleStart:'1405/06/19',scheduleEnd:'1405/06/25',workTasks:[]},
  {id:'overdue-work',kind:'work',text:'کار عقب‌افتاده',type:'اجرا',scheduleStart:'1405/06/01',scheduleEnd:'1405/06/17',workTasks:[],executionHistory:[{id:'past-status',type:'daily_status',day:'1405/08/18',status:'active',at:Date.parse('2026-11-09T09:00:00Z')}],executionReports:[{id:'past-report',reportDay:'1405/08/18',description:'گزارش کار عقب‌افتاده'}]},
]}],activityTemplates:[],contractTemplates:[],generalConditions:[],trashed:false,archived:false};

const overdue=project.tasks[0].subtasks.find(work=>work.id==='overdue-work');
project.tasks[0].subtasks.push({...overdue,id:'midnight-work',text:'کار در حال اجرا',
  scheduleStart:'1405/08/18',scheduleEnd:'1405/08/19',
});

test.beforeEach(async({page})=>{
  await page.addInitScript(seed=>{localStorage.clear();localStorage.setItem('saosa:v1:sms-session',JSON.stringify({accountId:'e2e',phone:'09120000000',token:'test',expiresAt:Date.now()+3600000}));localStorage.setItem('ptnext-v1:app-data',JSON.stringify({schemaVersion:8,projects:[seed],activeTab:seed.id,viewMode:'simple',starredOrder:[]}));},project);
  await page.goto('/index.html#/projects/e2e-today/execution');
  await page.waitForFunction(()=>Boolean(window.KarhaLegacy&&window.KarhaApp));
  await page.locator('.wbs-tab[aria-label="کارها"]').click();
});

async function expandReport(card){
  const toggle=card.getByRole('button',{name:'گزارش',exact:true});
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await expect(card.locator('.today-card-report-actions')).toBeVisible();
}

async function openProgressForSelectedDay(page,card){
  await expandReport(card);
  await card.locator('.today-report-circle').click();
  await page.locator('#wbsSheetOverlay .wbs-field').filter({hasText:'درصد پیشرفت تا پایان روز'}).locator('button').click();
  await expect(page.locator('#numpadDoneBtn')).toBeVisible();
}

async function openTaskDetails(page,card){
  await card.locator('.today-card-titles').click();
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet).toHaveAttribute('aria-label','قالب‌بندی');
  await expect(sheet.locator('.sheet-caption')).toHaveText('قالب‌بندیسازه · فونداسیون');
  await expect(sheet.locator('.sheet-caption .today-detail-path')).toHaveText('سازه · فونداسیون');
  return sheet;
}

test('Today toolbar shows eight ordered tabs and a separate filter row',async({page})=>{
  const header=page.locator('.wbs-today-frame .wbs-view-header');
  const tabs=header.getByRole('tab');
  await expect(header.locator('.wbs-view-title')).toHaveCount(0);
  await expect(tabs).toHaveText(['همه','عقب‌افتاده','امروز','آینده','تکمیل','بی زمان','انتظار','متوقف']);
  await expect(header.getByRole('tab',{name:'امروز',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(header.getByRole('button',{name:'تقویم'})).toBeVisible();
  const controls=header.locator('.today-task-secondary');
  await expect(controls.getByRole('button')).toHaveText(['همه مراحل','فیلتر اشخاص','تقویم']);
  for(const row of [tabs,controls.getByRole('button')]){
    const positions=await row.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().left));
    expect(positions).toEqual([...positions].sort((a,b)=>b-a));
  }
  await controls.getByRole('button',{name:'فیلتر اشخاص',exact:true}).click();
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet.locator('.execution-details-filter-row')).toHaveText(['مسئول پیگیریانتخاب','مسئول تأییدانتخاب','پیمانکارانتخاب','اهمیتانتخاب']);
  await expect(sheet.getByRole('button',{name:/نمایش .+ کار/})).toBeVisible();
  await sheet.getByRole('button',{name:/نمایش .+ کار/}).click();
  await header.getByRole('tab',{name:'همه',exact:true}).click();
  await expect(page.locator('.today-task-card[data-entity-id="today-task"]')).toBeVisible();
  await expect(page.locator('.today-task-card[data-entity-id="unscheduled-task"]')).toBeVisible();
  await header.getByRole('tab',{name:'بی زمان'}).click();
  await expect(page.locator('.today-task-card[data-entity-id="unscheduled-task"]')).toBeVisible();
});

test('Today shows Tasks instead of their Work, formats one-day dates once, and expands comments newest-first',async({page})=>{
  const card=page.locator('.wbs-today-frame[data-view="today"] .today-task-card[data-entity-id="today-task"]');
  await expect(card).toContainText('قالب‌بندی');
  await expect(page.locator('.today-task-card',{hasText:'فونداسیون'})).toHaveCount(1);
  await expect(card.locator('.today-report-circle')).toHaveAttribute('aria-label','نامشخص، بدون گزارش');
  await expect(card.locator('.today-comment')).toHaveCount(0);
  const drawer=card.locator('.execution-card-details');
  await expect(drawer).toBeHidden();
  await card.getByRole('button',{name:'جزئیات',exact:true}).click();
  await expect(drawer.locator('.wbs-task-priority')).toHaveText('مهم');
  await expect(drawer.locator('.today-table-dates')).toContainText('شروع');
  await expect(drawer.locator('.today-table-dates')).toContainText('پایان');
  await expect(drawer.locator('.today-table-axis progress')).toBeVisible();
  await expandReport(card);
  await expect(drawer).toBeHidden();
  await expect(card.locator('.execution-cover')).toBeVisible();
  const details=await openTaskDetails(page,card);
  await expect(details).toHaveClass(/today-detail-overlay/);
  const bounds=await details.locator('.wbs-sheet').boundingBox();
  expect(bounds.height).toBe(page.viewportSize().height);
  await expect(details).toContainText(todayShort);
  await expect(details).not.toContainText(`${todayShort} ← ${todayShort}`);
  await expect(details).toContainText('امروز');
  const contractor=details.locator('.wbs-costline-detail-row').filter({has:page.getByText('پیمانکار',{exact:true})});
  await expect(contractor.getByText('پیمانکار قرارداد',{exact:true})).toBeVisible();
  const visible=details.locator('.today-comment');
  await expect(visible).toHaveCount(0);
  await details.getByRole('button',{name:'مشاهدهٔ سابقه'}).click();
  await expect(visible).toHaveCount(2);
  await expect(visible.first()).toContainText('نظر سوم');
  await details.locator('.today-show-comments').click();
  await expect(visible).toHaveCount(3);
  await expect(visible.last()).toContainText('نظر اول');
  expect(await card.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await page.goBack();
  await expect(details).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('report is edited in place with edit time and a photo uploader',async({page})=>{
  const card=page.locator('.wbs-today-frame[data-view="today"] .today-task-card[data-entity-id="today-task"]');
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet).toHaveCount(0);
  await expandReport(card);
  await card.locator('.today-report-circle').click();
  await expect(sheet.getByRole('button',{name:'هنوز مشخص نیست'})).toHaveAttribute('aria-pressed','false');
  await sheet.getByRole('button',{name:'هنوز مشخص نیست'}).click();
  await expect(sheet.locator('.sheet-caption')).toHaveText('ثبت گزارش قالب‌بندی');
  await expect(sheet.locator('.saosa-file-uploader')).toBeVisible();
  await expect(sheet.locator('.today-submit-approval')).toHaveCount(0);
  await sheet.locator('[name="reportDescription"]').fill('گزارش اجرای امروز');
  await sheet.locator('.wbs-sheet-save').click();
  await expandReport(card);
  await card.locator('.today-report-circle').click();
  await sheet.locator('[name="reportDescription"]').fill('گزارش اصلاح‌شده امروز');
  await sheet.locator('.wbs-sheet-save').click();
  await expect(card.locator('.today-report-circle')).toHaveAttribute('aria-label','نامشخص، گزارش ثبت شده');
  await openTaskDetails(page,card);
  await expect(sheet).toContainText('گزارش اصلاح‌شده امروز');
  await expect(sheet).toContainText('ویرایش‌شده');
  await expect.poll(()=>page.evaluate(()=>{const t=window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0];return {reports:t.executionReports.length,last:t.executionHistory.at(-1).type,updated:Boolean(t.executionReports[0].updatedAt)};})).toEqual({reports:1,last:'report_edited',updated:true});
});

test('completion enters pending approval, rejection returns Today with typed newest comment, and approval is final',async({page})=>{
  const list=page.locator('.wbs-today-frame[data-view="today"]');
  const card=list.locator('.today-task-card[data-entity-id="today-task"]');
  const sheet=page.locator('#wbsSheetOverlay');
  await expandReport(card);
  await card.locator('.today-report-circle').click();
  await sheet.getByRole('button',{name:'فعال است',exact:true}).click();
  await sheet.locator('.wbs-sheet-save').click();
  await expect(card.locator('.today-report-circle')).toHaveAttribute('aria-label','فعال، بدون گزارش');
  await expandReport(card);
  await card.locator('.today-report-circle').click();
  await page.locator('[name="reportDescription"]').fill('گزارش تکمیل قالب‌بندی');
  await page.locator('#wbsSheetOverlay .wbs-sheet-save').click();
  await openProgressForSelectedDay(page,card);
  await expect(page.locator('#numpadDisplay')).toContainText('۰');
  await page.locator('#numpadBackspace').click();
  for(const digit of '100') await page.locator(`.numpad-key[data-d="${digit}"]`).click();
  await expect(page.locator('#numpadDisplay')).toContainText('۱۰۰');
  await page.locator('#numpadDoneBtn').click();
  await sheet.locator('.wbs-sheet-save').click();
  await expect.poll(()=>page.evaluate(()=>window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0].completionState)).toBe('pending_approval');
  await list.getByRole('tab',{name:'همه',exact:true}).click();
  await openTaskDetails(page,card);
  await expect(sheet).toContainText('در انتظار تأیید');
  await expect(sheet.getByRole('button',{name:'رد',exact:true})).toHaveCount(0);
  await expect(sheet.getByRole('button',{name:'تأیید',exact:true})).toHaveCount(0);
  await sheet.getByRole('button',{name:'بستن'}).click();
  await page.evaluate(async()=>{
    const {todayApi}=await import('/src/domain/wbs/todayApi.js');
    todayApi.reject('e2e-today',{kind:'task',id:'today-task',workId:'w1'},'نیاز به اصلاح قالب‌بندی دارد',{id:'e2e',contactId:'a'});
  });
  await list.getByRole('tab',{name:'امروز',exact:true}).click();
  await openTaskDetails(page,card);
  await sheet.getByRole('button',{name:'مشاهدهٔ سابقه'}).click();
  await expect(sheet.locator('.today-comment').first()).toContainText('نیاز به اصلاح');
  await sheet.getByRole('button',{name:'بستن'}).click();
  await openProgressForSelectedDay(page,card);
  await expect(page.locator('#numpadDisplay')).toContainText('۱۰۰');
  await page.locator('#numpadDoneBtn').click();
  await sheet.locator('.wbs-sheet-save').click();
  await expect(list.getByRole('tab',{name:'امروز',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(card).toHaveCount(0);
  await list.getByRole('tab',{name:'تکمیل',exact:true}).click();
  await openTaskDetails(page,card);
  await expect(sheet).toContainText('در انتظار تأیید');
  await sheet.getByRole('button',{name:'بستن'}).click();
  await page.evaluate(async()=>{
    const {todayApi}=await import('/src/domain/wbs/todayApi.js');
    todayApi.approve('e2e-today',{kind:'task',id:'today-task',workId:'w1'},{id:'e2e',contactId:'a'});
  });
  await list.getByRole('tab',{name:'امروز',exact:true}).click();
  await expect(card).toHaveCount(0);
  await list.getByRole('tab',{name:'تکمیل',exact:true}).click();
  await expect(card).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0].completionState)).toBe('approved');
});


for(const [tab,id] of [['امروز','midnight-work'],['عقب‌افتاده','overdue-work']]){
  test(`daily badges reset at Tehran midnight in ${tab}`,async({page})=>{
    await page.clock.setFixedTime(new Date('2026-11-09T20:29:55Z'));
    await page.reload();
    await page.locator('.wbs-tab[aria-label="کارها"]').click();
    await page.getByRole('tab',{name:tab,exact:true}).click();
    const card=page.locator(`.today-task-card[data-entity-id="${id}"]`);
    const badges=card.locator('.today-report-circle');
    await expect(badges).toHaveAttribute('aria-label','فعال، گزارش ثبت شده');
    await page.clock.setFixedTime(new Date('2026-11-09T20:30:01Z'));
    await expect(badges).toHaveAttribute('aria-label','نامشخص، بدون گزارش');
    await expect(page.getByRole('tab',{name:tab,exact:true})).toHaveAttribute('aria-selected','true');
    await card.locator('.today-card-titles').click();
    await page.locator('.today-history summary').click();
    await expect(page.locator('.today-history')).toContainText('فعال');
  });
}

test('stop is a separate card action and a stopped day still accepts a report note',async({page})=>{
  await page.locator('#bottomPlanningBtn').click();
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await page.getByRole('button',{name:'ثبت بیس‌لاین',exact:true}).click();
  await expect(page.locator('.wbs-gantt-baseline-bar').first()).toBeVisible();
  await page.locator('#bottomExecutionBtn').click();
  await page.locator('.wbs-tab[aria-label="کارها"]').click();
  const list=page.locator('.wbs-today-frame[data-view="today"]');
  const card=list.locator('.today-task-card[data-entity-id="today-task"]');
  const sheet=page.locator('#wbsSheetOverlay');
  await expandReport(card);
  await card.getByRole('button',{name:'ثبت توقف',exact:true}).click();
  await sheet.getByRole('button',{name:/توقف غیرمجاز/}).click();
  await expect(sheet.locator('.sheet-caption')).toHaveText('ثبت توقف غیرمجاز');
  await expect(sheet.getByRole('button',{name:'انتخاب طرف منتسب'})).toBeVisible();
  await sheet.getByRole('button',{name:'بستن'}).click();

  await page.evaluate(async()=>{
    const {todayApi}=await import('/src/domain/wbs/todayApi.js');
    const ref={kind:'task',id:'today-task',workId:'w1'};
    const actor={id:'e2e',contactId:'a'};
    const result=todayApi.saveInterruption('e2e-today',ref,{
      type:'execution_obstacle',multiday:true,role:'unknown',isDailyReport:true,
      reasonId:'weather',reason:'شرایط جوی',description:'شرح توقف امروز',
    },actor);
    if(!result.ok)throw Error(result.code);
  });
  await list.getByRole('tab',{name:'همه',exact:true}).click();
  const report=card.locator('.today-report-circle');
  await expect(report).toBeEnabled();
  await expandReport(card);
  await report.click();
  await expect(sheet.getByRole('button',{name:'فعال است',exact:true})).toHaveCount(0);
  await sheet.locator('[name="reportDescription"]').fill('یادداشت روز توقف');
  await sheet.locator('.wbs-sheet-save').click();
  await expect(sheet).toHaveCount(0);
  await expect(report).toHaveAttribute('aria-label',/گزارش ثبت شده/);
  await expect.poll(()=>page.evaluate(()=>{
    const task=window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0];
    return {start:task.actualStart || null,noteOnly:task.executionReports.at(-1)?.noteOnly};
  })).toEqual({start:null,noteOnly:true});
  await expandReport(card);
  await card.getByRole('button',{name:'مشاهدهٔ توقف'}).click();
  await expect(sheet).toContainText('شرح توقف امروز');
});

test('execution cover renders the newest readable photo when the last upload is broken',async({page})=>{
  const list=page.locator('.wbs-today-frame[data-view="today"]');
  const coverRequests=[];
  await page.route('**/files/reports/today-task/**',route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.get('variant')==='card')coverRequests.push(url.pathname.split('/').at(-1));
    if(route.request().url().includes('broken'))return route.fulfill({status:404,json:{error:'file_not_found'}});
    return route.fulfill({contentType:'image/gif',body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')});
  });
  await page.evaluate(day=>{
    const task=window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0];
    const file={projectId:'e2e-today',category:'reports',recordId:task.id,mime:'image/gif'};
    task.executionReports=[{id:'sample',reportDay:day,description:'گزارش تصویری',photos:[
      {...file,id:'working',createdAt:1},{...file,id:'broken',createdAt:2,hasThumbnail:true},
    ]}];
  },today);
  await list.getByRole('tab',{name:'همه',exact:true}).click();
  const cover=list.locator('.today-task-card[data-entity-id="today-task"] .execution-cover');
  // Covers load only when visible. Earlier rows can fill the desktop viewport.
  await cover.scrollIntoViewIfNeeded();
  await expect(cover).toBeInViewport();
  await expect(cover.locator('img.loaded')).toBeVisible();
  expect(coverRequests).toEqual(expect.arrayContaining(['broken','working']));
  await expect(cover.locator('svg')).toHaveCount(0);
  expect(await cover.locator('img').evaluate(img=>img.naturalWidth)).toBe(1);
  const task=list.locator('.today-task-card[data-entity-id="today-task"]');
  await expect(task.locator('.execution-report-date')).toHaveText(/^[۰-۹]+ .+/);
  await expect(task.locator('.execution-percent > span').first()).toHaveText('٪');
  await cover.click();
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet).toHaveAttribute('aria-label','قالب‌بندی');
  await expect(sheet.locator('.sheet-caption')).toHaveText('قالب‌بندیسازه · فونداسیون');
  await expect(sheet.locator('.sheet-caption .today-detail-path')).toHaveText('سازه · فونداسیون');
  const report=sheet.locator('.today-detail > .today-detail-report:first-child');
  await expect(report.locator('.today-detail-thumbs + .today-detail-copy')).toHaveText('گزارش تصویری');
  await expect(report.locator('.today-photo-slide')).toHaveCount(2);
  await report.locator('.today-detail-thumb').first().click();
  const viewer=page.locator('dialog.saosa-file-viewer[open]');
  await expect(viewer.getByRole('button',{name:'دانلود'})).toBeEnabled();
  await expect(viewer.getByRole('button',{name:'اشتراک‌گذاری'})).toBeEnabled();
});
