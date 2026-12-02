import {Readable} from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';
import {appendAssistantPlan,createProjectAssistantHandler} from '../src/projectAssistant.js';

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
