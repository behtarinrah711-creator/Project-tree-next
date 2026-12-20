import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentLimit,completionSettlement,completionMatches,contractStatementTotals,contractAdvanceDeductionBalance,
  contractOnAccountBalance,actualPaid,statementDue,retentionLedger} from '../src/domain/contractStatements.js';
import {closureBlocker} from '../src/domain/contractLifecycle.js';
import {saveStatement,recordStatementPayment} from '../server/src/contractStatement.js';

const contract={id:'a',accountingStatus:'accepted',retentionPercent:14.64,amount:234300000,
  operationRows:[{id:'one',description:'توافقی',pricingMode:'agreed',agreedPrice:234300000}]};
const payment=(value,i)=>({contractId:'a',statementType:'advance',paymentPurpose:'on-account',
  id:'p'+i,netAmount:value,accountingStatus:'accepted',paidAmount:value,payments:[{amount:value}]});
const deposits=[50000000,100000000,50000000].map(payment);
const project=(records=deposits)=>({contractStatusReports:records});
const request=(completion,source=project())=>saveStatement(source,contract,null,'s',
  {statementType:'retention-release',date:'1405/09/29',completion,amount:completion.due},{id:'u'},123);

test('three deposits credited once, release is not a payment and actual payments close the balance',()=>{
  const plan=completionSettlement(project(),contract);
  assert.equal(plan.paid,200000000);
  assert.equal(plan.due,34300000);
  assert.equal(plan.estimatedRetention,34301520);
  assert.equal(plan.held,34300000);
  const saved=request(plan);
  assert.ok(saved.ok,saved.message);
  assert.equal(contractStatementTotals(project([...deposits,saved.contract]),contract).gross,0);
  const accepted={...saved.contract,accountingStatus:'accepted'};
  const source=project([...deposits,accepted]);
  assert.ok(completionMatches(completionSettlement(source,contract,'s'),accepted.completion));
  assert.equal(contractOnAccountBalance(source,'a').available,0);
  assert.equal(retentionLedger(source,contract).available,0);
  const totals=contractStatementTotals(source,contract);
  assert.equal(totals.gross,234300000);
  assert.equal(totals.paid,200000000);
  assert.equal(totals.payable,34300000);
  assert.equal(completionSettlement(source,contract),null);
  const partial=recordStatementPayment(accepted,10000000,{},200).contract;
  assert.equal(statementDue(partial),24300000);
  assert.equal(recordStatementPayment(partial,24300001,{},210).ok,false);
  const paid=recordStatementPayment(partial,24300000,{},220).contract;
  const settled=project([...deposits,paid]);
  assert.equal(closureBlocker(settled,contract),'');
  assert.equal(contractStatementTotals(settled,contract).payable,0);
});

test('advance, on-account, work and release payments do not double count deductions',()=>{
  const rows=[{...payment(30,1),paymentPurpose:undefined},payment(20,2),
    {...payment(35,3),statementType:'interim',stageAmount:100,retentionAmount:15,advanceDeduction:30,onAccountDeduction:20},
    {...payment(5,4),statementType:'retention-release',retentionAmount:-10,netAmount:10}];
  const p=project(rows);
  assert.equal(contractAdvanceDeductionBalance(p,'a').available,0);
  assert.equal(contractOnAccountBalance(p,'a').available,0);
  assert.equal(contractStatementTotals(p,contract).paid,90);
  assert.equal(contractStatementTotals(p,contract).payable,5);
  assert.equal(retentionLedger(p,contract).available,5);
  assert.equal(actualPaid({paidAmount:20,payments:[{amount:10},{amount:15}]}),25);
  assert.equal(actualPaid({paidAmount:20,payments:[{amount:10}]}),20);
  assert.equal(actualPaid({paidAmount:20,payments:[{amount:10,trashed:true},{amount:10}]}),10);
});

test('completion requires a fixed basis, explicit confirmation and unchanged deposits',()=>{
  const plan=completionSettlement(project(),contract);
  assert.equal(request({...plan,paid:1}).ok,false);
  assert.equal(request(plan,project(deposits.slice(1))).ok,false);
  assert.equal(completionSettlement(project(),{...contract,statementAddendumId:'b'}),null);
  assert.equal(completionSettlement(project(),{...contract,amount:null}),null);
  assert.equal(completionSettlement(project(),{...contract,operationRows:[{pricingMode:'quantity',remeasurement:true,unitPrice:15}]}),null);
  assert.equal(completionSettlement(project([payment(250000000,1)]),contract),null);
  assert.equal(completionSettlement(project([{...payment(100,1),accountingStatus:'sent'}]),contract),null);
  assert.equal(saveStatement(project(),contract,null,'s',{statementType:'retention-release',date:'1405/09/29',amount:1},{},0).ok,false);
});

test('ordinary remainder stays separate from retained portion on mixed advances',()=>{
  const source=project([{...payment(50000000,1),paymentPurpose:undefined},payment(100000000,2)]);
  const plan=completionSettlement(source,contract);
  assert.equal(plan.ordinary,49998480);
  assert.equal(plan.held,34301520);
  const result=request(plan,source);
  assert.ok(result.ok,result.message);
  assert.equal(result.contract.advanceDeduction,50000000);
  assert.equal(result.contract.onAccountDeduction,100000000);
});

test('completed work caps actual cash even when earlier advances were not deducted manually',()=>{
  const work={id:'w',contractId:'a',accountingStatus:'accepted',statementType:'interim',
    stageAmount:234300000,netAmount:200000000,retentionAmount:34300000};
  const source=project([...deposits,work]);
  assert.equal(paymentLimit(source,contract,work),0);
  const release={...work,id:'r',statementType:'retention-release',stageAmount:0,netAmount:34300000,retentionAmount:-34300000};
  assert.equal(paymentLimit(project([...deposits,work,release]),contract,release),34300000);
});
