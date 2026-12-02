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

test('moves a tree row to trash and preserves the snapshot if a contract blocks deletion',()=>{
  const project={tasks:[{id:'stage',kind:'stage',text:'مرحله',subtasks:[{id:'work',kind:'work'}]}]};
  const input={items:[{action:'delete',id:'stage'}]};
  const result=appendAssistantPlan(project,input,{now:123});
  assert.equal(result.project.tasks[0].trashed,true);
  assert.equal(result.project.tasks[0].deletedAt,123);
  assert.equal(project.tasks[0].trashed,undefined);
  assert.throws(()=>appendAssistantPlan({...project,contracts:[{id:'c',projectItemId:'work'}]},input),
    {message:'assistant_delete_blocked',statusCode:409});
});

test('rejects tree deletion with view or create access before updating the database',async()=>{
  for(const level of ['view','create']){
    const client={async query(sql){
      if(sql.includes('FROM projects'))return {rows:[{payload:{},revision:1}]};
      if(sql.includes('FROM project_assistant_access'))return {rows:[{permissions:{'planning:tree':level}}]};
      assert.doesNotMatch(sql,/UPDATE projects/);
      return {rows:[]};
    },release(){}};
    const request=Readable.from([Buffer.from(JSON.stringify({items:[{action:'delete',id:'stage'}]}))]);
    Object.assign(request,{method:'POST',headers:{authorization:'Bearer saosa_assistant_'+'a'.repeat(64)}});
    const handler=createProjectAssistantHandler({pool:{connect:async()=>client},sessionSecret:'test'});
    await assert.rejects(handler(request,{},new URL('https://example.test/api/v1/projects/p/assistant/plan')),
      {message:'assistant_access_denied',statusCode:403});
  }
});
