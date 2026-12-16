import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppDataStore } from '../../data/appDataStore.js';
import { todayApi } from './todayApi.js';
import { tehranTodayJalali } from './todayDomain.js';

function install(hasApprover=true){
  const store=createAppDataStore({storage:null});
  store.replaceSnapshot({schemaVersion:8,activeTab:'p1',viewMode:'simple',starredOrder:[],projects:[{id:'p1',contacts:[{id:'a'},{id:'b'}],tasks:[{id:'w1',kind:'work',text:'کار',type:'اجرا',scheduleStart:'1405/06/01',scheduleEnd:'1405/06/20',progress:0,workTasks:[{id:'t1',workId:'w1',title:'تسک',type:'اجرا',priority:'normal',weight:1,approvalContactId:hasApprover?'a':'',scheduleStart:'1405/06/01',scheduleEnd:'1405/06/20'}]}]}]});
  globalThis.KarhaAppData=store; return store;
}
const ref={kind:'task',id:'t1',workId:'w1'};
const entity=store=>store.getSnapshot().projects[0].tasks[0].workTasks[0];
test.afterEach(()=>{delete globalThis.KarhaAppData;});

test('one report per Tehran day is edited in place and a later day creates a new report',()=>{
  const store=install(); const a={id:'a',name:'الف'},b={id:'b',name:'ب'};
  const firstDay=Date.parse('2026-11-09T20:29:58Z');
  const nextDay=Date.parse('2026-11-09T20:30:00Z');
  todayApi.saveReport('p1',ref,'گزارش اول',a,()=>firstDay,30);
  todayApi.saveReport('p1',ref,'گزارش ویرایش‌شده',b,()=>firstDay+1000,40);
  assert.equal(entity(store).executionReports.length,1);
  assert.equal(entity(store).executionReports[0].updatedAt,firstDay+1000);
  assert.equal(entity(store).executionReports[0].updatedBy.id,'b');
  assert.equal(entity(store).executionReports[0].progress,40);
  assert.equal(entity(store).executionHistory.at(-1).type,'report_edited');
  todayApi.saveReport('p1',ref,'گزارش روز بعد',a,()=>nextDay,55);
  assert.equal(entity(store).executionReports.length,2);
  assert.deepEqual(entity(store).executionReports.map(report=>report.reportDay),['1405/08/18','1405/08/19']);
  assert.equal(entity(store).executionReports[0].description,'گزارش ویرایش‌شده');
  assert.equal(entity(store).executionHistory.at(-1).type,'report_created');
});

test('report progress is persisted and capped at one hundred percent',()=>{
  const store=install(); const actor={id:'a',name:'الف'};
  todayApi.saveReport('p1',ref,'گزارش پیشرفت',actor,()=>100,72);
  assert.equal(entity(store).progress,72);
  todayApi.saveReport('p1',ref,'گزارش تکمیل',actor,()=>200,140);
  assert.equal(entity(store).progress,100);
});

test('rejecting a submitted 100% task preserves progress for resubmission',()=>{
  const store=install(),actor={id:'a',contactId:'a',name:'الف'};
  entity(store).assigneeContactId='a';
  assert.equal(todayApi.setProgress('p1',ref,100,actor).ok,true);
  assert.equal(entity(store).completionState,'pending_approval');
  assert.equal(todayApi.reject('p1',ref,'نیاز به اصلاح',actor).ok,true);
  assert.equal(entity(store).progress,100);
  assert.equal(entity(store).completed,false);
  assert.equal(entity(store).completionState,'incomplete');
  assert.equal(todayApi.setProgress('p1',ref,100,actor).ok,true);
  assert.equal(entity(store).completionState,'pending_approval');
});

test('completion waits for approval; rejection is typed and returns actionable',()=>{
  const store=install(),actor={id:'a',name:'الف'};
  todayApi.markComplete('p1',ref,actor,()=>50);
  assert.equal(entity(store).completionState,'incomplete');
  todayApi.start('p1',ref,actor,()=>80);
  todayApi.markComplete('p1',ref,actor,()=>100);
  assert.equal(entity(store).completionState,'pending_approval');
  assert.equal(entity(store).completed,false);
  assert.equal(todayApi.reject('p1',ref,'کوتاه',actor,()=>200).ok,true);
  assert.equal(entity(store).executionComments.at(-1).type,'approval_rejected');
  assert.equal(entity(store).executionHistory.at(-1).type,'returned_to_active');
  todayApi.start('p1',ref,actor,()=>280);
  todayApi.markComplete('p1',ref,actor,()=>300);
  todayApi.approve('p1',ref,actor,()=>400);
  assert.equal(entity(store).completionState,'approved');
  assert.equal(entity(store).completed,true);
  assert.equal(entity(store).completionSubmittedAt,300);
  assert.equal(entity(store).completedAt,400);
  assert.equal(entity(store).actualFinishDay,tehranTodayJalali(new Date(400)));
  assert.equal(entity(store).approvedAt,400);
  assert.equal(store.getSnapshot().projects[0].tasks[0].progress,100);
});

test('completion closes immediately when no approver is selected',()=>{
  const store=install(false),actor={id:'a',name:'الف'};
  todayApi.start('p1',ref,actor,()=>80);
  todayApi.markComplete('p1',ref,actor,()=>100);
  assert.equal(entity(store).completionState,'approved');
  assert.equal(entity(store).completed,true);
  assert.equal(entity(store).executionHistory.at(-1).type,'completed_without_approval');
});

test('cancel start clears the start and records history without touching pending approval',()=>{
  const store=install(),actor={id:'a',name:'الف'};
  assert.equal(todayApi.cancelStart('p1',ref,actor,()=>10).code,'not_started');
  todayApi.start('p1',ref,actor,()=>20);
  assert.equal(todayApi.cancelStart('p1',ref,actor,()=>30).ok,true);
  assert.equal(entity(store).actualStart,null);
  assert.equal(entity(store).executionHistory.at(-1).type,'start_cancelled');
  todayApi.start('p1',ref,actor,()=>40);
  todayApi.markComplete('p1',ref,actor,()=>50);
  assert.equal(todayApi.cancelStart('p1',ref,actor,()=>60).code,'locked');
  assert.ok(entity(store).actualStart);
});

test('responsible person can withdraw a pending check back to the previous tab',()=>{
  const store=install(),owner={id:'a',name:'الف'},other={id:'b',name:'ب'};
  todayApi.start('p1',ref,owner,()=>20);
  todayApi.markComplete('p1',ref,owner,()=>30);
  assert.equal(entity(store).completionSubmittedBy.id,'a');
  assert.equal(todayApi.withdrawCompletion('p1',ref,other,()=>40).code,'not_submitter');
  assert.equal(entity(store).completionState,'pending_approval');
  assert.equal(todayApi.withdrawCompletion('p1',ref,owner,()=>50).ok,true);
  assert.equal(entity(store).completionState,'incomplete');
  assert.equal(entity(store).returnedToTodayOn,null);
  assert.ok(entity(store).actualStart);
  assert.equal(entity(store).executionHistory.at(-2).type,'completion_withdrawn');
  assert.equal(entity(store).executionHistory.at(-1).type,'returned_to_previous');
});

test('approved task reaches 100 percent and cancellation returns it to its active list',()=>{
  const store=install(),actor={id:'a',name:'الف'};
  todayApi.start('p1',ref,actor,()=>20);
  todayApi.markComplete('p1',ref,actor,()=>30);
  todayApi.approve('p1',ref,actor,()=>40);
  assert.equal(entity(store).progress,100);
  assert.equal(entity(store).completionState,'approved');
  assert.equal(todayApi.cancelApproval('p1',ref,actor,()=>50).ok,true);
  assert.equal(entity(store).progress,0);
  assert.equal(entity(store).completionState,'incomplete');
  assert.equal(entity(store).completed,false);
  assert.equal(entity(store).approvedAt,null);
  assert.equal(entity(store).executionHistory.at(-2).type,'approval_cancelled');
  assert.equal(entity(store).executionHistory.at(-1).type,'returned_to_active');
});

test('an assigned user with execution view access cannot start, report, or approve a task',()=>{
  const store=install();
  const previous=globalThis.window;
  const actor={id:'a',contactId:'a',name:'الف'};
  entity(store).assigneeContactId='a';
  const original=structuredClone(entity(store));
  const modules={'execution:today':'view','execution:shopping':'full','planning:tree':'full'};
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:{role:'invite',permissions:{modules}}}};
  try{
    assert.equal(todayApi.start('p1',ref,actor).code,'forbidden');
    assert.equal(todayApi.saveReport('p1',ref,'گزارش اجرا',actor).code,'forbidden');
    assert.equal(todayApi.approve('p1',ref,actor).code,'forbidden');
    assert.deepEqual(entity(store),original);
    modules['execution:today']='create';
    assert.equal(todayApi.start('p1',ref,actor).ok,true);
  }finally{globalThis.window=previous;}
});

test('start delay is recorded only for due, unstarted work by its assignee with execution write access',()=>{
  const store=install();
  store.getSnapshot().projects[0].tasks[0].workTasks[0].assigneeContactId='a';
  const actor={id:'member',contactId:'a',name:'مسئول'};
  const at=Date.parse('2026-11-09T20:30:00Z');
  const record=(reason='تأمین نشدن مصالح',note='',who=actor,clock=()=>at)=>
    todayApi.recordStartDelay('p1',ref,reason,note,who,clock);
  assert.equal(record('تغییر نقشه','',actor,()=>Date.parse('2026-07-01T09:00:00Z')).code,'not_due_or_started');
  assert.equal(record('سایر').code,'invalid_reason');
  assert.equal(record('تغییر نقشه','',{...actor,contactId:'b'}).code,'forbidden');
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:{role:'member',permissions:{modules:{'execution:today':'view','reports:reports':'full'}}}}};
  try{
    assert.equal(record().code,'forbidden');
  }finally{
    delete globalThis.window;
  }
  assert.equal(record('سایر','  تأیید نمونه در انتظار است  ').ok,true);
  const delay=entity(store).executionHistory.at(-1);
  assert.equal(delay.type,'start_delayed');
  assert.equal(delay.day,'1405/08/19');
  assert.equal(delay.description,'تأیید نمونه در انتظار است');
  assert.equal(delay.actor.contactId,'a');
  assert.ok(!entity(store).actualStart);
  assert.equal(todayApi.start('p1',ref,actor,()=>at+1000).ok,true);
  assert.equal(record().code,'not_due_or_started');
  assert.ok(entity(store).executionHistory.some(entry=>entry.id===delay.id));
});

test('saving a report at 100 percent records its photos and submits once for the assigned reviewer',()=>{
  const store=install();
  entity(store).assigneeContactId='a';
  const actor={id:'member',contactId:'a',name:'مسئول'};
  const clock=()=>Date.parse('2026-11-10T10:00:00Z');
  const files=[{id:'photo',category:'reports',recordId:'t1'}];
  const save=progress=>todayApi.saveReport('p1',ref,'گزارش اجرا',actor,clock,progress,{files,completeAt100:true});
  assert.equal(save(90).entity.workflowStatus,'in_progress');
  assert.equal(save(100).entity.completionState,'pending_approval');
  assert.equal(entity(store).progress,100);
  assert.equal(entity(store).executionReports.length,1);
  assert.deepEqual(entity(store).executionReports[0].photos,files);
  assert.equal(entity(store).executionHistory.at(-1).type,'sent_for_approval');
  assert.equal(save(100).code,'locked');
  assert.equal(entity(store).executionHistory.filter(event=>event.type==='sent_for_approval').length,1);
});

test('saving at 100 percent completes work directly when there is no reviewer',()=>{
  const store=install(false);
  entity(store).assigneeContactId='a';
  const actor={id:'member',contactId:'a'};
  const result=todayApi.saveReport('p1',ref,'پایان اجرا',actor,()=>500,100,{completeAt100:true});
  assert.equal(result.entity.completionState,'approved');
  assert.equal(entity(store).executionReports.length,1);
  assert.equal(entity(store).executionHistory.at(-1).type,'completed_without_approval');
});

test('daily status requires a reason when inactive and records same-day changes independently of reports',()=>{
  const store=install();
  const snapshot=store.getSnapshot();
  snapshot.projects[0].tasks[0].workTasks[0].assigneeContactId='a';
  store.replaceSnapshot(snapshot);
  const actor={id:'a',contactId:'a'};
  const now=()=>Date.parse('2026-11-09T20:29:58Z');
  assert.equal(todayApi.setDailyStatus('p1',ref,'inactive','',null,actor,now).ok,false);
  assert.equal(todayApi.setDailyStatus('p1',ref,'inactive','funding','',actor,now).ok,true);
  assert.equal(todayApi.setDailyStatus('p1',ref,'active',null,null,actor,now).ok,true);
  assert.deepEqual(entity(store).executionHistory.map(({day,status,reasonId})=>[day,status,reasonId]),[
    ['1405/08/18','inactive','funding'],['1405/08/18','active',undefined],
  ]);
  assert.equal((entity(store).executionReports||[]).length,0);
});

test('an open stop can be repaired after moving the work dates and resumed without blocking the next report',()=>{
  const store=install(false);
  const actor={id:'a',contactId:'a',name:'الف'};
  const now=Date.parse('2026-11-27T12:00:00Z');
  const day=tehranTodayJalali(new Date(now));
  const snapshot=store.getSnapshot();
  const task=entity(store);
  Object.assign(task,{assigneeContactId:'a',scheduleStart:'1405/10/01',scheduleEnd:'1405/10/05',executionHistory:[{
    id:'stop',type:'planned_pause',day:'1405/09/03',resumeOn:'1405/09/24',resumeMode:'auto',
    resumePredecessorId:'missing',multiday:true,reason:'آماده نبودن پیش‌نیاز',description:'شرح توقف',
  }]});
  store.replaceSnapshot(snapshot);
  const old=entity(store).executionHistory[0];
  assert.equal(todayApi.saveInterruption('p1',ref,{id:'stop',resume:true},actor,()=>now).reason,'missing');
  const edited=todayApi.saveInterruption('p1',ref,{...old,resumeOn:day,resumeMode:'manual',resumePredecessorId:''},actor,()=>now);
  assert.equal(edited.ok,true);
  assert.equal(todayApi.saveReport('p1',ref,'گزارش اجرا در کارگاه',actor,()=>now).code,'interruption_exists');
  assert.equal(todayApi.saveInterruption('p1',ref,{id:'stop',resume:true},actor,()=>now).ok,true);
  assert.equal(todayApi.saveReport('p1',ref,'گزارش اجرا در کارگاه',actor,()=>now).ok,true);
  assert.equal(entity(store).executionHistory.find(entry=>entry.id==='stop').resumedOn,day);
});

test('purchase progress can be saved before and after scheduled dates despite a work stop',()=>{
  const store=install();
  const purchase=entity(store);
  Object.assign(purchase,{type:'خرید',assigneeContactId:'a',executionHistory:[{
    id:'stop',type:'execution_obstacle',multiday:true,day:'1405/05/01',
  }]});
  const save=(contactId,date,progress)=>todayApi.saveReport('p1',ref,'گزارش خرید',{id:contactId,contactId},
    ()=>Date.parse(date),progress,{completeAt100:true});
  assert.equal(save('b','2026-08-17T10:00:00Z',20).code,'forbidden');
  assert.equal(save('a','2026-08-17T10:00:00Z',20).entity.progress,20);
  assert.equal(save('a','2026-09-20T10:00:00Z',100).entity.completionState,'pending_approval');
  assert.equal(entity(store).executionReports.length,2);
  assert.equal(save('a','2026-09-21T10:00:00Z',100).code,'locked');
});

test('a report can target a future date while its audit records actual save time',()=>{
  const store=install();
  const at=Date.parse('2026-11-09T20:30:00Z');
  const actor={id:'a',contactId:'a'};
  const day='1405/09/20';
  assert.equal(todayApi.saveReport('p1',ref,'گزارش آینده',actor,()=>at,30,{day}).ok,true);
  const saved=entity(store);
  assert.equal(saved.executionReports[0].reportDay,day);
  assert.equal(saved.executionReports[0].createdAt,at);
  assert.equal(saved.executionHistory.at(-1).at,at);
  assert.equal(todayApi.saveReport('p1',ref,'گزارش نامعتبر',actor,()=>at,30,{day:'1405/09/31'}).code,'invalid_date');
});

test('reports do not start execution and the assigned person explicitly confirms a valid start day',()=>{
  const store=install();
  entity(store).assigneeContactId='a';
  const actor={id:'a',contactId:'a'};
  const now=()=>Date.parse('2026-12-11T11:00:00Z');
  assert.equal(todayApi.saveReport('p1',ref,'پله هنوز آماده نیست',actor,now,0,{day:'1405/08/28'}).ok,true);
  assert.equal(todayApi.saveReport('p1',ref,'یادداشت آینده',actor,now,100,{day:'1405/09/25',completeAt100:true}).ok,true);
  assert.equal(entity(store).actualStart??null,null);
  assert.equal(entity(store).progress,0);
  assert.equal(entity(store).executionReports[1].noteOnly,true);
  assert.equal(todayApi.start('p1',ref,actor,now,'1405/09/25').code,'invalid_date');
  assert.equal(todayApi.start('p1',ref,{id:'b',contactId:'b'},now,'1405/09/18').code,'forbidden');
  assert.equal(todayApi.start('p1',ref,actor,now,'1405/09/18').ok,true);
  assert.equal(entity(store).actualStart,'1405/09/18');
  assert.equal(entity(store).executionHistory.at(-1).type,'started');
  assert.equal(entity(store).executionReports.length,2);
});

test('project report managers can record and correct others’ reports without assuming their identity',()=>{
  const store=install();
  const previous=globalThis.window;
  const clock=()=>Date.parse('2026-12-11T11:00:00Z');
  const owner={id:'owner',contactId:'owner',name:'مالک'};
  const assignee={id:'a',contactId:'a',name:'مسئول'};
  const day='1405/09/18';
  const save=(actor,text,options={})=>todayApi.saveReport('p1',ref,text,actor,clock,0,{day,...options});
  entity(store).assigneeContactId='a';
  const access={role:'member',permissions:{modules:{'execution:today':'create'}}};
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:access,p2:{role:'owner'}}};
  try{
    assert.equal(save(owner,'گزارش خارج از مسئولیت').code,'forbidden');
    assert.equal(save(assignee,'گزارش مسئول پیگیری').ok,true);
    access.role='owner';
    assert.equal(save(owner,'ویرایش توسط مالک').ok,true);
    const saved=entity(store).executionReports[0];
    assert.equal(saved.createdBy.id,'a');
    assert.equal(saved.updatedBy.id,'owner');
    assert.equal(entity(store).actualStart??null,null);
    assert.equal(entity(store).executionHistory.at(-1).previousDescription,'گزارش مسئول پیگیری');
    assert.equal(save(owner,'گزارش تازه توسط مالک',{day:'1405/09/19'}).entity.executionReports.at(-1).createdBy.id,'owner');

    access.role='admin';
    access.permissions.modules['execution:today']='view';
    assert.equal(save(owner,'ویرایش با دسترسی مشاهده').code,'forbidden');
    access.permissions.modules['execution:today']='full';
    entity(store).completed=true;
    entity(store).completionState='approved';
    assert.equal(save(owner,'اصلاح گزارش نهایی').code,'correction_reason');
    assert.equal(save(owner,'اصلاح گزارش نهایی',{correctionReason:'تکمیل توضیحات'}).ok,true);
    assert.equal(entity(store).completionState,'approved');
    assert.equal(entity(store).executionHistory.at(-1).reason,'تکمیل توضیحات');
  }finally{globalThis.window=previous;}
});

test('only an authorized owner or manager can update an unrelated work card’s progress',()=>{
  const store=install();
  entity(store).assigneeContactId='a';
  const previous=globalThis.window;
  const modules={'execution:today':'view'};
  const access={role:'admin',permissions:{modules}};
  globalThis.window={KarhaSaosaWorkspaceAccess:{p1:access}};
  const actor={id:'manager',contactId:'b',name:'مدیر'};
  const change=()=>todayApi.setProgress('p1',ref,25,actor,()=>Date.parse('2026-12-11T11:00:00Z'),'1405/09/20');
  try{
    assert.equal(change().code,'forbidden');
    modules['execution:today']='full';
    access.role='member';
    assert.equal(change().code,'forbidden');
    access.role='admin';
    assert.equal(change().ok,true);
    access.role='owner';
    assert.equal(change().ok,true);
    assert.equal(entity(store).progress,25);
    assert.equal(entity(store).assigneeContactId,'a');
    assert.equal(entity(store).actualStart??null,null);
    assert.equal(entity(store).executionHistory.at(-1).actor.id,'manager');
  }finally{globalThis.window=previous;}
});

test('structured work reports save crew attendance once and keep backdated progress in its day',()=>{
  const store=install();
  const project=store.getSnapshot().projects[0];
  const task=entity(store);
  Object.assign(task,{assigneeContactId:'a',contractorContactId:'b',progress:20,
    executionHistory:[{type:'progress_updated',day:'1405/09/17',progress:20}]});
  project.tasks[0].workTasks.push({...task,id:'t2',executionHistory:[]});
  const actor={id:'a',contactId:'a'};
  const now=()=>Date.parse('2026-12-11T11:00:00Z');
  const status={status:'active'};
  const attendance={principal:true,workers:2,principalHours:{arrival:'08:00',departure:'16:00'},
    crewHours:{arrival:'20:00',departure:'04:00'}};
  const save=(taskRef,day,dailyWork,dailyStatus=status)=>todayApi.saveReport('p1',taskRef,
    'شرح اجرای روز',actor,now,null,{day,dailyStatus,dailyWork});

  assert.equal(save(ref,'1405/09/19',{quantity:8,unit:'عدد',progressTotal:27,attendance}).ok,true);
  const shared=store.getSnapshot().projects[0].executionCrewAttendance['1405/09/19'].b;
  assert.equal(shared.attendance.crewHours.nextDay,true);
  assert.equal(shared.attendance.workers,2);
  assert.equal(entity(store).executionReports[0].production.previousProgress,20);
  assert.equal(entity(store).executionReports[0].production.crewContactId,'b');
  assert.equal(entity(store).progress,27);

  const other={...ref,id:'t2'};
  assert.equal(save(other,'1405/09/19',{attendance,attendanceRevision:shared.updatedAt}).ok,true);
  assert.equal(Object.keys(store.getSnapshot().projects[0].executionCrewAttendance['1405/09/19']).length,1);
  assert.equal(save(ref,'1405/09/18',{progressTotal:24}).ok,true);
  assert.equal(entity(store).progress,27);
  assert.equal(save(ref,'1405/09/18',{progressTotal:15}).code,'daily_progress');
  assert.equal(save(ref,'1405/09/20',{progressTotal:50},{status:'inactive',reasonId:'funding'}).ok,true);
  assert.equal(entity(store).progress,27);
  assert.equal(entity(store).executionReports.at(-1).production.progressTotal,null);
  assert.equal(entity(store).actualStart??null,null);
});
