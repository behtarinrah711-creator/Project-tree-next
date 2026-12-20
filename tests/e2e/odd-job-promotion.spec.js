import { test, expect } from '@playwright/test';
import { tehranTodayJalali } from '../../src/domain/wbs/todayDomain.js';

const today=tehranTodayJalali();

const project = {
  id: 'e2e-wbs-shopping',
  name: 'پروژه خرید',
  location: 'تهران',
  tasks: [
    {id:'materials',kind:'stage',registrationLevel:'work',text:'مصالح',subtasks:[]},
    { id:'s1', kind:'stage', text:'فونداسیون', progressWeight:1, subtasks:[
      { id:'w1', kind:'work', text:'خرید آهن', type:'خرید', purchaseItems:[{id:'steel',name:'میلگرد',unit:'کیلوگرم',quantity:250,specification:'آجدار'}], priority:'high', assigneeContactId:'c1', approvalContactId:'c1', progress:0, progressWeight:1, quantity:2, unitCost:5000, scheduleStart:today, scheduleEnd:today, subtasks:[] },
      { id:'w2', kind:'work', text:'اجرای آهن', type:'اجرا', progress:0, progressWeight:1, scheduleStart:today, scheduleEnd:today, subtasks:[] },
    ] },
  ],
  standaloneWorks:[{id:'oddjob-123',oddJobType:'خدمات و تعمیر',title:'تعمیر پمپ',priority:'normal',weight:1,
    scheduleStart:today,scheduleEnd:today,amount:45000,assigneeContactId:'c1',linkedWbsId:'branch:materials',
    description:'تعمیر پمپ آب',invoices:[{id:'file1',recordId:'oddjob-123',projectId:'e2e-wbs-shopping',category:'oddjob-invoices'}],
    executionReports:[{id:'report1',date:today,description:'بازدید اولیه'}],updatedAt:123}],
  contacts: [{id:'c1',name:'مهندس احمدی',phone:'09120000000'}],
  activityTemplates: [],
  contractTemplates: [],
  contracts: [],
  generalConditions: [],
  trashed: false,
  archived: false,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(seedProject => {
    localStorage.clear();
    localStorage.setItem('saosa:v1:sms-session',JSON.stringify({accountId:'e2e',phone:'09120000000',token:'test',expiresAt:Date.now()+3600000}));
    localStorage.setItem('ptnext-v1:app-data', JSON.stringify({
      schemaVersion: 8,
      projects: [seedProject],
      activeTab: seedProject.id,
      viewMode: 'simple',
      starredOrder: [],
    }));
  }, project);
  await page.goto('/index.html#/projects/e2e-wbs-shopping/execution');
  await page.waitForFunction(() => Boolean(window.KarhaLegacy && window.KarhaApp));
});


test('promoting an odd job moves the original task and preserves its history',async({page})=>{
  await page.evaluate(()=>{window.KarhaSaosaWorkspaceAccess={'e2e-wbs-shopping':{role:'owner'}};});
  await page.locator('.wbs-tab').filter({hasText:'خرده'}).click();
  await expect(page.locator('.today-task-secondary .oddjobs-add')).toBeVisible();
  await expect(page.getByRole('button',{name:'ثبت خرید',exact:true})).toHaveCount(0);
  await page.locator('article[data-entity-id="oddjob-123"]').getByText('جزئیات',{exact:true}).click();
  await page.locator('[aria-label="عملیات خرده‌کار"]').first().click();
  await page.getByRole('menuitem',{name:'تبدیل به کار اصلی'}).click();
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet).not.toContainText('اجرای آهن');
  await sheet.getByText('تأیید انتخاب',{exact:true}).click();
  await expect(sheet.locator('[aria-label="عنوان کار"]')).toHaveText('تعمیر پمپ');
  await expect(sheet.locator('[name="taskStart"]')).toHaveCount(1);
  await sheet.locator('.wbs-sheet-save').click();
  await expect.poll(()=>page.evaluate(()=>{
    const p=window.KarhaAppData.getSnapshot().projects[0];
    const rows=p.tasks.find(t=>t.id==='materials').workTasks?.filter(t=>t.id==='oddjob-123')||[];
    return [p.standaloneWorks?.length||0,rows.length,rows[0]?.executionReports?.[0]?.description,
      rows[0]?.invoices?.[0]?.recordId,rows[0]?.amount,rows[0]?.assigneeContactId];
  })).toEqual([0,1,'بازدید اولیه','oddjob-123',45000,'c1']);
});

test('settings menu separates purchasing, approval and default roles',async({page})=>{
  await page.evaluate(()=>window.KarhaApp.router.navigate('e2e-wbs-shopping','people'));
  const menu=page.locator('#settingsPageBody');
  for(const [label,selector] of [['تنظیمات خرید','#projectSettingsPageBody'],['تأیید مالی خرید','#projectDetailsPageBody'],['مسئولان پیش‌فرض','#projectDetailsPageBody']]){
    await menu.getByText(label,{exact:true}).click();
    await expect(page.locator(selector)).toBeVisible();
    await expect(page.locator(selector)).not.toContainText('نام پروژه');
    await expect(page.locator(selector)).not.toContainText('نوع مرحله‌بندی');
    await page.evaluate(()=>window.KarhaApp.router.navigate('e2e-wbs-shopping','people'));
  }
});

test('odd jobs use collapsible sections and an optional final stage',async({page})=>{
  await page.locator('.wbs-tab').filter({hasText:'خرده'}).click();
  await page.locator('.oddjobs-add').click();
  const form=page.locator('.oddjob-form');
  await expect(form.locator('details[open]')).toHaveCount(1);
  await form.locator('summary').filter({hasText:'مسئولان'}).click();
  await expect(form.locator('details[open]')).toHaveCount(1);
  const header=page.locator('#wbsSheetOverlay .sheet-caption');
  await expect(header.getByRole('textbox',{name:'عنوان خرده‌کار'})).toBeVisible();
  await expect(form.locator(':scope > details.task-info')).toHaveCount(5);
  await form.getByText('زمان‌بندی',{exact:true}).click();
  await expect(form.locator('[name="taskScheduleMode"]')).toHaveValue('manual');
  for(const name of ['taskStart','taskEnd','taskDuration'])await expect(form.locator('[name="'+name+'"]')).toBeVisible();
  await expect(form.locator('.wbs-dependency-add')).toBeVisible();
  await header.getByText('مرحله (اختیاری)',{exact:true}).click();
  const picker=page.locator('.execution-branch-filter');
  await expect(picker.getByRole('checkbox',{name:'مصالح'})).toBeVisible();
  await expect(picker).not.toContainText('اجرای آهن');
});
