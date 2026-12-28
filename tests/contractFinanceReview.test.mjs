import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {routeFinance,createFinanceReviewHandler} from '../server/src/contractRouting.js';
import {contractProgressSteps} from '../src/domain/contractProgress.js';
import {transitionContractHandoff} from '../src/domain/contractHandoff.js';

const approved={status:'final',approvalStatus:'approved',updatedAt:100};
const main={...approved,id:'c',signedAt:99,signedFiles:[{id:'file'}]};
const interim={...approved,id:'s',statementType:'interim',contractId:'c',netAmount:200,paymentDestination:{id:'bank'}};
const project=()=>({contracts:[{...main}],contractAddenda:[{...approved,id:'a',parentContractId:'c'}],
  contractStatusReports:[{...interim},{...interim,id:'f',statementType:'final',netAmount:0},
    {...interim,id:'p',statementType:'advance',status:'draft',isDraft:true,approvalStatus:null,paymentPurpose:'on-account'}]});
const steps=(p,r)=>contractProgressSteps(r,p).map(s=>s.id);
function submitToFinance(r){
  const result=transitionContractHandoff({...r,status:'final',isDraft:false,approvalStatus:'approved'},'send_finance',{id:'sender'},{at:101});
  assert.equal(result.ok,true);
  return result.contract;
}
test('default requires manual send, keeps signature and never pays',()=>{
  const p=routeFinance(project());
  assert.deepEqual(p,project());
  for(const key of ['contracts','contractAddenda','contractStatusReports'])p[key]=p[key].map(submitToFinance);
  routeFinance(p);
  for(const r of [...p.contracts,...p.contractAddenda,...p.contractStatusReports]){
    assert.equal(r.accountingStatus,'accepted');
    assert.equal(r.accountingDecision.actor.id,'system');
    assert.equal(r.paidAmount,undefined);
    assert.ok(steps(p,r).includes('finance'));
    assert.equal(r.sentToAccountingBy.id,'sender');
    assert.ok(!steps(p,r).includes('finance-approved'));
  }
  assert.ok(steps(p,main).includes('signed'));
  assert.equal(steps(p,interim).at(-1),'paid');
  const copy=structuredClone(p);
  assert.deepEqual(routeFinance(p),copy);
});
test('independent flags include all document kinds',()=>{
  for(const contracts of [true,false])for(const documents of [true,false]){
    const p=project();
    p.settings={contractFinanceReview:{contracts,documents}};
    routeFinance(p);
    assert.equal(p.contracts[0].accountingStatus,undefined);
    p.contracts[0]=submitToFinance(main);
    routeFinance(p);
    assert.ok(steps(p,main).includes('finance'));
    assert.equal(steps(p,main).includes('finance-approved'),contracts);
    assert.equal(p.contracts[0].accountingStatus==='accepted',!contracts);
    for(const r of [...p.contractAddenda,...p.contractStatusReports,{...interim,statementType:'retention-release'}]){
      assert.ok(steps(p,r).includes('finance'));
      assert.equal(steps(p,r).includes('finance-approved'),documents);
    }
    if(documents)assert.ok(!p.contractStatusReports[0].accountingStatus);
  }
});
test('pending, unsigned, rejected, invalid destination and paid records stay unchanged',()=>{
  const records=[{...interim,approvalStatus:'pending'},{...interim,accountingStatus:'rejected'},
    {...interim,paymentDestination:null},{...interim,paidAmount:200,accountingStatus:'accepted'},
    {...interim,trashed:true}];
  const p={contracts:[main,{...approved,id:'other'}],contractStatusReports:structuredClone(records)};
  routeFinance(p);
  assert.deepEqual(p.contractStatusReports,records);
  assert.equal(p.contracts[1].accountingStatus,undefined);
});
test('only owner can disable review and release previously sent records',async()=>{
  const p=project();
  p.settings={contractFinanceReview:{documents:true}};
  p.contracts[0]=submitToFinance(main);
  p.contractStatusReports[0]=transitionContractHandoff(interim,'send_finance',{id:'sender'},{at:101}).contract;
  let account='member',writes=0;
  const pool={connect:async()=>pool,release(){},async query(sql){
    if(sql.includes('FROM sessions'))return {rows:[{account_id:account}]};
    if(sql.includes('FROM projects'))return {rows:[{owner_account_id:'owner',payload:p}]};
    if(sql.includes('UPDATE projects'))writes++;
    return {rows:[]};
  }};
  const handle=createFinanceReviewHandler({pool,sessionSecret:'test'});
  async function send(enabled){
    const req=Readable.from([Buffer.from(JSON.stringify({key:'documents',enabled}))]);
    req.method='POST';req.headers={authorization:'Bearer test'};
    const res={writeHead(status){this.status=status;},end(){}};
    await handle(req,res,new URL('https://example.org/api/v1/projects/p/contract-finance-review'));
    return res.status;
  }
  assert.equal(await send(false),403);
  account='owner';
  assert.equal(await send('false'),400);
  assert.equal(writes,0);
  assert.equal(await send(false),200);
  assert.equal(writes,1);
  assert.equal(p.contractStatusReports[0].accountingStatus,'accepted');
  assert.equal(p.contractStatusReports[0].sentToAccountingBy.id,'sender');
  assert.equal(p.contractStatusReports[0].paidAmount,undefined);
});
