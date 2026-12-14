import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRepository} from '../src/data/projectRepository.js';
import {workTaskApi,workFormChanges,affectsSchedule} from '../src/domain/wbs/workTaskApi.js';

function setup(t,count=1){
  const task={id:'a',title:'نما',amount:100,weight:1,type:'پیمانکار',priority:'normal',
    scheduleStart:'1405/01/01',scheduleEnd:'1405/01/02',dependencies:[],predecessorIds:[]};
  const siblings=Array.from({length:count-1},(_,i)=>({...task,id:'b'+i}));
  let projects=[{id:'p',tasks:[{id:'w',kind:'work',workTasks:[task,...siblings]}]}];
  const store={getProjects:()=>projects,setProjects:rows=>projects=rows,persistLocal:()=>true};
  const original=projectRepository.appDataStore;
  projectRepository.appDataStore=store;
  t.after(()=>{projectRepository.appDataStore=original;});
  const writes=t.mock.method(store,'persistLocal');
  const updates=t.mock.method(projectRepository,'updateProject');
  const save=patch=>workTaskApi.update('p','w','a',patch,()=>200,{fromForm:true});
  return {task,store,writes,updates,save,rows:()=>projects[0].tasks[0].workTasks};
}

test('compare values, not array references, and fail closed for new timing fields',()=>{
  const base={amount:10,dependencies:[{predecessorId:'b',type:'FS',lagDays:0}]};
  const next=structuredClone(base);
  assert.deepEqual(workFormChanges(base,next),{});
  next.amount=0;
  assert.deepEqual(workFormChanges(base,next),{amount:0});
  assert.equal(affectsSchedule(workFormChanges(base,next)),false);
  next.dependencies[0].lagDays=1;
  assert.equal(affectsSchedule(workFormChanges(base,next)),true);
  for(const key of ['scheduleStart','scheduleEnd','scheduleDuration','scheduleMode','updatedSchedule','predecessorIds','unknown'])
    assert.equal(affectsSchedule({[key]:1}),true);
});

test('one price edit in 1000 tasks writes once without rescheduling or unrelated validation',t=>{
  const {task,save,rows,writes,updates}=setup(t,1000);
  task.assigneeContactIds=['old-id'];
  task.predecessorIds=['missing'];
  const before=rows().slice();
  assert.ok(save({}).unchanged);
  assert.equal(writes.mock.callCount(),0);
  const result=save({amount:150});
  assert.ok(result.partial);
  assert.equal(writes.mock.callCount(),1);
  assert.equal(updates.mock.calls[0].arguments[2].reschedule,false);
  const [first,...siblings]=rows();
  const {formHistory,updatedAt,...data}=first;
  assert.deepEqual(data,{...task,amount:150});
  assert.match(formHistory[0].reason,/مبلغ/);
  assert.ok(siblings.every((item,i)=>item===before[i+1]));
  assert.equal(save({amount:-1}).code,'amount');
  assert.equal(save({assigneeContactIds:['bad']}).code,'assignee');
  assert.equal(save({weight:0}).code,'weight');
  assert.equal(save({title:' '}).code,'title');
  assert.equal(writes.mock.callCount(),1);
});

test('timing changes still check dates, predecessors and mixed edits',t=>{
  const {save,rows,writes,updates}=setup(t);
  assert.equal(save({amount:500,predecessorIds:['a']}).code,'self');
  assert.equal(save({scheduleEnd:'1404/01/01'}).code,'dates');
  assert.equal(rows()[0].amount,100);
  assert.equal(writes.mock.callCount(),0);
  assert.ok(save({amount:500,scheduleEnd:'1405/01/05'}).ok);
  assert.equal(rows()[0].amount,500);
  assert.equal(rows()[0].scheduleEnd,'1405/01/05');
  assert.notEqual(updates.mock.calls[0].arguments[2]?.reschedule,false);
});

test('failed local persistence leaves the original record available for retry',t=>{
  const {store,save,rows,task}=setup(t);
  store.persistLocal=()=>false;
  assert.equal(save({amount:300}).code,'persist');
  assert.equal(rows()[0],task);
  store.persistLocal=()=>true;
  assert.ok(save({amount:300}).ok);
  assert.equal(rows()[0].amount,300);
});

test('price change caps only the edited allocation and keeps other funding intact',t=>{
  const {store,save,task}=setup(t);
  const project=store.getProjects()[0];
  const other={taskId:'other',amount:90,day:20000};
  project.fundingAllocations=[other,{taskId:task.id,amount:90,day:20000}];
  project.fundingReceipts=[{allocations:[{taskId:'a',amount:5,day:20000},other]}];
  assert.ok(save({amount:50}).ok);
  const saved=store.getProjects()[0];
  assert.equal(saved.fundingAllocations[0],other);
  assert.deepEqual(saved.fundingReceipts[0].allocations,[other]);
  assert.equal(saved.fundingAllocations.filter(x=>x.taskId==='a').reduce((n,x)=>n+x.amount,0),50);
  assert.ok(save({amount:0}).ok);
  assert.deepEqual(store.getProjects()[0].fundingAllocations,[other]);
});

test('patch retains newer values, history and approval locks',t=>{
  const {save,task,rows}=setup(t);
  task.completionState='pending_approval';
  task.executionApproverContactIds=['owner'];
  task.title='عنوان جدید';
  assert.equal(save({executionApproverContactIds:[]}).code,'approver');
  assert.ok(save({priority:'high'}).partial);
  assert.ok(save({amount:0}).partial);
  assert.equal(rows()[0].title,'عنوان جدید');
  assert.equal(rows()[0].priority,'high');
  assert.equal(rows()[0].formHistory.length,2);
  assert.equal(rows()[0].updatedAt,201);
});
