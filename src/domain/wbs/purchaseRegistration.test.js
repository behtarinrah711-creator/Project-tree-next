import test from 'node:test';
import assert from 'node:assert/strict';
import {registerRequest,registeredRows,sendRegisteredRequest,requestState,approveRequest} from './purchaseRequest.js';

const task={type:'خرید',id:'t',purchaseItems:['a','b'].map(id=>({id,name:id,unit:'عدد',quantity:1}))};
const rules={request:'required',reviewer:'r'};

test('registration works without review or a reviewer',()=>{
  const off={request:'off'};
  const saved=registerRequest(task,off,['a'],1);
  assert.deepEqual(registeredRows(saved,off),[task.purchaseItems[0]]);
  assert.equal(sendRegisteredRequest(saved,off,2),null);
  assert.equal(registerRequest(task,off,[],1),null);
});

test('registration and editing do not notify until explicit submission',()=>{
  assert.equal(sendRegisteredRequest(task,rules,1),null);
  const saved=registerRequest(task,rules,['a'],1);
  const edited=registerRequest(saved,rules,['b'],2);
  assert.deepEqual(requestState(edited,rules).pending,[]);
  const sent=sendRegisteredRequest(edited,rules,3);
  assert.deepEqual(requestState(sent,rules).rows,[task.purchaseItems[1]]);
  assert.deepEqual(requestState(sent,rules).pending,['r']);
  assert.equal(registerRequest(sent,rules,['a'],4),null);
  assert.equal(approveRequest(sent,rules,{contactId:'other'},4),null);
  const rejected=approveRequest(sent,rules,{contactId:'r'},4,'اصلاح شود');
  const corrected=registerRequest(rejected,rules,['a'],5);
  const approved=approveRequest(sendRegisteredRequest(corrected,rules,6),rules,{contactId:'r'},7);
  assert.deepEqual(requestState(approved,rules).remaining,[task.purchaseItems[1]]);
});

test('a changed quantity invalidates the entire saved selection',()=>{
  const saved=registerRequest(task,rules,['a','b'],1);
  const changed={...saved,purchaseItems:[task.purchaseItems[0],{...task.purchaseItems[1],quantity:2}]};
  assert.equal(sendRegisteredRequest(changed,rules,2),null);
});
