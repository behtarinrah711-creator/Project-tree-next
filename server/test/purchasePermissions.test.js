import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeStandaloneWorks,preservePurchaseQuoteApprovals} from '../src/app.js';

const item={type:'خرید',id:'oddjob-1',assigneeContactId:'person',updatedAt:1};
const change={...item,updatedAt:2,amount:100};
const merge=(shopping,today,previous=[item],next=change)=>mergeStandaloneWorks(
  {standaloneWorks:previous},{standaloneWorks:[next]},
  {modules:{'execution:shopping':shopping,'execution:today':today}});

test('assignment and odd job access never elevate shopping rights',()=>{
  assert.deepEqual(merge('view','full'),[item]);
  assert.deepEqual(merge('none','full',[],change),[]);
  assert.deepEqual(merge('view','full',[item],{...change,type:''}),[item]);
  assert.deepEqual(merge('edit','none'),[change]);
  assert.deepEqual(merge('edit','full',[]),[]);
  assert.deepEqual(merge('create','none',[]),[change]);
  assert.deepEqual(merge('full','none',[],{...change,fromOddJobs:true}),[]);
  assert.deepEqual(merge('full','full',[],{...change,fromOddJobs:true}),[{...change,fromOddJobs:true}]);
});
test('independent purchases cannot forge review votes or close without required documents',()=>{
  const current={standaloneWorks:[item]};
  const incoming={standaloneWorks:[{...change,purchaseQuoteApproval:{votes:[{}]}}]};
  assert.equal(preservePurchaseQuoteApprovals(current,incoming).standaloneWorks[0].purchaseQuoteApproval,undefined);
  assert.throws(()=>preservePurchaseQuoteApprovals(current,{
    settings:{purchaseRules:{invoice:'required'}},standaloneWorks:[{...change,completed:true}]
  }),/فاکتور/);
});
