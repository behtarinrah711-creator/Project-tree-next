import test from 'node:test';
import assert from 'node:assert/strict';
import {initialContractCategory,contractCategory,financeCategory,closureBlocker} from './contractLifecycle.js';

const c={id:'a',amount:100,accountingStatus:'accepted'};
const work={contractId:'a',statementType:'interim',accountingStatus:'accepted',stageAmount:100,netAmount:90,retentionAmount:10,paidAmount:90};
const release={contractId:'a',statementType:'retention-release',accountingStatus:'accepted',stageAmount:0,netAmount:10,retentionAmount:-10,paidAmount:10};
const check=(reports,addenda=[])=>closureBlocker({contractStatusReports:reports,contractAddenda:addenda},c);
test('contract and document filters are independent',()=>{
  assert.equal(contractCategory({accountingStatus:'sent'}),'preparing');
  assert.equal(contractCategory(c),'active');
  assert.equal(contractCategory({...c,closedAt:1}),'archive');
  assert.equal(financeCategory(c),null);
  assert.equal(financeCategory(work),'paid');
  assert.equal(financeCategory({...work,paidAmount:1}),'partial');
  assert.equal(financeCategory({...work,paidAmount:0}),'unpaid');
  assert.equal(financeCategory({...work,accountingStatus:'sent'}),'pending');
  assert.equal(financeCategory({...work,accountingStatus:'rejected'}),'rejected');
});
test('close only after performance, approval, retention release and payment',()=>{
  assert.ok(check([]));
  assert.ok(check([work]));
  assert.ok(check([work,{...release,paidAmount:5}]));
  assert.ok(check([work,release,{contractId:'a',status:'draft'}]));
  assert.ok(check([{...work,pendingStatementCorrection:{}},release]));
  assert.equal(check([work,release]),'');
  assert.equal(check([{...work,retentionAmount:0,netAmount:100,paidAmount:100}]),'');
});
test('addendum scope is checked separately',()=>{
  const addendum={id:'b',parentContractId:'a',accountingStatus:'accepted',amount:100};
  assert.ok(check([work,release],[addendum]));
  assert.equal(check([work,release,{...work,addendumId:'b'},{...release,addendumId:'b'}],[addendum]),'');
});
test('opening contracts keeps preparing rows visible when no active contract exists',()=>{
  const ready={status:'final',approvalStatus:'approved'};
  const returned={status:'final',approvalStatus:'unapproved'};
  assert.equal(initialContractCategory([ready,returned].map(contractCategory)),'all');
  assert.equal(initialContractCategory([ready,c].map(contractCategory)),'active');
  assert.equal(initialContractCategory(['archive']),'all');
});
