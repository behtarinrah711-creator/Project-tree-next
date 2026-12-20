import {approvePurchaseQuote,pendingPurchaseQuoteApprovers,purchaseOrderApprovalRequired} from './purchaseOrder.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppDataStore } from '../../data/appDataStore.js';
import { createStandaloneWork, deleteStandaloneWork, updateStandaloneWork, workTaskApi } from './workTaskApi.js';
import { rollupProgress } from './estimate.js';
import { contractApi } from '../contractApi.js';

function installFixture(storage=null){
  const store = createAppDataStore({ storage });
  store.replaceSnapshot({ schemaVersion:8, activeTab:'p1', viewMode:'simple', starredOrder:[], projects:[{
    id:'p1',
    contacts:[{ id:'c1', name:'مهندس احمدی' },{id:'c2',name:'مهندس محمدی'}],
    activityTemplates:[{id:'a1',name:'آرماتوربندی'},{id:'a2',name:'قالب‌بندی'}],
    contracts:[],
    tasks:[{ id:'s1', kind:'stage', subtasks:[{
      id:'w1', kind:'work', text:'اجرای کابینت', progress:35, done:false, status:'in_progress', subtasks:[],
    }] }],
  }] });
  globalThis.KarhaAppData = store;
  return store;
}

function draft(overrides = {}){
  return {
    title:'نصب یونیت زمینی',
    type:'پیمانکار',
    scheduleStart:'1405/06/01',
    scheduleEnd:'1405/06/03',
    priority:'high',
    assigneeContactId:'c1',
    weight:1,
    ...overrides,
  };
}

test.afterEach(() => { delete globalThis.KarhaAppData; });

test('task API validates references and dates and persists a canonical Work reference', () => {
  installFixture();
  assert.equal(workTaskApi.create('p1', 'w1', draft({ assigneeContactId:'missing' })).code, 'assignee');
  assert.equal(workTaskApi.create('p1', 'w1', draft({ counterpartyContactId:'missing' })).code, 'counterparty');
  assert.equal(workTaskApi.create('p1', 'w1', draft({ activityId:'missing' })).code, 'activity');
  assert.equal(workTaskApi.create('p1', 'w1', draft({ scheduleEnd:'1405/05/30' })).code, 'dates');

  const created = workTaskApi.create('p1', 'w1', draft({ weight:undefined }), () => 100);
  assert.equal(created.ok, false);
  assert.equal(created.code, 'weight');

  const valid = workTaskApi.create('p1', 'w1', draft({ counterpartyContactId:'c1', activityId:'a1', hasLaborPayroll:true }), () => 100);
  assert.equal(valid.ok, true);
  assert.equal(valid.task.workId, 'w1');
  assert.equal(valid.task.assigneeContactId, 'c1');
  assert.equal(valid.task.counterpartyContactId, 'c1');
  assert.equal(valid.task.activityId, 'a1');
  assert.deepEqual(valid.task.activityIds, ['a1']);
  assert.equal(valid.task.hasLaborPayroll, true);
  assert.equal(typeof valid.task.weight, 'number');
});

test('contract toggle creates one system draft and contract edits sync activity back to the task',()=>{
  const store=installFixture();
  const created=workTaskApi.create('p1','w1',draft({counterpartyContactId:'c1',activityId:'a1',hasContract:true,contractApproverContactIds:['c1']}),()=>100);
  assert.equal(created.ok,true);
  let project=store.getSnapshot().projects[0];
  assert.equal(project.contracts.length,1);
  const draftContract=project.contracts[0];
  assert.equal(draftContract.status,'draft');
  assert.equal(draftContract.isDraft,true);
  assert.equal(draftContract.workTaskId,created.task.id);
  assert.equal(draftContract.activityId,'a1');
  assert.equal(draftContract.contractorId,'c1');

  assert.equal(contractApi.save('p1',{...draftContract,activityId:'a2',contractorId:'c2'}).ok,true);
  let synced=workTaskApi.get('p1','w1',created.task.id);
  assert.equal(synced.activityId,'a2');
  assert.equal(synced.counterpartyContactId,'c2');
  assert.equal(workTaskApi.update('p1','w1',created.task.id,{hasContract:false}).code,'contract_locked');

  assert.equal(contractApi.trash('p1',draftContract.id).ok,true);
  synced=workTaskApi.get('p1','w1',created.task.id);
  assert.equal(synced.hasContract,false);
});

test('completed contract without task reviewers is approved and cannot be deleted',()=>{
  const store=installFixture();
  const created=workTaskApi.create('p1','w1',draft({counterpartyContactId:'c1',activityId:'a1',hasContract:true}),()=>100);
  assert.equal(created.ok,true);
  const contract=store.getSnapshot().projects[0].contracts[0];
  const saved=contractApi.save('p1',contract);
  assert.equal(saved.ok,true);
  assert.equal(saved.contract.approvalStatus,'approved');
  assert.deepEqual(saved.contract.approvalContactIds,[]);
  assert.equal(contractApi.trash('p1',contract.id).code,'locked');
  assert.equal(workTaskApi.get('p1','w1',created.task.id).hasContract,true);
});

test('task weight edits and weighted completion drive Work completion', () => {
  const store = installFixture();
  const first = workTaskApi.create('p1', 'w1', draft({ title:'خرید', weight:2 }), () => 100).task;
  const second = workTaskApi.create('p1', 'w1', draft({ title:'پیمانکار', weight:1 }), () => 200).task;

  const edited = workTaskApi.update('p1', 'w1', second.id, { weight:3, type:'خدمات' }, () => 300);
  assert.equal(edited.ok, true);
  assert.equal(edited.task.weight, 3);
  assert.equal(edited.task.type, 'خدمات');

  workTaskApi.setCompleted('p1', 'w1', second.id, true, () => 400);
  let work = store.getSnapshot().projects[0].tasks[0].subtasks[0];
  assert.equal(work.progress, 60);
  assert.equal(work.done, false);
  assert.equal(rollupProgress(store.getSnapshot().projects[0].tasks), 60);

  workTaskApi.setCompleted('p1', 'w1', first.id, true, () => 500);
  work = store.getSnapshot().projects[0].tasks[0].subtasks[0];
  assert.equal(work.progress, 100);
  assert.equal(work.done, true);
  assert.equal(work.status, 'completed');
  assert.equal(rollupProgress(store.getSnapshot().projects[0].tasks), 100);
});

test('first and last Task transfer Work predecessors without orphaning the network', () => {
  const store = installFixture();
  const project = store.getSnapshot().projects[0];
  const work = project.tasks[0].subtasks[0];
  project.tasks[0].subtasks.unshift({ id:'w0', kind:'work', text:'پیش‌نیاز', subtasks:[] });
  work.predecessorIds = ['w0'];
  const created = workTaskApi.create('p1', 'w1', draft(), () => 100);
  assert.equal(created.ok, true);
  assert.deepEqual(created.task.predecessorIds, ['w0']);
  assert.deepEqual(workTaskApi.list('p1', 'w1').length, 1);
  let savedWork = store.getSnapshot().projects[0].tasks[0].subtasks.find(item => item.id === 'w1');
  assert.deepEqual(savedWork.predecessorIds, []);
  assert.equal(workTaskApi.remove('p1', 'w1', created.task.id, () => 200).ok, true);
  savedWork = store.getSnapshot().projects[0].tasks[0].subtasks.find(item => item.id === 'w1');
  assert.deepEqual(savedWork.predecessorIds, ['w0']);
  assert.equal(savedWork.workTasks.length, 1);
  assert.equal(savedWork.workTasks[0].trashed, true);
  assert.deepEqual(workTaskApi.list('p1', 'w1'), []);
});


test('Task reorder persists active order without reviving deleted Tasks', () => {
  const store = installFixture();
  const first = workTaskApi.create('p1', 'w1', draft({ title:'اول' }), () => 100).task;
  const second = workTaskApi.create('p1', 'w1', draft({ title:'دوم' }), () => 200).task;
  const third = workTaskApi.create('p1', 'w1', draft({ title:'سوم' }), () => 300).task;
  assert.equal(workTaskApi.remove('p1', 'w1', second.id, () => 400).ok, true);
  assert.equal(workTaskApi.reorder('p1', 'w1', [third.id, first.id], () => 500).ok, true);
  assert.deepEqual(workTaskApi.list('p1', 'w1').map(task => task.id), [third.id, first.id]);
  const raw = store.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks;
  assert.equal(raw.find(task => task.id === second.id).trashed, true);
});

test('title-only creation under a leaf stage preserves stage identity through execution', async () => {
  const { lineTotal } = await import('./normalize.js');
  const { collectPlannedWorks } = await import('./costline.js');
  const { collectShoppingItems } = await import('./shoppingDomain.js');
  const { TodayRepository } = await import('../../data/todayRepository.js');
  const store=installFixture();
  store.getSnapshot().projects[0].tasks[0].subtasks[0].kind='stage';
  const created=workTaskApi.create('p1','w1',draft({type:'',assigneeContactId:'',priority:'normal',scheduleStart:'',scheduleEnd:''}),()=>100);
  assert.equal(created.ok,true);
  assert.equal(created.task.type,'');
  const edit=workTaskApi.update('p1','w1',created.task.id,{type:'خرید',amount:1500,scheduleStart:'1405/06/01',scheduleEnd:'1405/06/03'});
  assert.equal(edit.ok,true);
  const project=()=>store.getSnapshot().projects[0];
  const stage=()=>project().tasks[0].subtasks[0];
  assert.equal(stage().kind,'stage');
  const { normalizeItem } = await import('./normalize.js');
  assert.equal(normalizeItem(stage()).workTasks[0].id,created.task.id);
  const { wbsApi } = await import('./wbsApi.js');
  assert.ok(wbsApi.updateItem('p1','w1',{text:'مرحله ویرایش‌شده',progressWeight:2}));
  assert.equal(stage().workTasks[0].id,created.task.id);
  assert.equal(lineTotal(stage()),1500);
  assert.equal(collectPlannedWorks(project().tasks)[0].amount,1500);
  assert.equal(collectShoppingItems(project())[0].entity.id,created.task.id);
  assert.ok(new TodayRepository().update('p1',{kind:'task',workId:'w1',id:created.task.id},task=>({...task,description:'updated'})));
  assert.equal(workTaskApi.get('p1','w1',created.task.id).description,'updated');
  workTaskApi.setCompleted('p1','w1',created.task.id,true);
  assert.equal(rollupProgress(project().tasks),100);
  assert.equal(stage().kind,'stage');
});

test('contract reviewers persist from the task and every assigned reviewer must approve',()=>{
 const store=installFixture();
 assert.equal(workTaskApi.create('p1','w1',draft({hasContract:true,contractApproverContactIds:['missing']})).code,'approver');
 const created=workTaskApi.create('p1','w1',draft({hasContract:true,contractApproverContactIds:['c1','c2','c1']}));
 assert.deepEqual(created.task.contractApproverContactIds,['c1','c2']);
 let c=store.getSnapshot().projects[0].contracts[0];
 assert.deepEqual(c.contractApproverContactIds,['c1','c2']);
 assert.equal(contractApi.save('p1',{...c,status:'final',isDraft:false}).ok,true);
 const actor={id:'a',contactId:'c1'};
 let result=contractApi.review('p1',c.id,'submit',actor,{approverIds:['c1']});
 assert.equal(result.ok,true);
 assert.deepEqual(result.contract.approvalContactIds,['c1','c2']);
 assert.equal(workTaskApi.update('p1','w1',created.task.id,{contractApproverContactIds:['c1']}).code,'contract_locked');
 assert.equal(contractApi.review('p1',c.id,'approve',actor).contract.approvalStatus,'pending');
 assert.equal(contractApi.review('p1',c.id,'approve',{id:'b',contactId:'c2'}).contract.approvalStatus,'approved');
});

test('work task independently persists a template and clones it into its system contract',()=>{
  const store=installFixture();
  const project=store.getSnapshot().projects[0];
  project.contractTemplates=[
    {id:'foundation',title:'قرارداد فونداسیون',items:[{id:'s',text:'فونداسیون',children:[{id:'c',text:'بند'}]}]},
    {id:'wall',title:'قرارداد دیوار برشی',items:[{id:'w',text:'دیوار برشی'}]},
    {id:'deleted',title:'حذف شده',trashed:true},
  ];
  assert.equal(workTaskApi.create('p1','w1',draft({hasContract:true,contractTemplateId:'missing'})).code,'contract_template');
  assert.equal(workTaskApi.create('p1','w1',draft({hasContract:true,contractTemplateId:'deleted'})).code,'contract_template');
  const created=workTaskApi.create('p1','w1',draft({hasContract:true,activityId:'a1',contractTemplateId:'foundation'}));
  assert.equal(created.ok,true);
  assert.equal(created.task.contractTemplateId,'foundation');
  const contract=()=>store.getSnapshot().projects[0].contracts.find(c=>c.workTaskId===created.task.id);
  assert.equal(contract().templateId,'foundation');
  assert.equal(contract().title,'قرارداد فونداسیون');
  assert.equal(contract().items[0].text,'فونداسیون');
  assert.notEqual(contract().items[0].id,'s');
  contract().items[0].children[0].text='ویرایش اختصاصی';
  assert.equal(workTaskApi.update('p1','w1',created.task.id,{activityId:'a2'}).ok,true);
  assert.equal(contract().templateId,'foundation');
  assert.equal(contract().items[0].children[0].text,'ویرایش اختصاصی');
  assert.equal(workTaskApi.update('p1','w1',created.task.id,{contractTemplateId:'wall'}).ok,true);
  assert.equal(contract().activityId,'a2');
  assert.equal(contract().templateId,'wall');
  assert.equal(contract().items[0].text,'دیوار برشی');
  assert.equal(contractApi.save('p1',{...contract(),templateId:'foundation',items:[{text:'نهایی'}]}).ok,true);
  assert.equal(workTaskApi.get('p1','w1',created.task.id).contractTemplateId,'foundation');
  assert.equal(workTaskApi.update('p1','w1',created.task.id,{contractTemplateId:'wall'}).code,'contract_locked');
  assert.equal(contract().items[0].text,'نهایی');
});

test('template edits affect new work contracts while existing drafts keep their snapshots',()=>{
  const store=installFixture();
  const project=store.getSnapshot().projects[0];
  project.contractTemplates=[{id:'tpl',title:'عنوان قدیمی',items:[{text:'بند قدیمی'}]}];
  const first=workTaskApi.create('p1','w1',draft({hasContract:true,contractTemplateId:'tpl'}));
  const firstContract=()=>store.getSnapshot().projects[0].contracts.find(c=>c.workTaskId===first.task.id);
  project.contractTemplates[0]={id:'tpl',title:'عنوان جدید',items:[{text:'بند جدید'}]};
  workTaskApi.update('p1','w1',first.task.id,{title:'ویرایش کار'});
  assert.equal(firstContract().title,'عنوان قدیمی');
  assert.equal(firstContract().items[0].text,'بند قدیمی');
  firstContract().items=[];
  workTaskApi.update('p1','w1',first.task.id,{title:'ویرایش دوباره'});
  assert.deepEqual(firstContract().items,[]);
  const second=workTaskApi.create('p1','w1',draft({hasContract:true,contractTemplateId:'tpl'}));
  const next=store.getSnapshot().projects[0].contracts.find(c=>c.workTaskId===second.task.id);
  assert.equal(next.title,'عنوان جدید');
  assert.equal(next.items[0].text,'بند جدید');
});

test('invited contract editor can save a linked draft without changing the read-only project tree', t=>{
  const store=installFixture();
  const created=workTaskApi.create('p1','w1',draft({activityId:'a1',hasContract:true}),()=>100);
  assert.equal(created.ok,true);
  const project=store.getSnapshot().projects[0];
  const [linked]=project.contracts;
  const before=structuredClone(project.tasks);
  const oldWindow=globalThis.window;
  t.after(()=>{globalThis.window=oldWindow;});
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:{role:'member',permissions:{modules:{contracts:'create','planning:tree':'view'}}}}};
  assert.equal(contractApi.saveDraft('p1',{...linked,activityId:'a2'}).ok,true);
  assert.equal(contractApi.get('p1',linked.id).activityId,'a2');
  assert.deepEqual(store.getSnapshot().projects[0].tasks,before);
});

test('odd-job creation, edit and deletion preserve ordered history on the saved record',t=>{
  const store=installFixture();
  const oldWindow=globalThis.window;
  t.after(()=>{globalThis.window=oldWindow;});
  const access={role:'member',permissions:{modules:{'execution:today':'create'}}};
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:access}};
  const job={id:'oddjob-test',title:'تعمیر دستگاه',oddJobType:'سایر',priority:'high',amount:0};
  assert.equal(createStandaloneWork('p1',job,()=>10).ok,true);
  assert.equal(updateStandaloneWork('p1',{...job,title:'تعمیر دستگاه کارگاه'},()=>20).ok,true);
  assert.equal(deleteStandaloneWork('p1',job.id,()=>30).code,'forbidden');
  access.permissions.modules['execution:today']='full';
  assert.equal(deleteStandaloneWork('p1',job.id,()=>30).ok,true);
  const saved=store.getSnapshot().projects[0].standaloneWorks[0];
  assert.equal(saved.trashed,true);
  assert.deepEqual(saved.executionHistory.map(({type,at})=>[type,at]),
    [['odd_job_created',10],['odd_job_edited',20],['odd_job_deleted',30]]);
});

test('work form saves record old and new values and history survives soft deletion',()=>{
  const store=installFixture();
  const created=workTaskApi.create('p1','w1',draft(),()=>100);
  const {id}=created.task;
  const saved=workTaskApi.update('p1','w1',id,{scheduleEnd:'1405/06/05',assigneeContactIds:['c2'],assigneeContactId:'c2'},()=>200,{fromForm:true});
  assert.equal(saved.ok,true);
  assert.equal(saved.task.formHistory.length,1);
  assert.match(saved.task.formHistory[0].reason,/1405\/06\/03.*1405\/06\/05/);
  assert.match(saved.task.formHistory[0].reason,/مهندس احمدی.*مهندس محمدی/);
  assert.equal(workTaskApi.remove('p1','w1',id,()=>300).ok,true);
  const record=store.getSnapshot().projects[0].tasks[0].subtasks[0].workTasks.find(task=>task.id===id);
  assert.equal(record.trashed,true);
  assert.deepEqual(record.formHistory.map(event=>event.action),['work_form_saved','work_form_deleted']);
});

test('purchase lines keep their identities through edits and reject incomplete quantities', ()=>{
  installFixture();
  const line={id:'line-1',name:' کابل ',unit:' متر ',quantity:2.375,specification:' مسی '};
  const purchase=draft({type:'خرید',purchaseItems:[line]});
  assert.equal(workTaskApi.create('p1','w1',{...purchase,purchaseItems:[{...line,quantity:0}]}).code,'purchase_items');
  assert.equal(workTaskApi.create('p1','w1',{...purchase,purchaseItems:[line,line]}).code,'purchase_items');
  const created=workTaskApi.create('p1','w1',purchase);
  assert.equal(created.ok,true);
  const id=created.task.id;
  assert.deepEqual(workTaskApi.get('p1','w1',id).purchaseItems,[
    {id:'line-1',name:'کابل',unit:'متر',quantity:2.375,specification:'مسی'},
  ]);
  assert.equal(workTaskApi.update('p1','w1',id,{purchaseItems:[{...line,unit:''}]}).code,'purchase_items');
  assert.equal(workTaskApi.update('p1','w1',id,{purchaseItems:[{...line,quantity:3.5}]}).ok,true);
  assert.equal(workTaskApi.get('p1','w1',id).purchaseItems[0].id,'line-1');
  assert.equal(workTaskApi.get('p1','w1',id).purchaseItems[0].quantity,3.5);
  assert.equal(workTaskApi.update('p1','w1',id,{purchaseItems:[]}).ok,true);
  assert.deepEqual(workTaskApi.get('p1','w1',id).purchaseItems,[]);
});

test('purchase order reuses item IDs and requires a saved quote only when configured',()=>{
  installFixture();
  const purchaseItems=[{id:'line-1',name:'کابل',quantity:100,unit:'متر'}];
  const created=workTaskApi.create('p1','w1',draft({type:'خرید',counterpartyContactId:'c1',hasPreInvoice:true,executionApproverContactIds:['c1'],purchaseItems}));
  assert.equal(created.ok,true);
  const id=created.task.id;
  const purchaseOrder={supplierId:'c1',deliveryDate:'1405/06/04',lines:[{itemId:'line-1',quantity:80,unitPrice:1000}]};
  const save=patch=>workTaskApi.update('p1','w1',id,patch);
  assert.equal(save({purchaseOrder}).code,'purchase_quote_required');
  const file={id:'file-1',recordId:id,projectId:'p1',category:'purchase-quotes',mime:'application/pdf'};
  const purchaseQuote={supplierId:'c1',number:'1',date:'1405/06/02',amount:80000,files:[file]};
  assert.equal(save({purchaseQuote:{...purchaseQuote,files:[{...file,projectId:'other'}]},purchaseOrder}).code,'purchase_quote');
  assert.equal(save({purchaseQuote,purchaseOrder:{...purchaseOrder,lines:[{itemId:'missing',quantity:80}]}}).code,'purchase_order');
  assert.equal(save({purchaseQuote,purchaseOrder}).code,'purchase_quote_approval_required');
  assert.equal(save({purchaseQuote}).ok,true);
  const pending=workTaskApi.get('p1','w1',id);
  assert.deepEqual(pendingPurchaseQuoteApprovers(pending),['c1']);
  assert.equal(approvePurchaseQuote(pending,{contactId:'c2'},100),null);
  const approved=approvePurchaseQuote(pending,{contactId:'c1'},100);
  assert.equal(purchaseOrderApprovalRequired({...approved,purchaseOrder}),false);
  assert.equal(purchaseOrderApprovalRequired({...approved,purchaseQuote:{...purchaseQuote,amount:90000},purchaseOrder}),true);
  assert.equal(workTaskApi.get('p1','w1',id).purchaseItems[0].quantity,100);
  assert.equal(save({hasPreInvoice:false,purchaseQuote:null,purchaseOrder}).ok,true);
});

test('contractor conversion keeps the existing schedule, predecessor lag, identity and reviewers',()=>{
  const data=new Map();
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
  installFixture(storage);
  const prior=workTaskApi.create('p1','w1',draft(),()=>100).task;
  const source=workTaskApi.create('p1','w1',draft({title:'سفارش شیشه‌ها',
    scheduleMode:'auto',scheduleDuration:3,scheduleStart:'1405/06/06',scheduleEnd:'1405/06/08',
    predecessorIds:[prior.id],dependencies:[{predecessorId:prior.id,type:'FS',lagDays:2}],
    executionApproverContactIds:['c2']}),()=>200).task;
  const before=workTaskApi.get('p1','w1',source.id);
  const result=workTaskApi.update('p1','w1',source.id,{
    type:'خرید',purchaseRecord:{review:true},executionApproverContactIds:['c2'],hasPreInvoice:false,
    scheduleMode:'manual',scheduleStart:'',scheduleEnd:'',scheduleDuration:0,predecessorIds:[],dependencies:[]
  },()=>300,{fromForm:true,forceSchedule:true});
  assert.equal(result.ok,true,result.code);
  const restored=createAppDataStore({storage});
  restored.loadFromStorage();
  globalThis.KarhaAppData=restored;
  const after=workTaskApi.get('p1','w1',source.id);
  assert.equal(after.type,'خرید');
  assert.equal(after.formHistory.length,1);
  assert.deepEqual(after.formHistory[0].typeChange,{from:'پیمانکار',to:'خرید'});
  assert.match(after.formHistory[0].reason,/نوع کار از «پیمانکار» به «خرید» تغییر کرد/);
  assert.equal(after.formHistory[0].at,300);
  assert.equal(after.approvalContactId,'c2');
  for(const key of ['id','scheduleMode','scheduleDuration','scheduleStart','scheduleEnd','predecessorIds','dependencies'])
    assert.deepEqual(after[key],before[key],key);
  assert.equal(workTaskApi.list('p1','w1').length,2);
});
