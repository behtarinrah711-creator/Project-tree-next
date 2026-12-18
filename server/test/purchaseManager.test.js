import test from 'node:test';
import assert from 'node:assert/strict';
import {hasDeniedExecutionChanges} from '../src/app.js';
import {canManageExecutionReports} from '../../src/modules/roleManagement/permissionState.js';
import {workFormHistoryEntry} from '../../src/domain/wbs/workFormHistory.js';

const scope='execution:shopping';
const original={id:'b',type:'خرید',assigneeContactId:'person',
  executionReports:[{id:'one',description:'اول',createdBy:{contactId:'author'}}]};
const edited={...original,executionReports:[{...original.executionReports[0],description:'دوم'}]};
for(const field of ['tasks','standaloneWorks']){
  test('purchase report permissions for '+field,()=>{
    for(const [role,level,allowed] of [['owner','full',true],['admin','full',true],['admin','view',false],
      ['admin','none',false],['admin','create',false],['member','full',false]]){
      const permissions={modules:{[scope]:level,'execution:today':'full'}};
      const win={KarhaSaosaWorkspaceAccess:{p:{role,permissions}}};
      assert.equal(canManageExecutionReports('p',scope,win),allowed);
      assert.equal(hasDeniedExecutionChanges({[field]:[original]},{[field]:[edited]},permissions,null,'other',
        new Set(['person']),role),!allowed);
      if(allowed)assert.equal(hasDeniedExecutionChanges({[field]:[original]},{[field]:[edited]},permissions,null,'other',
        new Set(),role),false);
    }
  });
}
test('purchase-specific edits carry actor and time in the work history',()=>{
  const actor={id:'manager'};
  const event=workFormHistoryEntry({},original,{purchaseItems:[{name:'سیمان'}]},actor,123);
  assert.equal(event.actor,actor);
  assert.equal(event.at,123);
  assert.match(event.reason,/اقلام خرید/);
});

test('a finalized purchase requires a correction reason and keeps report progress',()=>{
  const before={...original,completed:true};
  const after={...edited,completed:true};
  const denied=()=>hasDeniedExecutionChanges({tasks:[before]},{tasks:[after]},
    {modules:{[scope]:'full'}},null,'other',new Set(),'admin');
  assert.equal(denied(),true);
  after.executionHistory=[{id:'change',reportId:'one',type:'report_edited',reason:'اصلاح شرح'}];
  assert.equal(denied(),false);
  after.executionReports=[{...after.executionReports[0],progress:25}];
  assert.equal(denied(),true);
});
