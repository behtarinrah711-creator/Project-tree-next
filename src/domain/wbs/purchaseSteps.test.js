import {test} from 'node:test';
import assert from 'node:assert/strict';
import {purchaseSteps} from './purchaseSteps.js';
import {policyOf} from './purchasePolicy.js';

const task={type:'خرید',purchaseItems:[{name:'سیمان'}]};
const status=(entity,settings={},pending=false)=>purchaseSteps(entity,policyOf({purchaseRules:settings}),pending).label;
test('shopping status follows documents and enabled approvals, not manual progress',()=>{
  assert.equal(status({type:'خرید',progress:90}),'تنظیم لیست خرید');
  assert.equal(status({...task,approvalContactId:'a'},{request:'required'}),'در انتظار تأیید درخواست');
  const quote={...task,hasPreInvoice:true,executionApproverContactIds:['a']};
  assert.equal(status(quote),'در انتظار پیش‌فاکتور');
  assert.equal(status({...quote,purchaseQuote:{amount:50}}),'در انتظار تأیید پیش‌فاکتور');
  assert.equal(status(quote,{quote:'off'}),'در انتظار سفارش');
});
test('direct purchase, delivery and final review have separate states',()=>{
  assert.equal(status({...task,purchaseRecord:{total:20}}),'فاکتور ثبت شد');
  const order={...task,purchaseOrder:{lines:[]}};
  assert.equal(status(order),'در انتظار تحویل');
  assert.equal(status(order,{delivery:'off'}),'سفارش ثبت شد');
  const received={...order,purchaseRecord:{delivered:true}};
  assert.equal(status(received),'تحویل شده');
  assert.equal(status(received,{},true),'در انتظار تأیید خرید');
  assert.equal(status({...received,completed:true}),'خرید تأیید شده');
});
