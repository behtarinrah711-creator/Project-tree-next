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

test('purchase receipt accepts only goods and aggregate output resolves current names',async({page})=>{
  await page.route('**/goods?directory=1',route=>route.fulfill({json:{
    products:[{id:'concrete',name:'بتن آماده C25',unit:'مترمکعب'}],
    directory:{version:0,brands:[],categories:[]}
  }}));
  const result=await page.evaluate(async project=>{
    const {purchaseRecordFields}=await import('/src/modules/wbs/purchaseRecord.js');
    const {numericButton}=await import('/src/modules/wbs/workTaskView.js');
    const {exportPurchases}=await import('/src/modules/wbs/purchaseList.js');
    const material={id:'a',catalogId:'concrete',name:'بتن قبلی',quantity:340,unit:'مترمکعب'};
    const pump={id:'b',kind:'service',name:'پمپاژ',quantity:290,unit:'مترمکعب'};
    const task={...project.tasks[1].subtasks[0],purchaseItems:[material,pump],purchaseRecord:{total:500}};
    const form=purchaseRecordFields({task,contacts:[],rules:{},numericButton,dateField:(doc,key)=>{
      const el=doc.createElement('label'),button=doc.createElement('button');button.name=key;el.append(button);return el;
    }});
    const inputs=form.element.querySelectorAll('[name="receivedQuantity"]');
    inputs[0].dataset.value='300';
    const rows=form.value().received;
    form.destroy();
    task.purchaseRecord={delivered:true,received:rows};
    project.tasks[1].subtasks[0]=task;
    await exportPurchases(project,[{entity:task}]);
    return [inputs.length,rows[0].catalogId,rows[0].quantity];
  },project);
  expect(result).toEqual([1,'concrete',300]);
  const sheet=page.locator('#wbsSheetOverlay');
  await expect(sheet.locator('.buy-export-preview')).toContainText('بتن قبلی');
  await sheet.getByLabel('تجمیع اقلام یکسان').check();
  await expect(sheet.locator('.buy-export-preview')).toContainText('بتن آماده C25');
  const stock=sheet.locator('details').filter({hasText:'ورودی انبار کل پروژه'});
  await expect(stock).toContainText('بتن آماده C25');
  await expect(stock).not.toContainText('پمپاژ');
});

test('shopping is a native WBS view with its own modular surface', async ({ page }) => {
  const shoppingTab = page.locator('.wbs-tab[aria-label="خریدها"]');
  await expect(shoppingTab).toBeVisible();
  await shoppingTab.click();

  await expect(shoppingTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.wbs-home-root')).toHaveClass(/is-shopping-view/);
  await expect(page.locator('.wbs-shopping-frame')).toBeVisible();
  await expect(page.locator('.wbs-shopping-frame')).toHaveAttribute('data-view', 'shopping');
  await expect(page.locator('.wbs-shopping-frame').getByRole('tab',{name:'امروز',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.locator('.wbs-shopping-body')).toBeVisible();
  await expect(page.locator('.wbs-shopping-frame .today-task-tabs').getByRole('tab')).toHaveText(['همه','عقب‌افتاده','امروز','آینده','تکمیل','بی زمان','انتظار','متوقف']);
  await expect(page.locator('.wbs-shopping-frame .today-task-secondary').getByRole('button')).toHaveText(['همه مراحل','فیلتر اشخاص','تقویم','+', '']);
  await expect(page.locator('.today-task-secondary .wbs-export-tool svg')).toBeVisible();
  await page.locator('.wbs-shopping-frame').getByRole('button',{name:'فیلتر اشخاص',exact:true}).click();
  const filterSheet=page.locator('#wbsSheetOverlay');
  await expect(filterSheet).toContainText('مسئول پیگیری');
  await filterSheet.getByRole('button',{name:'بستن',exact:true}).click();
  await expect(filterSheet).toHaveCount(0);
  const card=page.locator('.shopping-item-card[data-entity-id="w1"]');
  await expect(card).toContainText('خرید آهن');
  await expect(card).toContainText('فونداسیون');
  await card.locator('.purchase-overview').click();
  await expect(page.locator('#wbsSheetOverlay')).toContainText('اهمیت: مهم');
  await page.locator('#wbsSheetOverlay .close-btn').click();
  await expect(card).toContainText('۱۰٬۰۰۰ تومان');
  await expect(card).toContainText('مسئول پیگیری: مهندس احمدی');
  await expect(card.locator('.today-status-slot .today-start')).toHaveText('شروع');
  await expect(card).not.toContainText('خرید شروع نشده');
  await expect(page.locator('.shopping-item-card[data-entity-id="w2"]')).toHaveCount(0);
  await expect(page.locator('.wbs-toolbar')).toHaveCount(0);
  await expect(page.locator('.wbs-tree')).toHaveCount(0);

  await page.locator('#bottomPlanningBtn').click();
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await expect(page.locator('.wbs-gantt')).toBeVisible();
  await expect(page.locator('.wbs-shopping-frame')).toHaveCount(0);
});

test('shopping report, comment and approval use the same WBS purchase entity',async({page})=>{
  await page.locator('.wbs-tab[aria-label="خریدها"]').click();
  let card=page.locator('.shopping-item-card[data-entity-id="w1"]');
  await card.locator('.purchase-overview').click();
  await page.locator('.buy-detail').getByText('گزارش‌ها و نظرات',{exact:true}).click();
  await page.getByRole('button',{name:'ثبت یادداشت',exact:true}).click();
  await page.locator('[name="reportDescription"]').fill('پیش‌فاکتور آهن دریافت شد');
  await expect(page.locator('[name="reportProgress"]')).toHaveCount(0);
  await expect(page.locator('[name="finishPurchase"]')).toHaveCount(0);
  await page.locator('#wbsSheetOverlay .wbs-sheet-save').click();
  await card.locator('.purchase-overview').click();
  const detail=page.locator('#wbsSheetOverlay.buy-overlay');
  await detail.getByText('گزارش‌ها و نظرات',{exact:true}).click();
  await expect(detail.locator('.today-report')).toContainText('پیش‌فاکتور آهن دریافت شد');
  await detail.locator('[name="comment"]').fill('قیمت با فروشنده بررسی شود');
  await detail.locator('.today-comment-form button').click();
  await card.locator('.purchase-overview').click();
  await detail.getByText('گزارش‌ها و نظرات',{exact:true}).click();
  await expect(detail.locator('.today-comments')).toContainText('قیمت با فروشنده بررسی شود');
  await detail.getByRole('button',{name:'بستن',exact:true}).click();
  await card.locator('.purchase-operations > summary').click();
  await expect(card.getByRole('button',{name:'ثبت توقف',exact:true})).toBeVisible();
  await card.getByRole('button',{name:'اعلام اتمام خرید',exact:true}).click();
  await expect(page.locator('#wbsSheetOverlay')).toContainText('خرید آهن');
  await expect(page.locator('[name="reportDescription"]')).toHaveCount(0);
  await page.locator('#wbsSheetOverlay .wbs-sheet-save').click();
  await expect(page.locator('.wbs-shopping-frame')).toHaveAttribute('data-mode','pending');
  card=page.locator('.shopping-item-card[data-entity-id="w1"]');
  await expect(card).toContainText('در انتظار تأیید خرید');
  await expect.poll(()=>page.evaluate(()=>{const item=window.KarhaAppData.getSnapshot().projects[0].tasks.find(stage=>stage.id==='s1').subtasks.find(task=>task.id==='w1');return{reports:item.executionReports.length,comments:item.executionComments.length,state:item.completionState};})).toEqual({reports:1,comments:1,state:'pending_approval'});
});

test('shopping list exports only selected items without internal amounts',async({page})=>{
  await page.locator('.wbs-tab[aria-label="خریدها"]').click();
  const card=page.locator('.shopping-item-card[data-entity-id="w1"]');
  await card.locator('.purchase-info > summary').click();
  await expect(card.locator('.buy-grid')).toContainText('آجدار');
  await expect(card.locator('.purchase-track')).toHaveCount(0);
  await page.getByRole('button',{name:'خروجی لیست خرید',exact:true}).click();
  const sheet=page.locator('#wbsSheetOverlay .buy-export');
  await expect(sheet.locator('table')).toContainText('میلگرد');
  await expect(sheet).not.toContainText('تومان');
  await sheet.locator('summary input').uncheck();
  await expect(sheet.locator('table')).toHaveCount(0);
  await expect(sheet.getByRole('button',{name:'اشتراک‌گذاری'})).toBeDisabled();
});

test('purchase under a final stage keeps one schedule and adds lines from its card',async({page})=>{
  // This browser fixture uses a fake session and does not run the authenticated goods API.
  await page.route('**/api/v1/projects/e2e-wbs-shopping/goods?directory=1',route=>route.fulfill({
    json:{
      products:[{id:'e2e-adhesive',name:'چسب کاشی آزمایشی',unit:'بسته',code:'K-E2E',colors:[]}],
      directory:{version:0,brands:[],categories:[]},
    },
  }));
  await page.locator('.wbs-tab[aria-label="خریدها"]').click();
  await page.evaluate(()=>{
    window.KarhaSaosaWorkspaceAccess={'e2e-wbs-shopping':{role:'owner'}};
  });
  await page.locator('.wbs-shopping-frame .purchase-add').click();
  const picker=page.locator('#wbsSheetOverlay');
  await expect(picker).not.toContainText('بدون ارتباط');
  await expect(picker).not.toContainText('خرید آهن');
  await picker.getByRole('checkbox',{name:'مصالح'}).check();
  await picker.getByText('تأیید انتخاب',{exact:true}).click();
  const sheet=page.locator('#wbsSheetOverlay');
  const body=sheet.locator('.purchase-form');
  await expect(body.locator(':scope > details:visible > summary')).toHaveText([
    'زمان‌بندی','مسئولان و تأییدها','تنظیمات خرید','توضیحات تکمیلی'
  ]);
  await expect(body.locator('.buy-editor')).toHaveCount(0);
  await expect(body.locator('[name="taskStart"]')).toHaveCount(1);
  await expect(body.locator('[name="taskEnd"]')).toHaveCount(1);
  await body.locator('.task-roles-panel > summary').click();
  await expect(body.locator('details[open]')).toHaveCount(1);
  await sheet.getByRole('textbox',{name:'عنوان خرید',exact:true}).fill('خرید چسب');
  await sheet.locator('.wbs-sheet-save').click();
  const card=page.locator('.shopping-item-card').filter({hasText:'خرید چسب'});
  await card.locator('.purchase-info > summary').click();
  await expect(card.getByRole('button',{name:'افزودن خدمات'})).toBeVisible();
  await card.getByRole('button',{name:'افزودن کالا'}).click();
  await expect(sheet.locator('.quick-purchase-line')).toBeVisible();
  await expect(sheet.locator('.purchase-form')).toHaveCount(0);
  await sheet.getByText('انتخاب از بانک کالا').click();
  await expect(page.getByText('انتخاب کالا',{exact:true}).first()).toBeVisible();
  const product=page.locator('#searchTemplatePage.stpl-product-cards .stpl-row[data-id="e2e-adhesive"]');
  await expect(product).toBeVisible();
  await expect(product.locator('.stpl-name')).toHaveText(/^چسب کاشی آزمایشی\s*بسته$/);
  await expect(product.locator('.stpl-row-detail')).toHaveText('بسته');
  await expect(product.locator('.stpl-row-detail')).toBeVisible();
  await expect(product).not.toContainText('K-E2E');
  await expect(product.locator('.stpl-avatar')).toBeHidden();
});

test('catalog edits the same product from its card and category and updates service suggestions',async({page})=>{
  const product={id:'waterstop',version:1,name:'واتر استاپ تخت عرض ۳۰',unit:'متر',category:'مصالح / آب بندی',brand:'',colors:[],photo:''};
  const directory={version:0,brands:[],categories:['مصالح',product.category]};
  await page.route('**/api/v1/projects/e2e-wbs-shopping/goods**',async route=>{
    const req=route.request();
    const meta=new URL(req.url()).searchParams.has('directory');
    if(req.method()==='POST'){
      const input=req.postDataJSON();
      if(meta)directory.services=[input];
      else Object.assign(product,input,{version:product.version+1});
    }
    await route.fulfill({json:meta?{directory,products:[product]}:product});
  });
  await page.evaluate(async()=>{
    window.KarhaSaosaWorkspaceAccess={'e2e-wbs-shopping':{role:'owner'}};
    const {catalogSettings}=await import('/src/modules/wbs/catalogView.js');
    const host=document.createElement('main');
    document.body.replaceChildren(host);
    catalogSettings(host,null,'e2e-wbs-shopping');
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const sheet=page.locator('#wbsSheetOverlay');
  await button('ویرایش واتر استاپ تخت عرض ۳۰').click();
  await sheet.getByLabel('عنوان کالا').fill('واتر استاپ ۳۵');
  await sheet.locator('.goods-save').click();
  await expect(button('ویرایش واتر استاپ ۳۵')).toBeVisible();
  await button('دسته‌بندی‌ها').click();
  for(const path of ['مصالح','مصالح / آب بندی']){
    const row=page.locator('.goods-category').filter({has:button('باز و بسته کردن '+path)});
    await row.locator('.goods-label').click();
    await expect(sheet.getByLabel('نام دسته')).toHaveValue(path.split(' / ').pop());
    await expect(sheet.getByRole('button',{name:'حذف دسته'})).toBeVisible();
    await sheet.getByRole('button',{name:'بستن'}).click();
    await row.locator('.goods-fold').click();
  }
  await expect(button('ویرایش واتر استاپ ۳۵')).toHaveCount(0);
  await page.locator('.goods-tree-item').click();
  await expect(sheet.getByRole('button',{name:'حذف از بانک کالا'})).toBeVisible();
  await sheet.getByLabel('عنوان کالا').fill('واتر استاپ ۴۰');
  await sheet.locator('.goods-save').click();
  await expect(page.locator('.goods-tree-item')).toContainText('واتر استاپ ۴۰');
  await button('خدمات').click();
  await button('ویرایش پمپاژ بتن').click();
  await sheet.getByLabel('عنوان خدمات').fill('پمپ دکل');
  await sheet.locator('.wbs-sheet-save').click();
  await expect(button('ویرایش پمپ دکل')).toBeVisible();
});
