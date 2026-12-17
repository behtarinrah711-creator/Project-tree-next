import { test, expect } from '@playwright/test';

const project = {
  id: 'e2e-wbs-home',
  name: 'پروژه WBS',
  location: 'تهران',
  tasks: [
    { id:'s1', kind:'stage', text:'فونداسیون', progressWeight:2, subtasks:[
      { id:'w1', kind:'work', text:'خرید آهن', progress:100, progressWeight:1, quantity:1, unitCost:10, scheduleStart:'1405/06/01', scheduleEnd:'1405/06/02', subtasks:[] },
      { id:'w2', kind:'work', text:'اجرای فونداسیون', progress:10, progressWeight:3, scheduleStart:'1405/06/03', scheduleEnd:'1405/06/08', predecessorIds:['w1'], subtasks:[] },
    ] },
    { id:'s2', kind:'stage', text:'ساختمان', progressWeight:1, subtasks:[
      { id:'s3', kind:'stage', text:'نازک‌کاری', progressWeight:1, subtasks:[
        { id:'s5', kind:'stage', text:'رنگ نهایی', progressWeight:1, subtasks:[] },
      ] },
      { id:'s4', kind:'stage', text:'تأسیسات', progressWeight:1, subtasks:[] },
    ] },
  ],
  contacts: [{ id:'c1', name:'مهندس احمدی' }],
  activityTemplates: [],
  contractTemplates: [],
  contracts: [],
  generalConditions: [],
  trashed: false,
  archived: false,
};

test.beforeEach(async ({ page }, testInfo) => {
  const stageMode = testInfo.title.match(/tree squares are absent in (none|single|multiple)/)?.[1];
  const reportSeed=testInfo.title.startsWith('Planning contains tree') ? {
    activityTemplates:[{id:'a1',name:'آرماتوربندی'}],
    contracts:[{id:'contract-1',contractNo:'CTR-TEST-0001',title:'قرارداد پیمانکاری',contractorId:'c1',activityId:'a1',
      projectItemPath:'فونداسیون / اجرای ریشه دیوار برشی',category:'سازه',createdAt:1793916000000,status:'draft',isDraft:true}],
  } : {};
  const seed = stageMode ? { ...project, settings:{ stageMode } } : { ...project,...reportSeed };
  await page.addInitScript(seedProject => {
    window.addEventListener('karha:ready', () => { window.__wbsTestReady = true; }, {once:true});
    localStorage.clear();
    localStorage.setItem('ptnext-v1:app-data', JSON.stringify({
      schemaVersion: 8,
      projects: [seedProject],
      activeTab: seedProject.id,
      viewMode: 'simple',
      starredOrder: [],
    }));
  }, seed);
  await page.goto('/index.html#/projects/e2e-wbs-home/planning');
  await page.waitForFunction(() => window.__wbsTestReady === true);
  // Startup schedules route renders; finish those frames before reading drag geometry.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
});

async function selectTreeMode(page, label){
  await page.locator(`.wbs-tree-mode-tab[aria-label="${label}"]`).click();
}

test('editing work preserves existing progress after removing its progress input', async ({ page }) => {
  await selectTreeMode(page, 'درصد پیشرفت');
  await page.locator('.wbs-tree-toggle').click();
  const foundation = page.locator('.wbs-row.is-stage', { hasText:'فونداسیون' });
  await expect(foundation.locator('.wbs-meta')).toHaveText('٪۳۳');
  await page.locator('.wbs-row.is-work', { hasText:'اجرای فونداسیون' }).locator('.wbs-title').click();
  await expect(page.locator('#wbsSheetOverlay [name="progress"]')).toHaveCount(0);
  await page.getByRole('textbox',{name:'عنوان مرحله'}).fill('اجرای جدید فونداسیون');
  await page.locator('#wbsSheetOverlay .wbs-sheet-save').click();
  await expect(foundation.locator('.wbs-meta')).toHaveText('٪۳۳');
});

test('editing unfinished work weight immediately recalculates its stage progress', async ({ page }) => {
  await selectTreeMode(page, 'درصد پیشرفت');
  await page.locator('.wbs-tree-toggle').click();
  const foundation = page.locator('.wbs-row.is-stage', { hasText:'فونداسیون' });
  const execution = page.locator('.wbs-row.is-work', { hasText:'اجرای فونداسیون' });
  await expect(foundation.locator('.wbs-meta')).toHaveText('٪۳۳');

  await execution.locator('.wbs-title').click();
  await page.locator('#wbsSheetOverlay [name="progressWeight"]').click();
  await page.locator('#numpadBackspace').click();
  await page.locator('.numpad-key[data-d="9"]').click();
  await page.locator('#numpadDoneBtn').click();
  await page.locator('#wbsSheetOverlay .wbs-sheet-save').click();

  await expect(foundation.locator('.wbs-meta')).toHaveText('٪۱۹');
  await expect.poll(() => page.evaluate(() => {
    const project = window.KarhaAppData?.getSnapshot?.().projects?.find(item => item.id === 'e2e-wbs-home');
    return project?.tasks?.find(item => item.id === 's1')?.subtasks?.find(item => item.id === 'w2')?.progressWeight;
  })).toBe(9);
});

test('add menu does not create an incompatible option', async ({ page }) => {
  await expect(page.locator('.wbs-tree-mode-tab[aria-label="ثبت و ویرایش"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('.wbs-row.is-stage', { hasText:'فونداسیون' }).locator('.wbs-add').click();
  await expect(page.locator('#wbsSheetOverlay .sheet-caption')).toContainText('ایجاد مرحله جدید برای:');
  await expect(page.locator('#wbsSheetOverlay .wbs-choice', { hasText:'افزودن زیرمرحله' })).toHaveCount(0);
  await page.locator('#wbsSheetOverlay .close-btn').click();

  // Existing phase containers are preserved; default none never offers another phase.
  await expect(page.locator('.wbs-row.is-stage', { hasText:'ساختمان' }).locator('.wbs-add')).toHaveCount(0);
});

test('leaf stages reserve the same responsive disclosure column as expandable stages', async ({ page }) => {
  await page.locator('.wbs-tree-toggle').click();

  const expandable = page.locator('.wbs-row.is-stage', { hasText:'نازک‌کاری' });
  const leaf = page.locator('.wbs-row.is-stage', { hasText:'تأسیسات' });
  await expect.poll(() => expandable.locator('.wbs-chev').evaluate(
    element => element.getBoundingClientRect().width
  )).toBe(32);
  await expect.poll(() => leaf.locator('.wbs-chev-spacer').evaluate(
    element => element.getBoundingClientRect().width
  )).toBe(32);
});

test('pointer drag reorders sibling stages before or after without nesting', async ({ page }) => {
  await page.locator('.wbs-tree-toggle').click();
  const source = page.locator('.wbs-row.is-stage', { hasText:'ساختمان' });
  const target = page.locator('.wbs-row.is-stage', { hasText:'فونداسیون' });
  await expect(source.locator('.wbs-grip')).toBeVisible();
  await expect(target).toBeVisible();
  await source.locator('.wbs-grip').scrollIntoViewIfNeeded();
  const gripBox = await source.locator('.wbs-grip').boundingBox();
  const targetBox = await target.boundingBox();
  if(!gripBox || !targetBox) throw new Error('WBS drag geometry is unavailable');

  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await expect(source.locator('..')).toHaveClass(/wbs-row-dragging/);
  // A background refresh must retain the captured row until pointer release.
  await page.evaluate(() => window.KarhaLegacy.renderAll());
  await expect(source.locator('..')).toHaveClass(/wbs-row-dragging/);
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 2, { steps:5 });
  await expect(target.locator('..')).toHaveClass(/wbs-drop-before/);
  await expect.poll(() => target.locator('..').evaluate(element =>
    getComputedStyle(element, '::before').backgroundColor
  )).toBe('rgb(0, 7, 93)');
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => {
    const project = window.KarhaAppData?.getSnapshot?.().projects?.find(item => item.id === 'e2e-wbs-home');
    return project?.tasks?.filter(item => !item.trashed).map(item => item.id);
  })).toEqual(['s2', 's1']);
  await expect(page.locator('.wbs-row.is-stage', { hasText:'ساختمان' })).toHaveCount(1);
});

test('pointer drag persists the order of sibling substages', async ({ page }) => {
  await page.locator('.wbs-tree-toggle').click();
  const source = page.locator('.wbs-row.is-stage', { hasText:'تأسیسات' });
  const target = page.locator('.wbs-row.is-stage', { hasText:'نازک‌کاری' });
  const gripBox = await source.locator('.wbs-grip').boundingBox();
  const targetBox = await target.boundingBox();
  if(!gripBox || !targetBox) throw new Error('Nested WBS drag geometry is unavailable');

  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await expect(source.locator('..')).toHaveClass(/wbs-row-dragging/);
  // A background refresh must retain the captured row until pointer release.
  await page.evaluate(() => window.KarhaLegacy.renderAll());
  await expect(source.locator('..')).toHaveClass(/wbs-row-dragging/);
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 2, { steps:5 });
  await expect(target.locator('..')).toHaveClass(/wbs-drop-before/);
  await expect.poll(() => target.locator('..').evaluate(element =>
    getComputedStyle(element, '::before').backgroundColor
  )).toBe('rgb(0, 7, 93)');
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => {
    const project = window.KarhaAppData?.getSnapshot?.().projects?.find(item => item.id === 'e2e-wbs-home');
    return project?.tasks?.find(item => item.id === 's2')?.subtasks?.map(item => item.id);
  })).toEqual(['s4', 's3']);
});

test('tree toggle reveals one depth per press and collapses after the deepest level', async ({ page }) => {
  const treeToggle = page.locator('.wbs-tree-toggle');
  const expandShade = treeToggle.locator('.wbs-expand-shade rect');
  await expect(page.locator('.wbs-row.depth-0')).toHaveCount(2);
  await expect(page.locator('.wbs-row.depth-1')).toHaveCount(0);
  await expect(expandShade).toHaveAttribute('opacity', '0');

  await treeToggle.click();
  await expect(page.locator('.wbs-row.depth-1')).toHaveCount(4);
  await expect(page.locator('.wbs-row.depth-2')).toHaveCount(0);
  await expect(treeToggle).toHaveAttribute('data-expanded-levels', '1');
  await expect(treeToggle).toHaveAttribute('data-total-levels', '2');
  await expect(expandShade).toHaveAttribute('opacity', '0.5');

  await treeToggle.click();
  await expect(page.locator('.wbs-row.depth-2')).toHaveCount(1);
  await expect(expandShade).toHaveAttribute('opacity', '1');

  await treeToggle.click();
  await expect(page.locator('.wbs-row.depth-2')).toHaveCount(0);
  await expect(page.locator('.wbs-row.depth-1')).toHaveCount(0);
  await expect(expandShade).toHaveAttribute('opacity', '0');
});

test('Work Task create, edit, connector and modes share one persisted model', async ({ page }) => {
  await page.locator('.wbs-tree-toggle').click();
  const work = page.locator('.wbs-row.is-work', { hasText:'خرید آهن' });
  await expect(work.locator('.wbs-add')).toHaveAttribute('aria-label', 'ساخت کار');
  await work.locator('.wbs-add').click();

  const sheet = page.locator('#wbsSheetOverlay');
  await expect(sheet.locator('[name="title"]')).toHaveAttribute('placeholder','مثال: خرید سیم و کابل');
  await sheet.locator('[name="title"]').fill('تحویل آهن');
  await sheet.locator('.wbs-sheet-save').click();

  let task = page.locator('.wbs-work-task', { hasText:'تحویل آهن' });
  await task.click();
  await sheet.locator('[name="taskType"] + .wbs-task-option-trigger').click();
  await sheet.locator('[name="taskType"] ~ .wbs-task-option-menu .wbs-task-option-item',{hasText:'خرید'}).click();
  await sheet.locator('[name="taskPriority"] + .wbs-task-option-trigger').click();
  await sheet.locator('[name="taskPriority"] ~ .wbs-task-option-menu .wbs-task-option-item',{hasText:'مهم'}).click();
  await expect(sheet.locator('.sheet-caption .wbs-sheet-path')).toHaveCSS('white-space','nowrap');
  await expect(sheet.locator('.wbs-work-profile > .wbs-task-delete:last-child')).toBeVisible();
  const roles=sheet.locator('details.task-info > summary').filter({hasText:'مسئولان'});
  const openPanels=sheet.locator('.wbs-work-profile > details[open]');
  await expect(openPanels).toHaveCount(1);
  await expect(openPanels.locator('summary').first()).toContainText('نوع کار');
  await expect(openPanels.locator('[name="taskWeight"]')).toBeVisible();
  await roles.click();
  await expect(openPanels).toHaveCount(1);
  await expect(sheet.locator('.task-type-panel > summary')).toContainText('خرید · مهم');
  await roles.click();
  await expect(openPanels).toHaveCount(0);
  await roles.click();
  await sheet.getByRole('button',{name:'افزودن مسئول پیگیری کار',exact:true}).click();
  await page.locator('#searchTemplatePage .stpl-row[data-id="c1"]').click();
  await expect(sheet.locator('[name="taskAmount"],[name="taskStart"]')).toHaveCount(0);
  const estimate=sheet.locator('details.task-info').filter({hasText:'برآورد هزینه'});
  await estimate.locator('summary').click();
  await expect(estimate.getByText('کسری',{exact:true})).toBeVisible();
  await sheet.locator('.wbs-sheet-save').click();
  await expect(task).toBeVisible();
  await expect(task.locator('.wbs-task-connector')).toBeVisible();
  for (const width of [390, 1024]) {
    await page.setViewportSize({ width, height:900 });
    const grip = await task.locator('.wbs-grip').boundingBox();
    const parentGrip = await work.locator('.wbs-grip').boundingBox();
    const content = await task.locator('.wbs-task-content').boundingBox();
    const connector = await task.locator('.wbs-task-connector').boundingBox();
    expect(Math.abs(grip.x - parentGrip.x)).toBeLessThanOrEqual(1);
    expect(grip.x + grip.width).toBeLessThanOrEqual(content.x);
    expect(connector.x).toBeGreaterThanOrEqual(content.x + content.width - 1);
    const taskTitle = await task.locator('.wbs-task-title').boundingBox();
    const taskChip = await task.locator('.wbs-task-main .wbs-type-chip').boundingBox();
    const arrow = await work.locator('.wbs-chev').boundingBox();
    expect(Math.abs(taskChip.x - (parentGrip.x + 62))).toBeLessThanOrEqual(1);
    expect(taskChip.x + taskChip.width).toBeLessThanOrEqual(taskTitle.x);
    expect(Math.abs(taskChip.y + taskChip.height / 2 - (taskTitle.y + taskTitle.height / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(connector.x + connector.width - (arrow.x + arrow.width / 2))).toBeLessThanOrEqual(1);
  }
  await expect(work.locator('.wbs-type-chip')).toHaveCount(0);
  await expect(task.locator('.wbs-type-chip')).toHaveCount(1);
  await expect(task.locator('.wbs-check')).toHaveCount(0);
  await expect(task.locator('.wbs-task-main .wbs-type-chip')).toHaveText('خرید');
  await expect(task.locator('.wbs-task-assignee, .wbs-task-contractor, .wbs-task-priority')).toHaveCount(0);
  await expect(task.locator('.wbs-row')).toHaveCount(0);
  expect(await task.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const work = window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0];
    return { workId:work.workTasks[0].workId, weight:work.workTasks[0].weight };
  })).toEqual({ workId:'w1', weight:1 });

  await page.locator('.wbs-tab[aria-label="برآورد هزینه"]').click();
  const ledger=page.locator('.wbs-costline');
  await expect(ledger.locator('.wbs-costline-results table')).toBeVisible();
  await expect(ledger.getByRole('button',{name:'ویرایش برآورد تحویل آهن',exact:true})).toBeVisible();
  await ledger.getByRole('button',{name:'نیاز به تأمین',exact:true}).click();
  await expect(ledger.locator('.estimate-request')).toBeVisible();
  await expect(ledger.getByText('درخواست از کارفرما',{exact:true})).toBeVisible();
  await ledger.getByRole('button',{name:'ریز برآورد',exact:true}).click();
  await page.getByRole('button',{name:'ثبت یا ویرایش برآورد'}).click();
  await sheet.locator('.execution-branch-search').fill('تحویل آهن');
  await sheet.getByRole('checkbox',{name:'تحویل آهن'}).check();
  await sheet.locator('.execution-branch-apply').click();
  await expect.poll(()=>page.evaluate(()=>history.state?.child?.key)).toBe('numpad');
  for(const digit of '25') await page.locator(`.numpad-key[data-d="${digit}"]`).click();
  await page.locator('#numpadDoneBtn').click();
  await expect.poll(()=>page.evaluate(()=>history.state?.child ?? null)).toBeNull();
  await expect.poll(()=>page.evaluate(()=>window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0].amount)).toBe(25);
  await page.locator('.wbs-tab[aria-label="درخت پروژه"]').click();
  await selectTreeMode(page, 'هزینه‌ها');
  task = page.locator('.wbs-work-task', { hasText:'تحویل آهن' });
  await expect(task).toBeVisible();
  await expect(task.locator('.wbs-meta')).toHaveCount(0);
  await expect(work.locator('.wbs-meta')).toContainText('۲۵');

  await selectTreeMode(page, 'درصد پیشرفت');
  task = page.locator('.wbs-work-task', { hasText:'تحویل آهن' });
  await expect(task.locator('.wbs-task-progress')).toHaveText('٪۰');
  await expect(work.locator('.wbs-check')).toHaveCount(0);
  await task.click();
  await sheet.locator('[name="taskWeight"]').click();
  await page.locator('#numpadBackspace').click();
  await page.locator('.numpad-key[data-d="3"]').click();
  await page.locator('#numpadDoneBtn').click();
  await sheet.locator('.wbs-sheet-save').click();
  await expect.poll(() => page.evaluate(() => (
    window.KarhaAppData.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks[0].weight
  ))).toBe(3);
});

test('confirmed WBS delete is immediate and does not show redundant undo feedback', async ({ page }) => {
  const foundation = page.locator('.wbs-row.is-stage', { hasText:'فونداسیون' });
  await foundation.locator('.wbs-title').click();
  await page.locator('#wbsSheetOverlay .wbs-info-row', { hasText:'حذف مرحله' }).click();
  await expect(page.locator('#confirmOverlay')).toBeVisible();
  await page.locator('#confirmOkBtn').click();

  await expect(foundation).toHaveCount(0);
  await expect(page.locator('#undoToast')).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const project = window.KarhaAppData?.getSnapshot?.().projects?.find(item => item.id === 'e2e-wbs-home');
    return project?.tasks?.find(item => item.id === 's1')?.trashed;
  })).toBe(true);
});

test('Planning contains tree, timeline and estimate while Execution and Reports own their views', async ({ page }) => {
  await expect(page.locator('.wbs-home-root')).toBeVisible();
  await expect(page.locator('#topbar')).toBeVisible();
  await expect(page.locator('#topbarTitle .app-title-main')).toHaveText('پروژه WBS');
  await expect(page.locator('.wbs-home-header')).toHaveCount(0);

  await expect(page.locator('.wbs-tab[aria-label="درخت پروژه"]')).toBeVisible();
  await expect(page.locator('.wbs-tab[aria-label="نمودار گانت"]')).toBeVisible();
  await expect(page.locator('.wbs-tab[aria-label="برآورد هزینه"]')).toBeVisible();
  await expect(page.locator('.wbs-tab')).toHaveCount(3);
  await expect(page.locator('.wbs-tab svg')).toHaveCount(3);
  await expect(page.locator('.wbs-tab[aria-label="ساده"]')).toHaveCount(0);
  await expect(page.locator('.wbs-tab[aria-label="ثبت"]')).toHaveCount(0);
  await expect(page.locator('.wbs-tab[aria-label="برآورد"]')).toHaveCount(0);
  await expect(page.locator('.wbs-tab[aria-label="پیشرفت"]')).toHaveCount(0);

  const tabRects = await page.locator('.wbs-tab').evaluateAll(tabs => tabs.map(tab => {
    const rect = tab.getBoundingClientRect();
    return { left:rect.left, top:rect.top, width:rect.width };
  }));
  expect(Math.max(...tabRects.map(rect => rect.top)) - Math.min(...tabRects.map(rect => rect.top))).toBeLessThan(2);
  expect(Math.max(...tabRects.map(rect => rect.width)) - Math.min(...tabRects.map(rect => rect.width))).toBeLessThan(2);
  await page.locator('#bottomReportsBtn').click();
  const reportRows = page.locator('#reportsPageBody .workspace-option');
  await expect(reportRows).toHaveCount(6);
  await expect(reportRows.locator('.workspace-option-title')).toHaveText([
    'قرارداد پیمانکاران', 'گزارش‌های روزانهٔ اجرا', 'کارهای انجام‌شده', 'برنامه‌های مبنا', 'دیرکردها', 'گزارش تغییرات',
  ]);
  await expect(reportRows.locator('.workspace-option-arrow svg')).toHaveCount(6);
  await reportRows.getByText('برنامه‌های مبنا', { exact:true }).click();
  await expect(page).toHaveURL(/\/baseline-reports$/);
  await expect(page.locator('#reportsPageBody')).toContainText('هنوز برنامهٔ مبنایی ثبت نشده است.');
  await page.locator('#workspaceContextBack').click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.locator('.reports-workspace-tabs')).toHaveCount(0);
  await reportRows.getByText('گزارش‌های روزانهٔ اجرا', { exact:true }).click();
  await expect(page).toHaveURL(/\/daily-execution-reports$/);
  await expect(page.locator('#reportsPageBody .daily-execution-reports')).toBeVisible();
  await page.locator('#workspaceContextBack').click();
  await expect(page).toHaveURL(/\/reports$/);
  await reportRows.filter({ has:page.locator('.workspace-option-title', { hasText:'دیرکردها' }) }).click();
  await expect(page).toHaveURL(/\/work-delays$/);
  const delayFrame = page.locator('.wbs-delay-frame');
  await expect(delayFrame).toBeVisible();
  await expect(delayFrame).toHaveAttribute('data-view', 'delay');
  await expect(delayFrame.locator('.wbs-view-title')).toHaveText('دیرکرد');
  await expect(delayFrame.locator('.wbs-delay-body')).toBeVisible();
  await expect(page.locator('.wbs-tree')).toHaveCount(0);

  await page.locator('#workspaceContextBack').click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(reportRows).toHaveCount(6);
  await expect(reportRows.getByText('الحاقیه‌ها',{exact:true})).toHaveCount(0);
  await page.evaluate(()=>{window.KarhaApp.router.navigate('e2e-wbs-home','contract-addenda');});
  await expect(page).toHaveURL(/\/contract-addenda$/);
  const addendaBar=page.locator('#workspaceProjectContext');
  await expect(addendaBar.locator('#workspaceProjectName')).toHaveText('الحاقیه‌ها');
  await expect(addendaBar.locator('#workspaceContextBack')).toBeVisible();
  const addendumAction=addendaBar.getByRole('button', {name:'افزودن الحاقیه'});
  await expect(addendumAction).toBeVisible();
  await expect(page.locator('#reportsPageBody .inner-section-bar')).toHaveCount(0);
  await addendumAction.click();
  await expect(page.locator('#searchTemplateTitle')).toHaveText('انتخاب قرارداد');
  const choice=page.locator('#searchTemplateBody .stpl-row').filter({hasText:'اجرای ریشه دیوار برشی'});
  await expect(choice.locator('.stpl-name')).toContainText('مهندس احمدی | اجرای ریشه دیوار برشی');
  await expect(choice.locator('.stpl-row-detail')).toHaveText(['CTR-TEST-0001 | آرماتوربندی','فونداسیون']);
  await choice.click();
  const form=page.getByRole('dialog',{name:'ثبت الحاقیه'});
  const caption=form.locator('.sheet-head .sheet-caption');
  await expect(caption).toContainText('ثبت الحاقیه');
  await expect(caption.locator('.wbs-sheet-path')).toHaveText('قرارداد پیمانکاری مهندس احمدی · CTR-TEST-0001');
  await expect(caption.locator('.wbs-sheet-path')).toHaveCSS('white-space','nowrap');
  await expect(form.locator('.contract-card-heading, .contract-created-time')).toHaveCount(0);
  await form.getByRole('button',{name:'عملیات قرارداد'}).click();
  await expect(form.getByRole('menuitem')).toHaveCount(1);
  await expect(form.getByRole('menuitem',{name:'خروجی'})).toBeVisible();
  await form.getByRole('button',{name:'عملیات قرارداد'}).click();
  await expect(form.getByRole('radio',{name:'مبلغ توافقی'})).toBeChecked();
  await form.getByRole('button',{name:'افزودن عملیات'}).click();
  await expect(form.locator('.contract-quantity-row')).toHaveCount(2);
  await form.getByRole('button',{name:'انصراف'}).click();
  await page.locator('.global-incomplete-exit-choice').getByRole('button',{name:'خیر'}).click();
  await expect(form).toBeHidden();
  await page.locator('#workspaceContextBack').click();
  await expect(page).toHaveURL(/\/reports$/);
  await reportRows.filter({ has:page.locator('.workspace-option-title', { hasText:'قرارداد پیمانکاران' }) }).click();
  await expect(page).toHaveURL(/\/contracts$/);
  await expect(page.locator('#contractsPage')).toBeVisible();

  await page.locator('#bottomPlanningBtn').click();
  const frame = page.locator('.wbs-view-frame.is-standard-view');
  await expect(frame.locator('.wbs-view-title')).toHaveCount(0);
  await expect(frame.locator('.wbs-export-tool')).toBeVisible();
  await expect(frame.locator('.wbs-tree-mode-tab')).toHaveCount(3);
  await expect(frame.locator('.wbs-tree-mode-tab[aria-label="ثبت و ویرایش"]')).toHaveAttribute('aria-selected', 'true');
  await expect(frame.locator('.wbs-tree-mode-tab[aria-label="هزینه‌ها"]')).toBeVisible();
  await expect(frame.locator('.wbs-tree-mode-tab[aria-label="درصد پیشرفت"]')).toBeVisible();

  await selectTreeMode(page, 'هزینه‌ها');
  await expect(page.locator('.wbs-general')).toBeVisible();

  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await page.locator('.wbs-tab[aria-label="درخت پروژه"]').click();
  await expect(page.locator('.wbs-tree-mode-tab[aria-label="ثبت و ویرایش"]')).toHaveAttribute('aria-selected', 'true');

  await expect(page.locator('.wbs-tree-toggle>svg:not(.wbs-expand-shade)')).toHaveCount(1);
  await expect(page.locator('.wbs-root-add')).toHaveText('بسته کار');
  await expect(page.locator('.wbs-root-add svg')).toHaveCount(1);
  await expect(page.locator('#bottomNav')).toBeVisible();
  await expect(page.locator('#bottomPlanningBtn')).toBeVisible();
});

test('Planning and Execution keep separate view controls after background refreshes', async ({ page }) => {
  const tabs = page.locator('.wbs-home-root > .wbs-tabs > .wbs-tab');
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await expect(page.locator('.wbs-home-root')).toHaveAttribute('data-scope','planning');
  await page.evaluate(() => window.KarhaApp.modules.get('planning').mount({projectId:'e2e-wbs-home'}));
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('.wbs-tab[aria-label="نمودار گانت"]')).toHaveAttribute('aria-selected','true');
  await expect(page.locator('.wbs-tab[aria-label="کارها"]')).toHaveCount(0);
  await page.locator('.wbs-gantt-order-toggle').click();
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('.wbs-tab[aria-label="نمودار گانت"]')).toHaveAttribute('aria-selected','true');

  await page.locator('#bottomExecutionBtn').click();
  await expect(page.locator('.wbs-home-root')).toHaveAttribute('data-scope','execution');
  await expect(tabs).toHaveCount(3);
  await page.evaluate(() => window.KarhaLegacy.renderAll());
  await expect(tabs).toHaveCount(3);
  await page.locator('.wbs-tab[aria-label="خرده‌کارها"]').click();
  await expect(page.getByRole('button',{name:'افزودن خرده‌کار'})).toBeVisible();
  await page.locator('.wbs-tab[aria-label="خریدها"]').click();
  await expect(page.locator('.wbs-tab[aria-label="خریدها"]')).toHaveAttribute('aria-selected','true');

  await page.locator('#bottomPlanningBtn').click();
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('.wbs-tab[aria-label="نمودار گانت"]')).toHaveAttribute('aria-selected','true');
  await page.evaluate(() => window.KarhaLegacy.renderAll());
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('.wbs-tab[aria-label="خریدها"]')).toHaveCount(0);
  await expect(page.locator('.wbs-tab[aria-label="خرده‌کارها"]')).toHaveCount(0);
});

async function showStageLevels(page,count){
  for(let i=0;i<count;i++){
    await page.getByRole('button',{name:'لول‌های WBS'}).click();
    const stage=page.locator('#wbsGanttLevelMenu .wbs-gantt-menu-row',{hasText:'مرحله'}).nth(i).locator('input');
    await expect(stage).not.toBeChecked();
    await stage.check();
  }
}

test('Timeline details survive initial render, timescale changes, and tree rerenders', async ({ page }) => {
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();

  await showStageLevels(page,3);
  const expandLevels=page.locator('.wbs-gantt-branch-filter .wbs-tree-toggle');
  await expect(expandLevels).toHaveAttribute('data-total-levels','2');
  const assertDetails = async expectedBars => {
    const activityBars = page.locator('.wbs-gantt-scale-foreign .wbs-gantt-bar:not(.is-milestone)');
    await expect(activityBars).toHaveCount(expectedBars);
    await expect(page.locator('.wbs-gantt-scale-foreign .wbs-gantt-bar.is-milestone')).toHaveCount(1);
    await expect(page.locator('.wbs-gantt-name.is-milestone')).toContainText('پایان پروژه');
    await expect(page.locator('.wbs-gantt-detail-title').filter({ hasText:/^فونداسیون$/ })).toBeVisible();
    await expect(page.locator('.wbs-gantt-detail-date', { hasText:'۶/۱' }).first()).toBeVisible();
    await expect(page.locator('.wbs-gantt-detail-date', { hasText:'۶/۸' }).first()).toBeVisible();
    const heights = await activityBars.evaluateAll(bars =>
      bars.map(bar => bar.getBoundingClientRect().height)
    );
    expect(heights).toEqual(Array(expectedBars).fill(13));
  };

  await assertDetails(1);
  const initialScale = await page.locator('.wbs-gantt').getAttribute('data-timescale-signature');
  await expect(page.locator('.wbs-timescale-toggle')).toHaveAttribute('aria-label', 'نمای هفتگی');
  await page.locator('.wbs-timescale-toggle').click();
  await expect(page.locator('.wbs-timescale-toggle')).toHaveAttribute('aria-label', 'نمای ماهانه');
  await expect.poll(() => page.locator('.wbs-gantt').getAttribute('data-timescale-signature'))
    .not.toBe(initialScale);
  await expect(page.locator('.wbs-gantt')).toHaveClass(/wbs-scale-month/);
  await assertDetails(1);

  await page.locator('.wbs-tree-toggle').click();
  await assertDetails(3);
  const dependency = page.locator('.wbs-gantt-dependency-link[data-source-id="w1"][data-target-id="w2"]');
  await expect(page.locator('.wbs-timeline-view-header .wbs-view-title')).toHaveCount(0);
  await expect(page.locator('.wbs-timeline-view-header .wbs-export-tool')).toBeVisible();
  await expect(page.locator('.wbs-dependency-toggle')).toHaveCount(0);
  await expect(dependency).toBeVisible();
  await page.getByRole('button', { name:'کانفیگور نمودار گانت' }).click();
  const floatOption = page.locator('.wbs-gantt-menu-row', { hasText:'شناوری' }).locator('input');
  const criticalOption = page.locator('.wbs-gantt-menu-row', { hasText:'مسیر بحرانی' }).locator('input');
  await expect(floatOption).toBeEnabled();
  await expect(criticalOption).toBeEnabled();
  await criticalOption.check();
  await expect(page.locator('.wbs-gantt-bar.is-cpm-critical')).toHaveCount(3);
  await page.getByRole('button', { name:'کانفیگور نمودار گانت' }).click();
  await expect(floatOption).toBeEnabled();
  const dependencyOption = page.locator('.wbs-gantt-menu-row', { hasText:'خطوط پیش‌نیاز' }).locator('input');
  await expect(dependencyOption).toBeChecked();
  await dependencyOption.uncheck();
  await expect(dependency).toBeHidden();
  await page.getByRole('button', { name:'کانفیگور نمودار گانت' }).click();
  await expect(dependencyOption).not.toBeChecked();
  await dependencyOption.check();
  await expect(dependency).toBeVisible();
  const dependencyArrow = page.locator('.wbs-gantt-dependency-arrow-segment[data-source-id="w1"][data-target-id="w2"]');
  const dependencyArrowLayer = page.locator('.wbs-gantt-dependency-arrow-layer');
  await expect(dependencyArrowLayer).toHaveCSS('display', 'block');
  await expect(dependencyArrow).toHaveCSS('visibility', 'visible');
  await expect(dependencyArrow).toHaveAttribute('marker-end', 'url(#wbs-gantt-critical-arrow)');
  await expect(dependencyArrow).toHaveClass(/is-critical/);
  const endpoints = await page.evaluate(() => {
    const path = document.querySelector('.wbs-gantt-dependency-link[data-source-id="w1"][data-target-id="w2"]');
    const source = document.querySelector('.wbs-gantt-line[data-dependency-entry-id="w1"] .wbs-gantt-bar');
    const target = document.querySelector('.wbs-gantt-line[data-dependency-entry-id="w2"] .wbs-gantt-bar');
    const matrix = path.getScreenCTM();
    const point = distance => { const value = path.getPointAtLength(distance); return new DOMPoint(value.x, value.y).matrixTransform(matrix); };
    const start = point(0); const finish = point(path.getTotalLength());
    const sourceRect = source.getBoundingClientRect(); const targetRect = target.getBoundingClientRect();
    return {
      start:{ x:start.x, y:start.y }, finish:{ x:finish.x, y:finish.y },
      sourceRect:{ right:sourceRect.right, top:sourceRect.top, height:sourceRect.height },
      targetRect:{ right:targetRect.right, top:targetRect.top, height:targetRect.height },
    };
  });
  expect(Math.abs(endpoints.start.x - endpoints.sourceRect.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(endpoints.start.y - (endpoints.sourceRect.top + endpoints.sourceRect.height / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(endpoints.finish.x - endpoints.targetRect.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(endpoints.finish.y - (endpoints.targetRect.top + endpoints.targetRect.height / 2))).toBeLessThanOrEqual(1);
  const arrowDirection = await page.evaluate(() => {
    const path = document.querySelector('.wbs-gantt-dependency-arrow-segment[data-source-id="w1"][data-target-id="w2"]');
    const total = path.getTotalLength();
    const a = path.getPointAtLength(Math.max(0, total - 0.5));
    const b = path.getPointAtLength(total);
    return Math.sign(b.x - a.x);
  });
  expect(arrowDirection).toBe(1);
  await expect(page.locator('.wbs-gantt-detail-title', { hasText:'اجرای فونداسیون' })).toBeVisible();
  await expect(page.locator('.wbs-gantt-detail-actual').filter({ hasText:/^٪۱۰$/ })).toBeVisible();

  await expandLevels.click();
  await expect(expandLevels).toHaveAttribute('data-expanded-levels','2');
  await expandLevels.click();
  await expect(expandLevels).toHaveAttribute('data-expanded-levels','0');
  await expect(page.locator('.wbs-gantt-dependency-link')).toHaveCount(0);
  await expect(page.locator('.wbs-gantt-detail-title', { hasText:'اجرای فونداسیون' })).toHaveCount(0);
  await assertDetails(1);
});

for (const stageMode of ['none', 'single', 'multiple']) {
  test(`tree squares are absent in ${stageMode} categorization mode`, async ({ page }) => {
    await page.locator('.wbs-tree-toggle').click();
    for (const mode of ['ثبت و ویرایش', 'هزینه‌ها', 'درصد پیشرفت']) {
      await selectTreeMode(page, mode);
      await expect(page.locator('.wbs-row.is-stage').first()).toBeVisible();
      await expect(page.locator('.wbs-row.is-work').first()).toBeVisible();
      await expect(page.locator('.wbs-check')).toHaveCount(0);
    }
  });
}

test('Gantt comparison requires a baseline and keeps Expand accessible', async ({page})=>{
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  const toolbar=page.locator('.wbs-timeline-view-header');
  await showStageLevels(page,2);
  await expect(toolbar.locator('.wbs-gantt-baseline-compare')).toHaveCount(0);
  const config=toolbar.getByRole('button',{name:'کانفیگور نمودار گانت'});
  const compare=toolbar.getByRole('checkbox',{name:/^مقایسه با بیس‌لاین/});
  const expand=page.locator('.wbs-gantt-branch-filter .wbs-tree-toggle');
  const gantt=page.locator('.wbs-gantt');
  const baselineBars=gantt.locator('.wbs-gantt-baseline-bar');
  await expect(expand).toBeInViewport();
  const signature=await gantt.getAttribute('data-timescale-signature');
  await config.click();
  await expect(compare).toBeDisabled();
  await expect(compare).not.toBeChecked();
  await expect(toolbar.locator('.wbs-gantt-menu-row',{hasText:'نوار اجرای واقعی'})).toHaveCount(0);
  await config.click();
  await expect(gantt).toHaveAttribute('data-timescale-signature',signature);
  await expect(baselineBars).toHaveCount(0);

  await toolbar.getByRole('button',{name:'ثبت بیس‌لاین'}).click();
  await expect(baselineBars.first()).toBeVisible();
  await config.click();
  await expect(compare).toBeEnabled();
  await expect(compare).toHaveAccessibleName('مقایسه با بیس‌لاین ۱');
  await expect(compare).toBeChecked();
  await compare.click();
  await expect(baselineBars).toHaveCount(0);
  await config.click();
  await expect(compare).not.toBeChecked();
  await config.click();
  await expect(baselineBars).toHaveCount(0);
  await expect(expand).toHaveAttribute('data-total-levels','1');
  await expand.click();
  await expect(expand).toHaveAttribute('aria-pressed','true');
  await expect(gantt.locator('.wbs-gantt-line[data-dependency-entry-id="w2"]')).toBeVisible();
});

test('selecting several baseline versions draws newer ones above older ones', async ({page})=>{
  await page.locator('.wbs-tab[aria-label="نمودار گانت"]').click();
  await showStageLevels(page,1);
  const capture=page.getByRole('button',{name:'ثبت بیس‌لاین'});
  await capture.click();
  const gantt=page.locator('.wbs-gantt');
  await expect(gantt.locator('.wbs-gantt-baseline-bar[data-baseline-number="1"]').first()).toBeVisible();
  await capture.click();
  await page.getByRole('button',{name:'جایگزین',exact:true}).click();
  await expect(gantt.locator('.wbs-gantt-baseline-bar[data-baseline-number="2"]').first()).toBeVisible();
  await page.locator('.wbs-gantt-branch-filter').getByRole('button',{name:'بیس‌لاین‌ها'}).click();
  await page.getByLabel('بیس‌لاین ۱',{exact:true}).check();
  await page.locator('.wbs-sheet-save').click();
  const row=gantt.locator('.wbs-gantt-line').filter({has:page.locator('.wbs-gantt-baseline-bar[data-baseline-number="1"]')}).first();
  const older=row.locator('.wbs-gantt-baseline-bar[data-baseline-number="1"]');
  const newer=row.locator('.wbs-gantt-baseline-bar[data-baseline-number="2"]');
  await expect(older).toBeVisible();
  await expect(newer).toBeVisible();
  expect(Number(await older.getAttribute('y'))).toBeGreaterThan(Number(await newer.getAttribute('y')));
});
