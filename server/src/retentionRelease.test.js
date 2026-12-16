import test from 'node:test';
import assert from 'node:assert/strict';
import {saveStatement,recordStatementPayment} from './contractStatement.js';
import {retentionLedger,statementReceipts} from '../../src/domain/contractStatements.js';

const contract={id:'c',accountingStatus:'accepted',amount:1000,retentionPercent:10};
const entry=(id,statementType,fields)=>({id,statementType,contractId:'c',accountingStatus:'accepted',...fields});
const project={contractStatusReports:[
  entry('1','interim',{stageAmount:800,retentionAmount:80,paidAmount:400,payments:[{amount:200},{amount:100}]}),
  entry('2','advance',{paidAmount:100,payments:[{amount:100,receipts:[{name:'receipt.jpg'}]}]}),
  entry('3','advance',{paymentPurpose:'on-account',paidAmount:50}),
  entry('4','retention-release',{netAmount:30,retentionAmount:-30,paidAmount:10}),
  entry('5','interim',{retentionAmount:90,accountingStatus:'sent'}),
  entry('6','interim',{retentionAmount:90,trashed:true}),
  entry('7','interim',{retentionAmount:35,addendumId:'a'}),
  entry('8','interim',{retentionAmount:90,contractId:'other'}),
  entry('9','final',{stageAmount:0,finalTotals:{retention:80}}),
]};
const ready={contractStatusReports:project.contractStatusReports.filter(item=>item.id!=='5')};
const issue=(amount,source=ready,parent=contract)=>saveStatement(source,parent,null,'new',
  {statementType:'retention-release',date:'1405/09/26',amount},{id:'user'},123);
test('accepted documents, payment rows and legacy totals are counted once',()=>{
  const ledger=retentionLedger(project,contract);
  assert.equal(ledger.gross,800);
  assert.equal(ledger.paid,560);
  assert.equal(ledger.withheld,80);
  assert.equal(ledger.released,30);
  assert.equal(ledger.releasePaid,10);
  assert.equal(ledger.available,50);
  assert.deepEqual(ledger.rows.map(r=>r.type),['interim','advance','on-account','retention-release','final']);
  assert.deepEqual(ledger.rows[1].payments[0].receipts,['receipt.jpg']);
  assert.equal(retentionLedger(project,{...contract,statementAddendumId:'a'}).available,35);
});
test('partial and full releases are not new work, and can be paid in parts only after acceptance',()=>{
  for(const amount of [25,50]){
    const result=issue(amount);
    assert.ok(result.ok,result.message);
    const record=result.contract;
    assert.equal(record.retentionLedger.available,50);
    assert.equal(record.stageAmount,0);
    assert.equal(record.retentionAmount,-amount);
    assert.equal(record.netAmount,amount);
    assert.equal(recordStatementPayment(record,10,{},124).ok,false);
    const paid=recordStatementPayment({...record,accountingStatus:'accepted'},10,{},124);
    assert.ok(paid.ok,paid.message);
    assert.equal(statementReceipts(paid.contract)[0].amount,10);
    assert.equal(retentionLedger({contractStatusReports:[...project.contractStatusReports,paid.contract]},contract).available,50-amount);
  }
});
test('reject invalid amounts, unapproved parent, and releases without actual withholding',()=>{
  for(const amount of [0,-5,51,2.4,'10'])assert.equal(issue(amount).ok,false);
  assert.equal(issue(5,{}).ok,false);
  assert.equal(issue(5,project).ok,false);
  assert.equal(issue(5,ready,{...contract,accountingStatus:'sent'}).ok,false);
});

test('addenda use only their own accepted deductions and old operation requests remain bounded',()=>{
  const source={...ready,contractAddenda:[{id:'a',parentContractId:'c',accountingStatus:'accepted',amount:500}]};
  const save=amount=>saveStatement(source,contract,null,'new',{statementType:'retention-release',
    date:'1405/09/26',addendumId:'a',operations:[{description:'حسن انجام کار',pricingMode:'agreed',agreedPrice:amount}]},{},123);
  assert.equal(save(36).ok,false);
  const result=save(35);
  assert.ok(result.ok,result.message);
  assert.equal(result.contract.retentionLedger.available,35);
});
