import {createApp} from '../src/app.js';
import {Readable} from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';
import {appendAssistantPlan,createProjectAssistantHandler} from '../src/projectAssistant.js';

test('adds stages and schedules dependent work without changing the source project',()=>{
  const project={settings:{stageMode:'none'},tasks:[]};
  const items=[
    {key:'group',title:'گروه',kind:'stage'},
    {key:'stage',title:'مرحله',kind:'stage',parent:'group'},
    {key:'first',title:'کار اول',kind:'work',parent:'stage',start:'1405/09/15',duration:5},
    {key:'next',title:'کار دوم',kind:'work',parent:'stage',mode:'auto',duration:2,
      dependencies:[{predecessor:'first',type:'FS',lagDays:0}]},
  ];
  const result=appendAssistantPlan(project,{items});
  assert.equal(project.tasks.length,0);
  assert.deepEqual(result.added.slice(2).map(({start,end})=>[start,end]),
    [['1405/09/15','1405/09/19'],['1405/09/20','1405/09/21']]);
  assert.equal(result.project.tasks[0].subtasks[0].subtasks[0].workTasks[0].createdBy.id,'project-assistant');
  items[3].dependencies[0].predecessor='other-project';
  assert.throws(()=>appendAssistantPlan(project,{items}),/invalid_assistant_dependency/);
});

test('rejects a service token for a project without its grant',async()=>{
  const calls=[];
  const client={async query(sql){
    calls.push(sql);
    if(sql.includes('FROM projects'))return {rows:[{payload:{},owner_account_id:'owner',revision:1}]};
    return {rows:[]};
  },release(){}};
  const handler=createProjectAssistantHandler({pool:{connect:async()=>client},sessionSecret:'test'});
  const request={method:'GET',headers:{authorization:'Bearer saosa_assistant_'+'a'.repeat(64)}};
  await assert.rejects(handler(request,{},new URL('https://example.test/api/v1/projects/other/assistant/plan')),
    {message:'assistant_access_denied',statusCode:403});
  assert.equal(calls.at(-1),'ROLLBACK');
});

test('rejects access settings requested by an authenticated non-owner',async()=>{
  const client={async query(sql){
    if(sql.includes('FROM projects'))return {rows:[{payload:{},owner_account_id:'owner'}]};
    return {rows:[]};
  },release(){}};
  const pool={connect:async()=>client,query:async()=>({rows:[{account_id:'member'}]})};
  const handler=createProjectAssistantHandler({pool,sessionSecret:'test'});
  const request={method:'GET',headers:{authorization:'Bearer user-session'}};
  await assert.rejects(handler(request,{},new URL('https://example.test/api/v1/projects/example/assistant/access')),
    {message:'assistant_project_forbidden',statusCode:403});
});

test('edits an existing work schedule while retaining its ID and audit history',()=>{
  const initial=appendAssistantPlan({settings:{stageMode:'base'},tasks:[]},{items:[
    {key:'work',kind:'work',title:'کار اول',start:'1405/09/15',duration:5},
  ]});
  const id=initial.added[0].id;
  const edited=appendAssistantPlan(initial.project,{items:[{action:'edit',id,title:'نام جدید',duration:7}]});
  assert.equal(edited.added[0].id,id);
  assert.equal(edited.added[0].title,'نام جدید');
  assert.equal(edited.added[0].end,'1405/09/21');
  assert.equal(edited.project.tasks[0].workTasks[0].formHistory.length,2);
  assert.equal(initial.project.tasks[0].workTasks[0].scheduleEnd,'1405/09/19');
});

test('assistant workspace scopes reads to the granted project and blocks view-only writes',async()=>{
  let project={id:'zeytoon',name:'زیتون',contacts:[{id:'one'}],contracts:[{id:'private'}]};
  let revision=1;
  let level='view';
  const client={async query(sql,params){
    if(sql.includes('FROM projects'))return {rows:[{payload:project,revision}]};
    if(sql.includes('FROM project_assistant_access'))return {rows:params[0]==='zeytoon'?[{permissions:{people:level}}]:[]};
    if(sql.includes('UPDATE projects')){
      project=JSON.parse(params[1]);
      return {rows:[{revision:++revision}]};
    }
    return {rows:[]};
  },release(){}};
  const app=createApp({pool:{connect:async()=>client},sessionSecret:'test'});
  const request=async(method,projectId,body)=>{
    let status,data;
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{method,url:'/api/v1/workspace?projectId='+projectId,
      headers:{authorization:'Bearer saosa_assistant_'+'a'.repeat(64)}});
    await app(req,{writeHead(code){status=code;},end(raw){data=JSON.parse(raw);}});
    return {status,data};
  };
  const read=await request('GET','zeytoon');
  assert.equal(read.status,200);
  assert.deepEqual(read.data.snapshot.projects,[{id:'zeytoon',name:'زیتون',contacts:[{id:'one'}]}]);
  assert.equal((await request('GET','other')).status,403);
  const patch={expectedRevision:1,patch:{contacts:[{id:'two',updatedAt:2}]}};
  assert.equal((await request('PUT','zeytoon',patch)).status,403);
  level='full';
  assert.equal((await request('PUT','zeytoon',patch)).status,200);
  assert.deepEqual(project.contacts.map(item=>item.id),['one','two']);
  assert.deepEqual(project.contracts,[{id:'private'}]);
  assert.equal((await request('PUT','zeytoon',patch)).status,409);
});

test('assistant writes assigned execution through the member guard and reads only permitted modules',async()=>{
  let project={id:'olive',contacts:[{id:'assistant-contact'}],contracts:[{id:'private'}],
    tasks:[{id:'work',kind:'work',text:'کار',assigneeContactId:'assistant-contact',progress:0}],fundingReceipts:[]};
  let revision=1;
  let permissions={'execution:today':'full','planning:costline':'view'};
  const client={async query(sql,params){
    if(sql.includes('FROM projects'))return {rows:[{payload:project,revision}]};
    if(sql.includes('FROM project_assistant_access'))return {rows:[{permissions,contact_id:'assistant-contact'}]};
    if(sql.includes('UPDATE projects')){
      project=JSON.parse(params[1]);
      return {rows:[{revision:++revision}]};
    }
    return {rows:[]};
  },release(){}};
  const app=createApp({pool:{connect:async()=>client},sessionSecret:'test'});
  const request=async patch=>{
    let status,data;
    const req=Readable.from([Buffer.from(JSON.stringify({expectedRevision:revision,patch}))]);
    Object.assign(req,{method:'PUT',url:'/api/v1/workspace?projectId=olive',
      headers:{authorization:'Bearer saosa_assistant_'+'a'.repeat(64)}});
    await app(req,{writeHead(code){status=code;},end(raw){data=JSON.parse(raw);}});
    return {status,data};
  };
  assert.equal((await request({tasks:[{id:'work',assigneeContactId:'other'}]})).status,400);
  assert.equal((await request({fundingReceipts:[{id:'f'}]})).status,403);
  const updated=await request({tasks:[{id:'work',progress:20}]});
  assert.equal(updated.status,200);
  assert.equal(updated.data.snapshot.projects[0].executionItems[0].progress,20);
  assert.equal(updated.data.snapshot.projects[0].contracts,undefined);
  assert.equal(project.tasks[0].assigneeContactId,'assistant-contact');
  project.contacts[0].trashed=true;
  assert.equal((await request({tasks:[{id:'work',progress:30}]})).status,403);
  permissions={'execution:today':'view'};
  assert.equal((await request({tasks:[{id:'work',progress:30}]})).status,403);
});

test('assistant planning edits persist an explicit project follow-up contact',()=>{
  const project={contacts:[{id:'assistant'},{id:'removed',trashed:true}],tasks:[
    {id:'stage',kind:'work',workTasks:[{id:'work',title:'کار'}]},
  ]};
  const change=ids=>appendAssistantPlan(project,{items:[{action:'edit',id:'work',assigneeContactIds:ids}]});
  const task=change(['assistant']).project.tasks[0].workTasks[0];
  assert.equal(task.assigneeContactId,'assistant');
  assert.deepEqual(task.assigneeContactIds,['assistant']);
  assert.deepEqual(change([]).project.tasks[0].workTasks[0].clearedResponsibilityRoles,['followUp']);
  assert.throws(()=>change(['removed']),/invalid_assistant_assignee/);
  assert.throws(()=>change(['external']),/invalid_assistant_assignee/);
});

test('assistant assigns work, contract and finance reviewers and respects pending approvals',()=>{
  const project={contacts:[{id:'p'}],tasks:[{id:'stage',kind:'work',workTasks:[{id:'w'}]}]};
  const input={items:[{action:'edit',id:'w',executionApproverContactIds:['p'],
    contractApproverContactIds:['p'],financeContactIds:['p']}]};
  const task=appendAssistantPlan(project,input).project.tasks[0].workTasks[0];
  assert.equal(task.approvalContactId,'p');
  assert.deepEqual(task.contractApproverContactIds,['p']);
  assert.deepEqual(task.financeContactIds,['p']);
  project.tasks[0].workTasks[0].completionState='pending_approval';
  assert.throws(()=>appendAssistantPlan(project,input),{statusCode:409});
  delete project.tasks[0].workTasks[0].completionState;
  project.contracts=[{id:'c',workTaskId:'w',approvalStatus:'pending'}];
  assert.throws(()=>appendAssistantPlan(project,input),{statusCode:409});
});

test('schedules existing work in place and rejects cycles',()=>{
  const project={tasks:[{id:'stage',kind:'work',workTasks:[
    {id:'a',title:'اول'},{id:'b',title:'دوم'},{id:'c',title:'سوم'},
  ]}]};
  const link=predecessor=>({predecessor,type:'FS',lagDays:0});
  const result=appendAssistantPlan(project,{items:[
    {action:'edit',id:'a',mode:'manual',start:'1405/09/14',duration:5},
    {action:'edit',id:'b',mode:'auto',duration:5,dependencies:[link('a')]},
    {action:'edit',id:'c',mode:'auto',duration:5,dependencies:[link('b')]},
  ]});
  const work=result.project.tasks[0].workTasks;
  assert.deepEqual(work.map(item=>[item.id,item.scheduleMode,item.scheduleStart,item.scheduleEnd]),[
    ['a','manual','1405/09/14','1405/09/18'],
    ['b','auto','1405/09/19','1405/09/23'],
    ['c','auto','1405/09/24','1405/09/28'],
  ]);
  assert.equal(project.tasks[0].workTasks[0].scheduleStart,undefined);
  assert.throws(()=>appendAssistantPlan(result.project,{items:[
    {action:'edit',id:'a',dependencies:[link('c')]},
  ]}),/invalid_assistant_dependency/);
});

test('assistant creates multiple work tasks beneath a single base section',()=>{
  const result=appendAssistantPlan({settings:{stageMode:'base'},tasks:[]},{items:[
    {key:'interior',kind:'work',section:true,title:'داخلی'},
    {key:'one',kind:'work',workParent:'interior',title:'کناف',start:'1405/09/14',duration:5},
    {key:'two',kind:'work',workParent:'interior',title:'گچ‌کاری'},
  ]});
  const [section]=result.project.tasks;
  assert.equal(result.project.tasks.length,1);
  assert.deepEqual(section.workTasks.map(work=>[work.title,work.workId]),[
    ['کناف',section.id],['گچ‌کاری',section.id],
  ]);
  assert.equal(section.workTasks[1].scheduleStart,'');
});

test('assistant creates and removes stages and work at supported depths in every tree mode',()=>{
  for(const [stageMode,depth] of [['base',0],['none',2],['single',3],['multiple',4]]){
    const stages=Array.from({length:depth},(_,index)=>({
      key:'stage'+index,kind:'stage',title:'مرحله '+index,...(index?{parent:'stage'+(index-1)}:{}),
    }));
    const created=appendAssistantPlan({settings:{stageMode},tasks:[]},{items:[
      ...stages,{key:'work',kind:'work',title:'کار',...(depth?{parent:'stage'+(depth-1)}:{})},
    ]});
    const work=created.added.at(-1);
    const removed=appendAssistantPlan(created.project,{items:[{action:'delete',id:work.id}]});
    assert.equal(removed.added[0].deleted,true);
    const root=appendAssistantPlan(removed.project,{items:[{action:'delete',id:created.project.tasks[0].id}]});
    assert.equal(root.project.tasks[0].trashed,true);
  }
});
