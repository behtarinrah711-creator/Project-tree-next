import test from 'node:test';
import assert from 'node:assert/strict';
import {financeBoard} from '../src/domain/contractFinanceBoard.js';

const contract={id:'c',amount:100,accountingPackage:{contract:{}},sentToAccountingAt:1,accountingStatus:'accepted'};
const invoice={id:'s',contractId:'c',statementType:'interim',accountingStatus:'accepted',stageAmount:40,netAmount:40};
const build=(records=[],parent=contract)=>financeBoard({contracts:[parent],contractStatusReports:records});

test('active contract without a document has no payable',()=>{
  const b=build();
  assert.equal(b.contracts[0].status,'بدون سند');
  assert.equal(b.contracts[0].totals.total,100);
  assert.equal(b.total,0);
  assert.equal(b.payments.length,0);
});
test('partial payments stay separate, paid and void payments are handled once',()=>{
  const b=build([{...invoice,payments:[{amount:10,at:1},{amount:5,trashed:true}],paidAmount:10},
    {...invoice,id:'s2',netAmount:15,stageAmount:15},{...invoice,id:'s3',paidAmount:40},
    {...invoice,id:'s4',trashed:true},{...invoice,id:'s5',accountingStatus:'rejected'}]);
  assert.deepEqual(b.payments.map(p=>p.amount),[30,15]);
  assert.equal(b.total,45);
  assert.deepEqual(b.ledger.map(p=>p.amount),[10,40]);
  assert.equal(b.contracts[0].totals.paid,50);
});
test('only enabled reviews show and pending corrections cannot be paid',()=>{
  const pending={...invoice,accountingStatus:'sent'};
  const data={contracts:[contract],contractStatusReports:[pending,{...invoice,id:'other',pendingStatementCorrection:{}}]};
  assert.equal(financeBoard(data).reviews.length,0);
  data.settings={contractFinanceReview:{documents:true}};
  assert.equal(financeBoard(data).reviews.length,1);
  assert.equal(financeBoard(data).payments.length,0);
});
test('closed scope cap is counted once across documents and history survives archive',()=>{
  const records=[{...invoice,stageAmount:100,paidAmount:30,netAmount:100},{...invoice,id:'s2',statementType:'advance'}];
  assert.equal(build(records).total,70);
  const closed=build(records,{...contract,closedAt:1});
  assert.equal(closed.contracts.length,0);
  assert.equal(closed.ledger.length,1);
});

test('ledger orders installments by payment day and keeps original indexes for editing',()=>{
  const b=build([{...invoice,paidAmount:30,payments:[
    {amount:10,at:1,paymentDate:'1404/02/03'},
    {amount:20,at:2,paymentDate:'1404/02/01'}
  ]}]);
  assert.deepEqual(b.ledger.map(p=>[p.paymentDate,p.paymentIndex]),[['1404/02/03',0],['1404/02/01',1]]);
});

test('approved interim requires submission and respects both review flags',()=>{
  const approved={status:'final',approvalStatus:'approved'};
  const parent={...approved,id:'c',amount:10000000,signedAt:1,signedFiles:[{id:'file'}]};
  const record={...approved,id:'s',contractId:'c',statementType:'interim',stageAmount:8140000,netAmount:8140000,paymentDestination:{id:'bank'}};
  for(const contracts of [false,true])for(const documents of [false,true]){
    const input={contracts:[parent],contractStatusReports:[record],settings:{contractFinanceReview:{contracts,documents}}};
    assert.equal(financeBoard(input).payments.length,0);
    const sent={accountingStatus:'sent',sentToAccountingAt:1,accountingPackage:{contract:{}}};
    input.contracts=[{...parent,...sent}];
    input.contractStatusReports=[{...record,...sent}];
    const before=structuredClone(input);
    const board=financeBoard(input);
    assert.deepEqual(board.payments.map(p=>p.amount),contracts||documents?[]:[8140000]);
    if(!contracts&&!documents)assert.deepEqual(board.payments[0].record.financeHistory.map(e=>e.action),["finance_review_skipped"]);
    assert.deepEqual(input,before);
  }
  for(const patch of [{approvalStatus:'pending'},{paymentDestination:null},{pendingStatementCorrection:true},{accountingStatus:'rejected'}]){
    assert.equal(build([{...record,...patch}],parent).payments.length,0);
  }
});

test('sent but blocked statement stays searchable without inflating payable amounts',()=>{
  const record={...invoice,status:'final',approvalStatus:'approved',accountingStatus:'sent',sentToAccountingAt:1,accountingPackage:{contract:{}},
    stageAmount:8140000,netAmount:8140000,paymentDestination:null};
  const b=build([record],{...contract,amount:9000000});
  assert.equal(b.blocked.length,1);
  assert.match(b.blocked[0].reason,/حساب مقصد/);
  assert.equal(b.total,0);
  assert.equal(b.payments.length,0);
  assert.equal(build([{...invoice,pendingStatementCorrection:true}]).blocked.length,1);
  for(const patch of [{approvalStatus:'pending'},{accountingStatus:'rejected'},{paidAmount:8140000},{trashed:true}]){
    assert.equal(build([{...record,...patch}]).blocked.length,0);
  }
  assert.equal(build([invoice]).blocked.length,0);
});
