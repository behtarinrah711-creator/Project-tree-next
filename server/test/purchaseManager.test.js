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

for(const field of ['tasks','standaloneWorks']){
  test('purchase hold and resume require shopping write access and assignment: '+field,()=>{
    const entry={id:'stop',type:'execution_obstacle',day:'1405/09/28',at:Date.now(),role:'unknown',
      reasonId:'funding',reason:'عدم تأمین مالی',description:'تأمین وجه انجام نشد',isDailyReport:true,multiday:true,attributedContacts:[]};
    const held={...original,executionHistory:[entry]};
    const resumed={...original,executionHistory:[{...entry,resumedOn:'1405/09/29'}]};
    for(const [before,after] of [[original,held],[held,resumed]]){
      const denied=(level,person)=>hasDeniedExecutionChanges({[field]:[before]},{[field]:[after]},
        {modules:{[scope]:level,'execution:today':'full'}},null,'buyer',new Set([person]),'member');
      assert.equal(denied('full','person'),false);
      assert.equal(denied('view','person'),true);
      assert.equal(denied('none','person'),true);
      assert.equal(denied('full','other'),true);
    }
  });
}

test('only shopping management can classify a hold without changing its facts',()=>{
  const event={id:'x',purchaseHold:true,type:'execution_obstacle',eligibility:'pending',day:'1404/01/01',
    reason:'عدم تأمین وجه',description:'',party:'کارفرما',role:'unknown',at:10,isDailyReport:true,multiday:true,attributedContacts:[]};
  const held={...original,executionHistory:[event]};
  const changed={...event,eligibility:'eligible',eligibilityAt:20,eligibilityBy:{id:'manager'}};
  const denied=(role,level,update)=>hasDeniedExecutionChanges({tasks:[held]},
    {tasks:[{...held,executionHistory:[update]}]},{modules:{[scope]:level,'execution:today':'full'}},null,'manager',new Set(['person']),role);
  assert.equal(denied('admin','full',changed),false);
  assert.equal(denied('admin','view',changed),true);
  assert.equal(denied('member','full',changed),true);
  assert.equal(denied('admin','full',{...changed,reason:'تغییر'}),true);
});
