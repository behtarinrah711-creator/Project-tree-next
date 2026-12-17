import {canDeleteContractDocument} from '../../src/domain/contractHandoff.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { saveStatement, recordStatementPayment, currentStatementBasis, changePaidStatement } from '../src/contractStatement.js';
import { contractStatementTotals,retentionLedger,finalStatementSummary } from '../../src/domain/contractStatements.js';

test('approved addenda have a separate retention basis and only approved statements affect balances',()=>{
  const parent={id:'c',amount:100000000,retentionPercent:10,retentionMethod:'all',accountingStatus:'accepted'};
  const project={contractAddenda:[
    {id:'a',parentContractId:'c',amount:20000000,accountingStatus:'accepted'},
    {parentContractId:'c',amount:50000000,accountingStatus:'sent'},
  ],contractStatusReports:[]};
  const actor={id:'member'};
  const body={statementType:'interim',date:'1405/08/26',amount:70000000};
  const result=saveStatement(project,parent,null,'s1',body,actor,1);
  assert.equal(result.ok,true);
  assert.equal(result.contract.retentionAmount,7000000);
  project.contractStatusReports.push(result.contract);
  assert.equal(contractStatementTotals(project,parent).estimatedRetention,10000000);
  assert.equal(contractStatementTotals(project,parent).gross,0);
  assert.equal(saveStatement(project,parent,null,'s2',body,actor,2).ok,false);
  Object.assign(result.contract,{accountingStatus:'accepted'});
  assert.equal(recordStatementPayment(result.contract,64000000,actor,2).ok,false);
  project.contractStatusReports[0]=recordStatementPayment(result.contract,50000000,actor,2).contract;
  const totals=contractStatementTotals(project,parent);
  assert.equal(totals.remaining,30000000);
  assert.equal(totals.payable,13000000);
  const request={...body,statementType:'final',amount:1};
  assert.equal(saveStatement(project,parent,null,'s2',request,actor,3).ok,false);
  const remaining=saveStatement(project,parent,null,'s2',{...body,amount:30000000},actor,3).contract;
  project.contractStatusReports.push(remaining);
  assert.equal(saveStatement(project,parent,null,'s3',request,actor,4).ok,false);
  remaining.accountingStatus='accepted';
  const final=saveStatement(project,parent,null,'s3',request,actor,4).contract;
  assert.deepEqual(final.finalTotals,{gross:100000000,retention:10000000,net:90000000});
  assert.equal(final.operations.length,2);
  assert.equal(final.stageAmount,0);
  assert.equal(final.netAmount,0);
  assert.equal(final.statementAmount,100000000);
  const addendum=saveStatement(project,parent,null,'a1',{...body,addendumId:'a',amount:20000000},actor,5);
  assert.equal(addendum.contract.retentionAmount,2000000);
  assert.equal(addendum.contract.cumulativeAmount,20000000);
  assert.equal(addendum.contract.addendumId,'a');
});

test('first-payment retention covers only the contract without exceeding current work',()=>{
  const parent={id:'c',amount:100,retentionPercent:10,retentionMethod:'first',accountingStatus:'accepted'};
  const project={contractAddenda:[{parentContractId:'c',accountingStatus:'accepted',amount:20}],contractStatusReports:[]};
  const body={statementType:'interim',date:'1405/08/26',amount:8};
  const first=saveStatement(project,parent,null,'s1',body,{id:'actor'},1).contract;
  assert.equal(first.retentionAmount,8);
  project.contractStatusReports.push({...first,accountingStatus:'accepted'});
  const second=saveStatement(project,parent,null,'s2',body,{id:'actor'},2).contract;
  assert.equal(second.retentionAmount,2);
  assert.equal(second.netAmount,6);
});

test('operation totals are calculated by the server and an approved release does not add work or get deducted again',()=>{
  const parent={id:'c',amount:1000,retentionPercent:10,retentionMethod:'all',accountingStatus:'accepted'};
  const project={contractStatusReports:[]};
  const actor={id:'member'};
  const agreed=value=>({description:'عملیات',pricingMode:'agreed',agreedPrice:value});
  const save=(type,operations)=>saveStatement(project,parent,null,'s'+project.contractStatusReports.length,
    {statementType:type,date:'1405/08/26',operations,amount:999},actor,1);
  const interim=save('interim',[agreed(200),{description:'نصب',pricingMode:'quantity',unit:'عدد',quantity:2,unitPrice:100}]);
  assert.equal(interim.contract.statementAmount,400);
  assert.equal(interim.contract.retentionAmount,40);
  project.contractStatusReports.push({...interim.contract,accountingStatus:'accepted'});
  assert.equal(save('retention-release',[agreed(41)]).ok,false);
  const release=save('retention-release',[agreed(30)]).contract;
  assert.equal(release.stageAmount,0);
  assert.equal(release.netAmount,30);
  project.contractStatusReports.push({...release,accountingStatus:'accepted'});
  assert.equal(contractStatementTotals(project,parent).retained,10);
  assert.equal(contractStatementTotals(project,parent).gross,400);
  assert.equal(save('interim',[agreed(100)]).contract.retentionAmount,10);
  project.contractStatusReports.push({...save('interim',[agreed(600)]).contract,accountingStatus:'accepted'});
  const final=save('final',[]).contract;
  assert.equal(final.operations.length,3);
  assert.equal(final.finalTotals.net,900);
  project.contractStatusReports.push({...final,accountingStatus:'accepted'});
  assert.equal(save('retention-release',[agreed(20)]).ok,true);
});

test('advance requests use a contract row and reserve its balance until released',()=>{
  const parent={id:'c',accountingStatus:'accepted',advanceRows:[
    {id:'first',description:'خرید مصالح',dueText:'پس از امضا',pricingMode:'agreed',agreedPrice:'۴۰٬۰۰۰'},
    {id:'second',pricingMode:'agreed',agreedPrice:20000},
  ]};
  const project={contractStatusReports:[]};
  const request={statementType:'advance',date:'1405/08/26',advanceRowKey:'first',amount:30000};
  const save=(patch={},current=null)=>saveStatement(project,parent,current,current?.id||'new',{...request,...patch},{id:'actor'},1);
  assert.equal(save({advanceRowKey:'missing'}).ok,false);
  const first=save().contract;
  assert.equal(first.advanceRow.dueText,'پس از امضا');
  assert.equal(first.advanceRow.total,40000);
  assert.equal(first.stageAmount,0);
  project.contractStatusReports.push({...first,id:'first-request',status:'final',isDraft:false,accountingStatus:'withdrawn'});
  assert.equal(save({amount:10001}).ok,false);
  assert.equal(save({amount:10000}).ok,true);
  assert.equal(save({advanceRowKey:'second',amount:20000}).ok,true);
  project.contractStatusReports[0].status='draft';
  assert.equal(save({amount:40000}).ok,true);
  project.contractStatusReports.push({id:'legacy',contractId:'c',statementType:'advance',statementAmount:25000,accountingStatus:'accepted'});
  assert.equal(save({amount:15001}).ok,false);
});

test('interim statements deduct a single percentage of the paid advance from combined work',()=>{
  const parent={id:'c',amount:100000,retentionPercent:10,accountingStatus:'accepted'};
  const advance={contractId:'c',statementType:'advance',statementAmount:50000,paidAmount:40000,accountingStatus:'accepted'};
  const project={contractStatusReports:[advance]};
  const operations=[10000,20000].map(agreedPrice=>({description:'کار',pricingMode:'agreed',agreedPrice}));
  const save=percent=>saveStatement(project,parent,null,'new',{
    statementType:'interim',date:'1405/08/26',operations,advanceDeductionPercent:percent,advanceDeduction:1,
  },{id:'actor'},1);
  assert.equal(save(20).contract.advanceDeduction,8000);
  assert.equal(save(20).contract.netAmount,19000);
  assert.equal(save(0).contract.advanceDeduction,0);
  assert.equal(save(101).ok,false);
  project.contractStatusReports.push({contractId:'c',status:'final',advanceDeduction:35000});
  assert.equal(save(20).ok,false);
});

test('advance numbering restarts when all advance requests are deleted',()=>{
  const parent={id:'c',accountingStatus:'accepted',advanceRows:[
    {id:'row',pricingMode:'agreed',agreedPrice:100},
  ]};
  const project={contractStatusReports:[{contractId:'c',statementType:'interim',sequence:4}]};
  const request={statementType:'advance',date:'1405/09/01',advanceRowKey:'row',amount:20};
  const save=(id,current=null)=>saveStatement(project,parent,current,id,request,{id:'actor'},1).contract;
  const first=save('advance-one');
  assert.equal(first.sequence,1);
  assert.equal(save(first.id,first).sequence,1);
  project.contractStatusReports.push({...first,trashed:true});
  assert.equal(save('advance-two').sequence,1);
  project.contractStatusReports[1].approvalHistory=[{action:'submit'},{action:'withdraw_submission'}];
  assert.equal(save('advance-two').sequence,1);
  project.contractStatusReports.push({...first,id:'active',sequence:2});
  assert.equal(save('advance-three').sequence,3);
});

test('legacy unsent advances can be edited and deleted before submission',()=>{
  const parent={id:'c',accountingStatus:'accepted',advanceRows:[
    {id:'row',pricingMode:'agreed',agreedPrice:100},
  ]};
  const legacy={id:'a',contractId:'c',statementType:'advance',status:'final',approvalStatus:'pending',statementAmount:30};
  const project={contractStatusReports:[legacy]};
  const request={statementType:'advance',date:'1405/09/01',advanceRowKey:'row',amount:40};
  const actor={id:'author'};
  assert.equal(canDeleteContractDocument(legacy),true);
  const edited=saveStatement(project,parent,legacy,legacy.id,request,actor,2);
  assert.equal(edited.ok,true);
  assert.equal(edited.contract.status,'draft');
  assert.equal(edited.contract.statementAmount,40);
  const submitted={...legacy,approvalHistory:[{action:'submit',actor,at:1}]};
  assert.equal(canDeleteContractDocument(submitted),false);
  assert.equal(saveStatement(project,parent,submitted,legacy.id,request,actor,2).ok,false);
  assert.equal(canDeleteContractDocument({...legacy,paidAmount:1}),false);
});

function operationFixture(operationRows,amount,method='first'){
  const contract={id:'main',accountingStatus:'accepted',retentionPercent:10,retentionMethod:method,amount,operationRows};
  const project={contractStatusReports:[]};
  const save=(workEntries,extra={})=>saveStatement(project,contract,null,'s'+project.contractStatusReports.length,
    {statementType:'interim',date:'1405/09/26',workEntries,...extra},{id:'actor'},1);
  function accept(result){
    assert.equal(result.ok,true,result.message);
    project.contractStatusReports.push({...result.contract,accountingStatus:'accepted'});
  }
  return {contract,project,save,accept,totals:()=>contractStatementTotals(project,contract)};
}
const paint={id:'paint',description:'نقاشی',pricingMode:'quantity',quantity:100,unitPrice:100000,unit:'متر'};
const work=(value,complete=false,key='paint',method='quantity')=>({key,method,value,complete});

test('zero is period work; early closure lowers only the accepted basis and refunds excess withholding once',()=>{
  const {contract,project,save,accept,totals}=operationFixture([paint],10000000);
  accept(save([work(0)]));
  accept(save([work(50)]));
  assert.equal(totals().retained,1000000);
  assert.equal(save([work(51,true)]).ok,false);
  const close=save([work(30,true)]);
  assert.equal(close.contract.statementBasis,8000000);
  assert.equal(close.contract.retentionAmount,-200000);
  assert.equal(close.contract.netAmount,3200000);
  assert.equal(totals().total,10000000);
  accept(close);
  assert.equal(contract.amount,10000000);
  assert.equal(totals().total,8000000);
  assert.equal(totals().remaining,0);
  assert.equal(retentionLedger(project,contract).available,800000);
  assert.equal(finalStatementSummary(project,contract).ready,true);
  assert.equal(save([work(1)]).ok,false);
  assert.equal(project.contractStatusReports[1].statementBasis,10000000);
});

test('unmeasured rows need explicit completion including cancelled work with zero quantity',()=>{
  const open={...paint,quantity:'',remeasurement:true};
  const {contract,project,save,accept,totals}=operationFixture([open,{...open,id:'cancel'}],null,'all');
  accept(save([work(80),work(0,false,'cancel')]));
  assert.equal(totals().total,null);
  accept(save([work(0,true)]));
  assert.equal(totals().total,null);
  accept(save([work(0,true,'cancel')]));
  assert.equal(totals().total,8000000);
  assert.equal(totals().retained,800000);
  assert.equal(finalStatementSummary(project,contract).ready,true);
  assert.equal(save([work(1,false,'cancel')]).ok,false);
});

test('full quantity closes automatically and agreement amounts cannot exceed the remaining cap',()=>{
  const agreed={id:'a',description:'نصب',pricingMode:'agreed',agreedPrice:1000};
  const {save,accept,totals}=operationFixture([paint,agreed],10001000,'all');
  accept(save([work(40),work(700,false,'a','amount')]));
  assert.equal(save([work(301,true,'a','amount')]).ok,false);
  assert.equal(save([work(61,false,'paint','percent')]).ok,false);
  const full=save([work(60,false,'paint','percent'),work(100,true,'a','amount')]);
  assert.equal(full.contract.operations[0].completed,true);
  accept(full);
  assert.equal(totals().total,10000800);
  assert.equal(totals().remaining,0);
  assert.equal(save([work(0)]).ok,false);
});

test('prior releases are not refunded twice and closing without new work can create a payment',()=>{
  const {project,contract,save,accept}=operationFixture([paint],10000000);
  accept(save([work(50)]));
  project.contractStatusReports.push({contractId:'main',statementType:'retention-release',
    accountingStatus:'accepted',netAmount:700000,retentionAmount:-700000});
  const close=save([work(0,true)]);
  assert.equal(close.contract.netAmount,300000);
  accept(close);
  assert.equal(retentionLedger(project,contract).available,0);
  assert.equal(finalStatementSummary(project,contract).ready,true);
});

test('a closure must be recalculated after an earlier approval is revoked',()=>{
  const {project,contract,save,accept}=operationFixture([paint],10000000);
  accept(save([work(40)]));
  const result=save([work(10,true)]);
  assert.equal(currentStatementBasis(project,contract,result.contract),true);
  project.contractStatusReports[0].accountingStatus='rejected';
  assert.equal(currentStatementBasis(project,contract,result.contract),false);
});

test('approved corrections replace only the last work basis and recompute the net',()=>{
  const {project,contract,save,accept,totals}=operationFixture([paint],10000000);
  accept(save([work(50)]));
  accept(save([work(30,true)]));
  const original=project.contractStatusReports[1];
  original.paidAmount=100000;
  const requested=changePaidStatement(project,contract,original,{action:'request_statement_correction',
    workEntries:[work(20,true)],date:original.date,reason:'اصلاح متره نهایی'}, {id:'a'},4);
  assert.equal(requested.ok,true,requested.message);
  project.contractStatusReports[1]=requested.contract;
  assert.equal(totals().total,8000000);
  const approved=changePaidStatement(project,contract,requested.contract,{action:'approve_statement_correction'}, {id:'b'},5);
  assert.equal(approved.ok,true,approved.message);
  project.contractStatusReports[1]=approved.contract;
  assert.equal(totals().total,7000000);
  assert.equal(approved.contract.netAmount,2300000);
});

test('closed addendum changes the combined amount without changing the base or bypassing limits',()=>{
  const {contract,project,save,accept,totals}=operationFixture([paint],10000000);
  project.contractAddenda=[{id:'extra',parentContractId:contract.id,accountingStatus:'accepted',amount:1000000,
    rows:[{...paint,quantity:10}]}];
  assert.equal(save([work(11,true)],{addendumId:'extra'}).ok,false);
  accept(save([work(8,true)],{addendumId:'extra'}));
  assert.equal(totals().total,10000000);
  assert.equal(contractStatementTotals(project,contract,{combined:true}).total,10800000);
  assert.equal(save([work(1)],{addendumId:'extra'}).ok,false);
  assert.equal(save([work(100)]).ok,true);
});
