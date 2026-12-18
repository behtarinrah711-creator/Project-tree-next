import test from 'node:test';
import assert from 'node:assert/strict';
import {policyOf,purchaseIssue,validRules} from './purchasePolicy.js';
import {purchaseOrderApprovalRequired} from './purchaseOrder.js';
import {collectShoppingItems} from './shoppingDomain.js';
import {collectStandaloneWorks} from './todayDomain.js';

const task={type:'خرید',id:'oddjob-1',title:'خرید آهن'};
test('project settings validate contacts and retain locked finance',()=>{
  const rules=policyOf({purchaseFinanceApproval:'locked',purchaseRules:{finance:'off',buyer:'a'}});
  assert.equal(rules.finance,'required');
  assert.equal(validRules(rules,[]),false);
  assert.equal(validRules(rules,[{id:'a'}]),true);
  assert.ok(purchaseIssue({...task,purchaseFinanceApproval:'not_required'},rules));
});
test('optional review can be skipped, required quote review cannot',()=>{
  const order={...task,hasPreInvoice:true,purchaseQuote:{number:'1'},purchaseOrder:{lines:[]},purchaseRecord:{quoteReview:false}};
  assert.equal(purchaseOrderApprovalRequired(order,null,policyOf()),true);
  assert.equal(purchaseOrderApprovalRequired(order,null,policyOf({purchaseRules:{quoteReview:'optional'}})),false);
  assert.equal(purchaseOrderApprovalRequired(order,null,policyOf({purchaseRules:{quote:'off'}})),false);
});
test('paid purchase without a price threshold, draft and final validation',()=>{
  const rules=policyOf({purchaseRules:{invoice:'required',delivery:'required'}});
  const purchaseRecord={paid:true,paidAmount:100000000,payer:'id',paidDate:'1405/09/20'};
  assert.equal(purchaseIssue({...task,purchaseRecord},rules),'');
  assert.ok(purchaseIssue({...task,purchaseRecord},rules,true));
  Object.assign(purchaseRecord,{date:'1405/09/20',total:100000000,invoice:[{id:'f'}],delivered:true,
    quantity:5,unit:'عدد',receiver:'x',deliveryDate:'1405/09/20',receipt:[{id:'r'}]});
  assert.equal(purchaseIssue({...task,purchaseRecord},rules,true),'');
  purchaseRecord.receipt=[];
  assert.ok(purchaseIssue({...task,purchaseRecord},rules));
});
test('purchases from odd jobs share one record and direct purchases do not become odd jobs',()=>{
  const project={tasks:[],standaloneWorks:[task,{...task,id:'oddjob-2',fromOddJobs:true},{id:'oddjob-3'}]};
  const shopping=collectShoppingItems(project,'1405/09/20');
  const odd=collectStandaloneWorks(project,'1405/09/20');
  assert.deepEqual(shopping.map(row=>row.id),['oddjob-1','oddjob-2']);
  assert.deepEqual(odd.map(row=>row.id),['oddjob-2','oddjob-3']);
  assert.equal(shopping[1].entity,odd[0].entity);
});

test('request votes follow items and cannot be reused after a quantity change',async()=>{
  const {approveRequest,pendingRequestReviewers}=await import('./purchasePolicy.js');
  const rules=policyOf({purchaseRules:{request:'required'}});
  const draft={...task,purchaseItems:[{id:'a',quantity:1}],executionApproverContactIds:['r']};
  assert.equal(approveRequest(draft,rules,{contactId:'other'},1),null);
  assert.ok(purchaseIssue(draft,rules,true));
  const approved=approveRequest(draft,rules,{contactId:'r'},2);
  assert.deepEqual(pendingRequestReviewers(approved,rules),[]);
  assert.equal(purchaseIssue(approved,rules,true),'');
  assert.ok(purchaseIssue({...approved,purchaseItems:[{id:'a',quantity:2}]},rules,true));
});

test('attachments must belong to this purchase and this project',()=>{
  const file={id:'f',projectId:'p',recordId:task.id,mime:'image/jpeg',category:'purchase-documents'};
  const draft={...task,purchaseRecord:{invoice:[file]}};
  assert.equal(purchaseIssue(draft,policyOf(),false,'p'),'');
  assert.ok(purchaseIssue(draft,policyOf(),false,'another'));
  assert.ok(purchaseIssue({...draft,id:'other'},policyOf(),false,'p'));
});
