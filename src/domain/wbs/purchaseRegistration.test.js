import test from 'node:test';
import assert from 'node:assert/strict';
import {recordAndSend,recallRequest,withdrawRequest,registerRequest,registeredRows,sendRegisteredRequest,requestState,approveRequest} from './purchaseRequest.js';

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

test('withdraw clears inbox, preserves selection and requires fresh votes',()=>{
  const draft={...task,executionApproverContactIds:['r','s']};
  const saved=registerRequest(draft,rules,['b'],1);
  assert.equal(withdrawRequest(saved,rules,2),null);
  const sent=sendRegisteredRequest(saved,rules,3);
  const partial=approveRequest(sent,rules,{contactId:'r'},4);
  const back=withdrawRequest(partial,rules,5);
  assert.deepEqual(requestState(back,rules).pending,[]);
  assert.deepEqual(registeredRows(back,rules),[task.purchaseItems[1]]);
  assert.equal(approveRequest(back,rules,{contactId:'s'},6),null);
  const resent=sendRegisteredRequest(back,rules,7);
  assert.deepEqual(requestState(resent,rules).pending,['r','s']);
  const approved=approveRequest(partial,rules,{contactId:'s'},8);
  assert.equal(withdrawRequest(approved,rules,9),null);
});

test('one save sends selected items, recall requires a reason and clears the inbox',()=>{
  const actor={contactId:'buyer',name:'خریدار'};
  assert.equal(recordAndSend(task,{request:'required'},['b'],1,actor),null);
  const sent=recordAndSend(task,rules,['b'],1,actor);
  assert.deepEqual(requestState(sent,rules).pending,['r']);
  assert.deepEqual(requestState(sent,rules).rows,[task.purchaseItems[1]]);
  assert.equal(recallRequest(sent,rules,2,actor,'  '),null);
  const back=recallRequest(sent,rules,2,actor,' اصلاح مقدار ');
  assert.deepEqual(requestState(back,rules).pending,[]);
  assert.equal(back.requestHistory[1].reason,'اصلاح مقدار');
  const again=recordAndSend(back,rules,['a'],3,actor);
  const rejected=approveRequest(again,rules,{contactId:'r'},4,'اصلاح شود');
  const approved=approveRequest(recordAndSend(rejected,rules,['a'],5,actor),rules,{contactId:'r'},6);
  assert.deepEqual(approved.requestHistory.map(e=>e.at),[1,2,3,4,5,6]);
  assert.equal(approved.requestHistory[3].reason,'اصلاح شود');
  assert.equal(recallRequest(approved,rules,7,actor,'اصلاح'),null);
});

test('disabled approval records and recalls without sending',()=>{
  const off={request:'off'};
  const saved=recordAndSend(task,off,['a'],1,{});
  assert.deepEqual(requestState(saved,off).pending,[]);
  assert.equal(saved.requestHistory[0].event,'ثبت شد');
  assert.deepEqual(registeredRows(recallRequest(saved,off,2,{},'اصلاح'),off),[]);
});

test('resubmitting after mandatory review uses the project approver, never buyer or finance',()=>{
  const buyer={contactId:'buyer'};
  const draft={...task,executionApproverContactIds:[],assigneeContactId:'buyer',financeContactIds:['finance']};
  const off={request:'optional'};
  const back=recallRequest(recordAndSend(draft,off,['a'],1,buyer),off,2,buyer,'اصلاح');
  const required={request:'required',buyer:'buyer',financeReviewer:'finance',projectWorkApprovers:['me']};
  const sent=recordAndSend(back,required,['a'],3,buyer);
  assert.deepEqual(requestState(sent,required).pending,['me']);
  assert.equal(approveRequest(sent,required,buyer,4),null);
  assert.ok(approveRequest(sent,required,{contactId:'me'},4));
  const configured={...required,reviewer:'default'};
  assert.deepEqual(requestState(back,configured).reviewers,['default']);
  assert.deepEqual(requestState({...back,executionApproverContactIds:['assigned']},configured).reviewers,['assigned']);
  assert.equal(recordAndSend({...back,clearedResponsibilityRoles:['workApproval']},required,['a'],4,buyer),null);
});
