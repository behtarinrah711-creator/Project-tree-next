import {preservePurchaseQuoteApprovals} from '../src/app.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {tehranTodayJalali} from '../../src/domain/wbs/todayDomain.js';
import {createContractHandoffHandler} from '../src/contractHandoff.js';
import {createFileUploadHandler} from '../src/fileUploads.js';
const file={id:'file-one',projectId:'p',category:'contracts',recordId:'c',name:'signed.jpg',mime:'image/jpeg',uploadedBy:'member'};
function fixture(financialSettings,accountId='member'){
  let payload={id:'p',settings:{contractFinanceReview:{contracts:true,documents:true}},
    contacts:[{id:'reviewer',phones:['0912']}],projectMembers:[{mobile:'0912',status:'active'}],contracts:[{id:'c',financeContactIds:['reviewer'],status:'final',approvalStatus:'approved',updatedAt:1}]};
  let permissions={modules:{contracts:'create'}},active='active',commits=0;
  const client={async query(sql,args){
    if(sql.includes("FROM project_financial_settings"))return {rows:[{payload:financialSettings}]};
    if(sql.includes('FOR UPDATE'))return {rows:[{owner_account_id:'owner',payload:structuredClone(payload)}]};
    if(sql.includes('SELECT a.phone'))return {rows:[{phone:'0912',membership_status:active,permissions}]};
    if(sql.startsWith('UPDATE projects'))payload=JSON.parse(args[1]);
    if(sql==='COMMIT')commits++;
    return {rows:[]};
  },release(){}};
  const pool={connect:async()=>client,query:async sql=>({rows:sql.includes('SELECT account_id')?[{account_id:accountId}]:[{owner_account_id:'owner',payload,phone:'0912',membership_status:active,permissions}]})};
  const storage={metadata:async key=>{if(key!=='p/contracts/c/file-one')throw Object.assign(Error(),{code:'ENOENT'});return file;},read:async()=>Buffer.from('image')};
  const handler=createContractHandoffHandler({pool,sessionSecret:'s',storage});
  return {get payload(){return payload;},get commits(){return commits;},setPermissions(value){permissions=value;},deactivate(){active='inactive';},pool,storage,
    async call(body,path='/api/v1/projects/p/contracts/c/handoff'){let status,result;const request=Readable.from([Buffer.from(JSON.stringify(body))]);request.method='POST';request.headers={authorization:'Bearer token'};
      await handler(request,{writeHead(code){status=code;},end(value){result=JSON.parse(value);}},new URL('http://local'+path));
      return {status,result};
    }};
}
test('member saves signed files, sends frozen package and withdraws using authenticated history',async()=>{
  const f=fixture();f.payload.name='پروژه تست';f.payload.contacts=[{id:'person',firstName:'جواد',lastName:'قریشی',phones:['0912']}];f.payload.activityTemplates=[{id:'activity',name:'فونداسیون'}];Object.assign(f.payload.contracts[0],{contractorId:'person',activityId:'activity'});let result=await f.call({action:'save_signed',version:0,updatedAt:1,files:[file],actor:{id:'forged'}});
  assert.equal(result.status,200);let c=result.result.contract;
  assert.equal(c.approvalHistory.at(-1).actor.id,'member');
  result=await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt});assert.equal(result.status,200);c=result.result.contract;
  assert.equal(c.accountingPackage.signedFiles[0].id,file.id);
  assert.equal(c.accountingPackage.contract.contractorName,'جواد قریشی');
  assert.equal(c.accountingPackage.contract.projectName,'پروژه تست');
  assert.equal(c.accountingPackage.contract.documentActivityName,'فونداسیون');
  f.payload.contacts[0].firstName='تغییر';assert.equal(c.accountingPackage.contract.contractorName,'جواد قریشی');
  result=await f.call({action:'withdraw_finance',version:c.handoffVersion,updatedAt:c.updatedAt,reason:'اصلاح مدرک'});assert.equal(result.status,200);
  assert.equal(result.result.contract.accountingStatus,'withdrawn');assert.equal(f.commits,3);
});
test('read-only, inactive members, stale writes and foreign references cannot mutate handoff',async()=>{
  const f=fixture(),body={action:'save_signed',version:0,updatedAt:1,files:[file]};
  f.setPermissions({modules:{contracts:'view'}});assert.equal((await f.call(body)).status,403);
  f.setPermissions({modules:{contracts:'create'}});assert.equal((await f.call({...body,updatedAt:99})).status,409);
  assert.equal((await f.call({...body,files:[{...file,projectId:'other'}]})).status,400);
  assert.equal((await f.call({...body,files:[{...file,id:'missing'}]})).status,400);
  f.deactivate();assert.equal((await f.call(body)).status,403);assert.equal(f.commits,0);
});
test('finance-only readers can download attached signed files but cannot upload or read unrelated files',async()=>{
  const f=fixture();let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
  await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt});
  f.setPermissions({modules:{contracts:'none',people:'none',accounting:'view'}});
  const handler=createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage});
  const call=async(method,path)=>{let status;await handler({method,headers:{authorization:'Bearer token'}},{writeHead(code){status=code;},end(){}},new URL('http://local'+path));return status;};
  assert.equal(await call('GET','/api/v1/projects/p/files/contracts/c/file-one'),200);
  assert.equal(await call('POST','/api/v1/projects/p/files/contracts/c'),403);
  assert.equal(await call('GET','/api/v1/projects/p/files/contracts/other/file-one'),403);
});
test('approved contract upload accepts PDF in its own category and is locked after finance handoff',async()=>{
  const f=fixture();let stored;
  f.storage.put=async(key,metadata)=>{stored={key,metadata};};
  const handler=createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage});
  const upload=async()=>{let status,result;const request=Readable.from([Buffer.from('%PDF-1.7\nexample')]);request.method='POST';request.headers={authorization:'Bearer token'};
    await handler(request,{writeHead(code){status=code;},end(value){result=JSON.parse(value);}},new URL('http://local/api/v1/projects/p/files/contracts/c?name=signed.pdf'));return {status,result};};
  const result=await upload();assert.equal(result.status,201);assert.equal(result.result.file.category,'contracts');assert.equal(stored.metadata.mime,'application/pdf');assert.ok(stored.key.startsWith('p/contracts/c/'));
  let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
  await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt});
  assert.equal((await upload()).status,409);
});
test('only financial writers can approve, revoke their approval and reject with a reason',async()=>{
  const f=fixture();let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
  c=(await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt})).result.contract;
  const decision=(action,reason)=>f.call({action,reason,version:c.handoffVersion,updatedAt:c.updatedAt});
  assert.equal((await decision('approve_finance')).status,403,'contract writer is not a finance reviewer');
  f.setPermissions({modules:{contracts:'none',accounting:'view'}});
  assert.equal((await decision('approve_finance')).status,403);
  f.setPermissions({modules:{contracts:'none',accounting:'create','accounting-contracts':'view'}});
  assert.equal((await decision('approve_finance')).status,403);
  f.setPermissions({modules:{contracts:'none',accounting:'create'}});
  let result=await decision('approve_finance');assert.equal(result.status,200);c=result.result.contract;
  assert.equal(c.accountingStatus,'accepted');
  result=await decision('withdraw_finance','برگشت برای اصلاح');assert.equal(result.status,403,'finance role cannot withdraw for the sender');
  assert.equal((await decision('revoke_finance')).status,400);
  assert.equal((await decision('revoke_finance','   ')).status,400);
  result=await decision('revoke_finance','نیاز به بررسی دوباره');assert.equal(result.status,200);c=result.result.contract;
  assert.equal(c.financeHistory.at(-1).reason,'نیاز به بررسی دوباره');
  assert.equal(c.financeHistory.at(-1).actor.id,'member');
  assert.equal(c.status,'draft');assert.equal(c.isDraft,true);assert.equal(c.approvalStatus,null);
  assert.equal(c.accountingStatus,'rejected');assert.equal(c.signedAt,null);assert.equal(c.sentToAccountingAt,null);
  assert.equal(c.financeRejection.reason,'نیاز به بررسی دوباره');assert.equal(c.signedFiles.length,1);
  assert.equal((await decision('send_finance')).status,403);
});
test('financial rejection returns an unaccepted contract to creation',async()=>{
  const f=fixture();let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
  c=(await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt})).result.contract;
  f.setPermissions({modules:{accounting:'create'}});
  const decision=(action,reason)=>f.call({action,reason,version:c.handoffVersion,updatedAt:c.updatedAt});
  assert.equal((await decision('reject_finance','کم')).status,400);
  let result=await decision('reject_finance','مدرک ناقص است');assert.equal(result.status,200);c=result.result.contract;
  assert.equal(c.status,'draft');assert.equal(c.signedAt,null);assert.equal(c.financeRejection.reason,'مدرک ناقص است');
});
test('contract editor can replace returned printed files in draft without approving or sending the contract',async()=>{
 const f=fixture();let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
 c=(await f.call({action:'send_finance',version:c.handoffVersion,updatedAt:c.updatedAt})).result.contract;
 f.setPermissions({modules:{accounting:'create'}});
 c=(await f.call({action:'reject_finance',reason:'اسکن ناقص است',version:c.handoffVersion,updatedAt:c.updatedAt})).result.contract;
 f.setPermissions({modules:{contracts:'create'}});
 const saved=new Map(),originalMetadata=f.storage.metadata;
 f.storage.put=async(key,metadata)=>saved.set(key,metadata);
 f.storage.metadata=async key=>saved.get(key)||originalMetadata(key);
 const request=Readable.from([Buffer.from('%PDF-1.7\nreplacement')]);request.method='POST';request.headers={authorization:'Bearer token'};
 let status,uploaded;
 await createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage})(request,{writeHead(code){status=code;},end(value){uploaded=JSON.parse(value);}},new URL('http://local/api/v1/projects/p/files/contracts/c?name=replacement.pdf'));
 assert.equal(status,201);
 const result=await f.call({action:'save_signed',reason:'بارگذاری اسکن واضح',files:[uploaded.file],version:c.handoffVersion,updatedAt:c.updatedAt});
 assert.equal(result.status,200);assert.equal(result.result.contract.status,'draft');assert.equal(result.result.contract.signedAt,null);
 assert.equal(result.result.contract.signedFiles[0].id,uploaded.file.id);
 assert.equal(result.result.contract.accountingPackage.signedFiles[0].id,file.id);
});

test('an addendum requires inherited review and freezes the parent without requiring a signed file',async()=>{
  const f=fixture();
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  const parent=f.payload.contracts[0];
  Object.assign(parent,{contractNo:'CTR-1',amount:1000,contractApproverContactIds:['reviewer']});
  parent.accountingPackage.contract={id:'c',contractNo:'CTR-1',amount:1000};
  f.payload.contacts=[{id:'reviewer',name:'مسئول تأیید',phones:['0912']}];
  const id='addendum-00000000-0000-4000-8000-000000000000';
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  const save={action:'save_addendum',version:0,updatedAt:0,complete:true,parentContractId:'c',
    type:'extra',contractDate:'1405/08/01',rows:[{description:'جابجایی مصالح',unit:'نفرروز',quantity:2,unitPrice:200}]};
  let result=await f.call(save,path);
  assert.equal(result.status,200);
  let addendum=result.result.contract;
  assert.equal(addendum.contractNo,'CTR-1-A01');
  assert.equal(addendum.amount,400);
  assert.deepEqual(addendum.creationEvent,{action:'create',at:addendum.createdAt,actor:addendum.createdBy});
  assert.equal(addendum.createdBy.name,'مسئول تأیید');
  assert.deepEqual(addendum.approvalHistory.map(event=>event.action),['complete','submit']);
  assert.equal(addendum.approvalStatus,'pending');
  const act=(action,options={})=>f.call({action,version:addendum.handoffVersion,updatedAt:addendum.updatedAt,...options},path);
  assert.equal((await act('send_finance')).status,400);
  result=await act('approve_addendum');
  assert.equal(result.status,200);
  addendum=result.result.contract;
  assert.equal(addendum.approvalStatus,'approved');
  const signed={...file,recordId:id};
  f.storage.metadata=async()=>signed;
  result=await act('save_signed',{files:[signed]});
  assert.equal(result.status,400);
  result=await act('send_finance');
  assert.equal(result.status,200);
  addendum=result.result.contract;
  assert.equal(addendum.accountingPackage.contract.parentDocument.contractNo,'CTR-1');
  assert.equal(addendum.accountingPackage.contract.parentDocument.amount,1000);
  assert.equal(f.payload.contracts[0].amount,1000);
  assert.equal((await act('approve_finance')).status,403);
  f.setPermissions({modules:{accounting:'create'}});
  const accepted=(await act('approve_finance')).result.contract;
  assert.equal(accepted.accountingStatus,'accepted');
  assert.deepEqual(accepted.creationEvent,addendum.creationEvent);
  assert.deepEqual(accepted.approvalHistory.map(event=>event.action),['complete','submit','approve','send_finance','approve_finance']);
});

test('completing an addendum without reviewers skips reviewer approval',async()=>{
  const f=fixture();
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  f.payload.contracts[0].contractNo='CTR-1';
  const result=await f.call({action:'save_addendum',version:0,updatedAt:0,complete:true,parentContractId:'c',
    type:'other',contractDate:'1405/08/01',note:'تغییر شرح کار'},'/api/v1/projects/p/addenda/addendum-00000000-0000-4000-8000-000000000000/handoff');
  assert.equal(result.status,200);
  assert.equal(result.result.contract.approvalStatus,'approved');
  assert.deepEqual(result.result.contract.contractApproverContactIds,[]);
});


test('addendum editor keeps incomplete draft rows and submits only after completing both pricing modes',async()=>{
  const f=fixture();
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',contractApproverContactIds:['reviewer']});
  const path='/api/v1/projects/p/addenda/addendum-00000000-0000-4000-8000-000000000000/handoff';
  const draft={action:'save_addendum',parentContractId:'c',type:'extra',contractDate:'1405/08/01',deferSubmission:true};
  const rows=[{description:'جابجایی مصالح',amount:'125'},{description:'کار اضافه',pricingMode:'quantity',unit:'',quantity:'2.5',unitPrice:''}];
  const saved=await f.call({...draft,version:0,updatedAt:0,rows},path);
  assert.equal(saved.status,200);
  const contract=saved.result.contract;
  assert.equal(contract.isDraft,true);
  assert.equal(contract.rows[1].unitPrice,null);
  assert.equal(contract.amount,125);
  const version={version:contract.handoffVersion,updatedAt:contract.updatedAt};
  assert.equal((await f.call({...draft,...version,rows,complete:true},path)).status,400);
  rows[1].unitPrice='100';
  const complete=await f.call({...draft,...version,rows,complete:true},path);
  assert.equal(complete.status,200);
  assert.equal(complete.result.contract.isDraft,false);
  assert.equal(complete.result.contract.amount,375);
  assert.equal(complete.result.contract.approvalStatus,null);
  const submitted=await f.call({action:'submit_addendum',version:complete.result.contract.handoffVersion,
    updatedAt:complete.result.contract.updatedAt},path);
  assert.equal(submitted.status,200);
  assert.equal(submitted.result.contract.approvalStatus,'pending');
  assert.deepEqual(submitted.result.contract.approvalContactIds,['reviewer']);
});

test('an assigned addendum reviewer must have write permission to approve',async()=>{
  const f=fixture(),id='addendum-00000000-0000-4000-8000-000000000001';
  f.payload.contacts=[{id:'reviewer',phones:['0912']}];
  f.payload.contractAddenda=[{id,status:'final',approvalStatus:'pending',approvalContactId:'reviewer',
    approvalContactIds:['reviewer'],approvedContactIds:[],updatedAt:1}];
  const approve=()=>f.call({action:'approve_addendum',version:0,updatedAt:1},'/api/v1/projects/p/addenda/'+id+'/handoff');
  f.setPermissions({modules:{contracts:'view','execution:today':'full'}});
  assert.equal((await approve()).status,403);
  assert.equal(f.commits,0);
  f.setPermissions({modules:{contracts:'create'}});
  assert.equal((await approve()).status,200);
  assert.equal(f.payload.contractAddenda[0].approvalStatus,'approved');
});

test('finance can read a rejected addendum snapshot and reports can resend it after recompletion',async()=>{
  const f=fixture();
  const id='addendum-00000000-0000-4000-8000-000000000002';
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  const signed={...file,recordId:id,uploadedBy:'reports'};
  const other={...signed,id:'replacement'};
  f.storage.metadata=async key=>key.endsWith('/replacement')?other:signed;
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',amount:1000,signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c',contractNo:'CTR-1',amount:1000},signedFiles:[file]}});
  const draft={parentContractId:'c',type:'other',contractDate:'1405/08/01',note:'شرح اولیه',complete:true};
  let current;
  const act=async(action,options={})=>{
    const response=await f.call({action,version:current?.handoffVersion||0,updatedAt:current?.updatedAt||0,...options},path);
    if(response.status===200)current=response.result.contract;
    return response.status;
  };

  assert.equal(await act('save_addendum',draft),200);
  Object.assign(current,{signedAt:current.updatedAt,signedFiles:[signed]});
  Object.assign(f.payload.contractAddenda[0],{signedAt:current.signedAt,signedFiles:[signed]});
  assert.equal(await act('send_finance'),200);
  const packageBeforeRejection=current.accountingPackage;

  f.setPermissions({modules:{accounting:'view',contracts:'full'}});
  assert.equal(await act('reject_finance',{reason:'اسکن نامشخص است'}),403);
  f.setPermissions({modules:{accounting:'full'}});
  assert.equal(await act('reject_finance',{reason:'    رد'}),400);
  assert.equal(await act('reject_finance',{reason:'اسکن نامشخص است'}),200);
  assert.equal(current.accountingStatus,'rejected');
  assert.deepEqual(current.accountingPackage,packageBeforeRejection);
  assert.equal(await act('approve_finance'),400);
  assert.equal(await act('save_addendum',draft),403);

  f.setPermissions({modules:{contracts:'full'}});
  assert.equal(await act('save_signed',{files:[other]}),400);
  const handler=createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage});
  const readSignedFile=async fileId=>{
    let status;
    await handler({method:'GET',headers:{authorization:'Bearer token'}},
      {writeHead(code){status=code;},end(){}},
      new URL('http://local/api/v1/projects/p/files/contracts/'+id+'/'+fileId));
    return status;
  };
  f.setPermissions({modules:{accounting:'view'}});
  assert.equal(await readSignedFile(signed.id),200);
  assert.equal(await readSignedFile(other.id),403);
  f.setPermissions({modules:{contracts:'view'}});
  assert.equal(await act('save_addendum',draft),403);
  assert.equal(await act('send_finance'),403);
  f.setPermissions({modules:{contracts:'full'}});
  assert.equal(await act('save_signed',{files:[signed]}),400);
  assert.equal(await act('save_addendum',{...draft,note:'شرح اصلاح‌شده',complete:false}),200);
  assert.equal(await act('send_finance'),400);
  assert.equal(await act('save_addendum',draft),200);
  assert.equal(await act('send_finance'),200);
  assert.equal(current.accountingStatus,'sent');
  assert.equal(current.financeRejection,null);
  assert.equal(current.signedAt,packageBeforeRejection.contract.signedAt);
  assert.deepEqual(current.financeHistory.map(event=>event.action),['send_finance','reject_finance','send_finance']);
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal(await act('withdraw_finance',{reason:'نیاز به بررسی دوباره'}),403);
  f.setPermissions({modules:{contracts:'full'}});
  assert.equal(await act('withdraw_finance',{reason:'  کم  '}),400);
  assert.equal(await act('withdraw_finance',{reason:12345}),400);
  assert.equal(await act('withdraw_finance',{reason:'  نیاز به بررسی دوباره  '}),200);
  assert.equal(current.accountingStatus,'withdrawn');
  const withdrawal=current.financeHistory.at(-1);
  assert.equal(withdrawal.action,'withdraw_finance');
  assert.equal(withdrawal.reason,'نیاز به بررسی دوباره');
  assert.equal(withdrawal.actor.id,'member');
  assert.equal(withdrawal.at,current.accountingWithdrawal.at);
});

test('the addendum submitter can withdraw a pending review only with a reason',async()=>{
  const f=fixture(),id='addendum-00000000-0000-4000-8000-000000000003';
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',contractApproverContactIds:['reviewer']});
  const draft={action:'save_addendum',parentContractId:'c',type:'other',contractDate:'1405/08/01',note:'شرح اولیه',complete:true};
  const created=await f.call({...draft,version:0,updatedAt:0},path);
  assert.equal(created.status,200);
  const pending=created.result.contract;
  assert.equal(pending.approvalStatus,'pending');
  assert.deepEqual(pending.approvalHistory.map(event=>event.action),['complete','submit']);
  const withdraw=reason=>f.call({action:'withdraw_submission',reason,version:pending.handoffVersion,updatedAt:pending.updatedAt},path);
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal((await withdraw('نیاز به بررسی')).status,403);
  f.setPermissions({modules:{contracts:'full'}});
  assert.equal((await withdraw('   ')).status,400);
  assert.equal((await withdraw('  ۱۲۳۴ ')).status,400);
  assert.equal((await withdraw(12345)).status,400);
  f.payload.contractAddenda[0].submittedBy.id='other';
  assert.equal((await withdraw('نیاز به بررسی')).status,400);
  f.payload.contractAddenda[0].submittedBy.id='member';
  const returned=await withdraw('  ۱۲۳۴۵  ');
  assert.equal(returned.status,200);
  const record=returned.result.contract;
  assert.equal(record.isDraft,true);
  assert.equal(record.approvalHistory.at(-1).action,'withdraw_submission');
  assert.equal(record.approvalHistory.at(-1).reason,'۱۲۳۴۵');
  assert.equal(record.approvalHistory.at(-1).actor.id,'member');
  const resubmitted=await f.call({...draft,version:record.handoffVersion,updatedAt:record.updatedAt},path);
  assert.equal(resubmitted.status,200);
  assert.equal(resubmitted.result.contract.approvalStatus,'pending');
  assert.deepEqual(resubmitted.result.contract.approvalHistory.map(event=>event.action),['complete','submit','withdraw_submission','complete','submit']);
});

test('a completed legacy addendum can be edited and completed again from its form',async()=>{
  const f=fixture(),id='addendum-00000000-0000-4000-8000-000000000004';
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',contractApproverContactIds:['reviewer']});
  const draft={action:'save_addendum',parentContractId:'c',type:'other',contractDate:'1405/08/01',note:'شرح اولیه'};
  const legacy=await f.call({...draft,version:0,updatedAt:0,complete:true,deferSubmission:true},path);
  assert.equal(legacy.status,200);
  const original=legacy.result.contract;
  assert.equal(original.approvalStatus,null);
  const complete=contract=>f.call({...draft,note:'شرح اصلاح‌شده',complete:true,
    version:contract.handoffVersion,updatedAt:contract.updatedAt},path);
  f.setPermissions({modules:{contracts:'view'}});
  assert.equal((await complete(original)).status,403);
  f.setPermissions({modules:{contracts:'full'}});
  const submitted=await complete(original);
  assert.equal(submitted.status,200);
  const pending=submitted.result.contract;
  assert.equal(pending.contractNo,original.contractNo);
  assert.equal(pending.note,'شرح اصلاح‌شده');
  assert.equal(pending.approvalStatus,'pending');
  assert.deepEqual(pending.approvalHistory.map(event=>event.action),['complete','complete','submit']);
  assert.equal((await complete(pending)).status,400);
});

test('an addendum waits for every reviewer recorded on the original contract',async()=>{
  const f=fixture(),id='addendum-00000000-0000-4000-8000-000000000005';
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',workTaskId:'task',
    contractApproverContactIds:['task-reviewer'],approvalContactIds:['first','second']});
  f.payload.tasks=[{workTasks:[{id:'task',contractApproverContactIds:['task-reviewer']}]}];
  f.payload.contacts=[{id:'first',name:'نفر اول',phones:['0912']},{id:'second',name:'نفر دوم',phones:['0913']}];
  const created=await f.call({action:'save_addendum',version:0,updatedAt:0,complete:true,
    parentContractId:'c',type:'other',contractDate:'1405/08/01',note:'شرح الحاقیه'},path);
  assert.equal(created.status,200);
  const pending=created.result.contract;
  assert.deepEqual(pending.approvalContactIds,['first','second']);
  const act=(action,record)=>f.call({action,version:record.handoffVersion,updatedAt:record.updatedAt},path);
  const first=await act('approve_addendum',pending);
  assert.equal(first.status,200);
  assert.equal(first.result.contract.approvalStatus,'pending');
  assert.deepEqual(first.result.contract.approvedContactIds,['first']);
  assert.equal((await act('approve_addendum',first.result.contract)).status,400);
  assert.equal((await act('send_finance',first.result.contract)).status,400);
  f.payload.contacts[0].phones=[];
  f.payload.contacts[1].phones=['0912'];
  const last=await act('approve_addendum',first.result.contract);
  assert.equal(last.status,200);
  assert.equal(last.result.contract.approvalStatus,'approved');
  assert.deepEqual(last.result.contract.approvedContactIds,['first','second']);
  assert.deepEqual(last.result.contract.approvalHistory.filter(event=>event.action==='approve').map(event=>event.actor.name),['نفر اول','نفر دوم']);
});

test('deleting an addendum requires full contract access and retains its number',async()=>{
  const f=fixture(),id='addendum-00000000-0000-4000-8000-000000000006';
  Object.assign(f.payload.contracts[0],{signedAt:1,signedFiles:[file],sentToAccountingAt:2,
    accountingStatus:'accepted',accountingPackage:{contract:{id:'c'},signedFiles:[file]}});
  const path='/api/v1/projects/p/addenda/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',contractApproverContactIds:['reviewer']});
  const draft={action:'save_addendum',parentContractId:'c',type:'other',contractDate:'1405/08/01',note:'شرح الحاقیه',version:0,updatedAt:0};
  const created=await f.call(draft,path);
  assert.equal(created.status,200);
  const record=created.result.contract;
  const remove={action:'delete_addendum',version:record.handoffVersion,updatedAt:record.updatedAt};
  for(const contracts of ['none','view','create']){
    f.setPermissions({modules:{contracts,accounting:'full'}});
    assert.equal((await f.call(remove,path)).status,403);
  }
  f.setPermissions({modules:{contracts:'full'}});
  assert.equal((await f.call({...remove,version:0},path)).status,409);
  const stored=f.payload.contractAddenda[0];
  stored.accountingPackage={contract:{id}};
  assert.equal((await f.call(remove,path)).status,409);
  delete stored.accountingPackage;
  stored.isDraft=false;
  stored.status='final';
  stored.approvalStatus='pending';
  assert.equal((await f.call(remove,path)).status,409);
  Object.assign(stored,{status:'draft',isDraft:true,approvalStatus:null,accountingStatus:'rejected',
    accountingPackage:{contract:{id}}});
  const result=await f.call(remove,path);
  assert.equal(result.status,200);
  assert.equal(result.result.contract.trashed,true);
  assert.equal(result.result.contract.deletedBy,'member');
  assert.equal(result.result.contract.contractNo,'CTR-1-A01');
  assert.equal((await f.call(remove,path)).status,404);
  assert.equal((await f.call(draft,path)).status,404);
  const next=await f.call(draft,path.replace(id,'addendum-00000000-0000-4000-8000-000000000007'));
  assert.equal(next.status,200);
  assert.equal(next.result.contract.contractNo,'CTR-1-A02');
  assert.equal(f.payload.contractAddenda.length,2);
});

test('the inbox approves only assigned execution items under the matching module permission',async()=>{
  const f=fixture();
  f.payload.contacts=[{id:'reviewer',name:'مسئول تأیید',phones:['0912']}];
  f.payload.tasks=[{id:'w',text:'کار',kind:'work',workTasks:[
    {id:'buy',title:'خرید',type:'خرید',approvalContactId:'reviewer',completionState:'pending_approval',updatedAt:1},
    {id:'exec',title:'اجرا',type:'اجرا',approvalContactId:'other',completionState:'pending_approval',updatedAt:2},
  ]}];
  const approve=(id,scope,updatedAt)=>f.call({action:'approve_execution',kind:'task',workId:'w',scope,updatedAt},
    '/api/v1/projects/p/execution-approvals/'+id+'/handoff');
  f.setPermissions({modules:{'execution:shopping':'view','execution:today':'full',contracts:'full'}});
  assert.equal((await approve('buy','execution:shopping',1)).status,403);
  assert.equal((await approve('buy','execution:today',1)).status,403);
  assert.equal((await approve('exec','execution:today',2)).status,403);
  f.setPermissions({modules:{'execution:shopping':'create',contracts:'full'}});
  assert.equal((await approve('buy','execution:shopping',0)).status,409);
  const response=await approve('buy','execution:shopping',1);
  assert.equal(response.status,200);
  assert.equal(response.result.entity.approvedBy.contactId,'reviewer');
  assert.equal(f.payload.tasks[0].workTasks[0].completionState,'approved');
  assert.equal(f.payload.tasks[0].workTasks[1].completionState,'pending_approval');
  assert.equal((await approve('buy','execution:shopping',1)).status,409);
});

test('execution rejection requires write access, assignment and a reason',async()=>{
  const f=fixture();
  f.payload.contacts=[{id:'reviewer',phones:['0912']}];
  const task={id:'exec',type:'اجرا',approvalContactId:'reviewer',completionState:'pending_approval',updatedAt:2};
  f.payload.tasks=[{id:'w',kind:'work',workTasks:[task]}];
  const path='/api/v1/projects/p/execution-approvals/exec/handoff';
  const endDate=tehranTodayJalali();
  const reject=(reason,revision={progress:75,endDate})=>f.call({action:'reject_execution',scope:'execution:today',kind:'task',workId:'w',updatedAt:2,reason,...revision},path);
  f.setPermissions({modules:{'execution:today':'view',contracts:'full'}});
  assert.equal((await reject('نیاز به اصلاح')).status,403);
  f.setPermissions({modules:{'execution:today':'create'}});
  assert.equal((await reject('کم')).status,400);
  task.approvalContactId='other';
  assert.equal((await reject('نیاز به اصلاح')).status,403);
  task.approvalContactId='reviewer';
  assert.equal((await reject('نیاز به اصلاح',{})).status,400);
  const result=await reject('نیاز به اصلاح');
  assert.equal(result.status,200);
  assert.equal(result.result.entity.completionState,'incomplete');
  assert.equal(result.result.entity.progress,75);
  assert.equal(result.result.entity.scheduleEnd,endDate);
  assert.equal(result.result.entity.executionComments.at(-1).text,'نیاز به اصلاح');
});

test('the inbox approves contracts with an authenticated assigned reviewer',async()=>{
  const f=fixture();
  f.payload.contacts=[{id:'reviewer',phones:['0912']}];
  const contract=f.payload.contracts[0];
  Object.assign(contract,{approvalStatus:'pending',approvalContactIds:['reviewer','second'],approvedContactIds:[]});
  const action={action:'approve_contract',version:0,updatedAt:1};
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal((await f.call(action)).status,403);
  f.setPermissions({modules:{contracts:'create'}});
  const response=await f.call(action);
  assert.equal(response.status,200);
  assert.equal(response.result.contract.approvalStatus,'pending');
  assert.deepEqual(response.result.contract.approvedContactIds,['reviewer']);
  assert.equal(response.result.contract.handoffVersion,1);
});

test('a recompleted contract can return to finance without modifying or saving the signed copy again',async()=>{
  const f=fixture();
  Object.assign(f.payload.contracts[0],{title:'قرارداد قبلی',contractNo:'CTR-1',paymentStages:[{progress:'100',paymentPercent:'100'}]});
  let c=(await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]})).result.contract;
  const act=(action,extra={})=>f.call({action,version:c.handoffVersion,updatedAt:c.updatedAt,...extra});
  c=(await act('send_finance')).result.contract;
  const signedAt=c.signedAt;
  f.setPermissions({modules:{accounting:'create'}});
  c=(await act('reject_finance',{reason:'مدرک نیاز به بررسی دارد'})).result.contract;
  f.setPermissions({modules:{contracts:'create'}});
  assert.equal((await act('send_finance')).status,400);
  Object.assign(f.payload.contracts[0],{status:'final',isDraft:false,approvalStatus:'approved'});
  f.payload.contracts[0].paymentStages[0].paymentPercent='50';
  assert.equal((await act('send_finance')).status,400);
  f.payload.contracts[0].paymentStages[0].paymentPercent='100';
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal((await act('send_finance')).status,403);
  f.setPermissions({modules:{contracts:'create'}});
  const result=await act('send_finance');
  assert.equal(result.status,200);
  c=result.result.contract;
  assert.equal(c.accountingStatus,'sent');
  assert.equal(c.signedAt,signedAt);
  assert.deepEqual(c.accountingPackage.signedFiles,[file]);
  assert.deepEqual(c.financeHistory.map(event=>event.action),['send_finance','reject_finance','send_finance']);
  f.setPermissions({modules:{accounting:'create'}});
  assert.equal((await act('approve_finance')).result.contract.accountingStatus,'accepted');
});

function addStatementDestination(f){
  const paymentDestination={card:'',iban:'',account:'123456',bankName:'بانک نمونه',ownerName:'پیمانکار نمونه'};
  f.payload.contacts=[...(f.payload.contacts||[]),{id:'payee',name:paymentDestination.ownerName,bankAccounts:[paymentDestination]}];
  f.payload.contracts[0].contractorId='payee';
  return paymentDestination;
}

test('statement handoff requires contract and finance permissions for their respective actions',async()=>{
  const f=fixture();
  const paymentDestination=addStatementDestination(f);
  const id='statement-00000000-0000-4000-8000-000000000001';
  const path='/api/v1/projects/p/statements/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{amount:100,retentionPercent:10,retentionMethod:'first',accountingStatus:'accepted'});
  f.payload.contractAddenda=[{parentContractId:'c',accountingStatus:'accepted',amount:20}];
  const create={action:'save_statement',contractId:'c',statementType:'interim',date:'1405/08/26',amount:40,paymentDestination,version:0,updatedAt:0};
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal((await f.call(create,path)).status,403);
  f.setPermissions({modules:{contracts:'create'}});
  let result=await f.call(create,path);
  assert.equal(result.status,200);
  let record=result.result.contract;
  assert.equal(record.retentionAmount,10);
  const act=(action,options={})=>f.call({action,version:record.handoffVersion,updatedAt:record.updatedAt,...options},path);
  const attachment={...file,recordId:id};
  f.storage.metadata=async()=>attachment;
  result=await act('save_signed',{files:[attachment]});
  assert.equal(result.status,400);
  result=await act('send_finance');
  assert.equal(result.status,200);
  record=result.result.contract;
  assert.equal((await act('approve_finance')).status,403);
  f.setPermissions({modules:{contracts:'none',accounting:'full','accounting-contracts':'view','accounting-statements':'full'}});
  assert.equal((await act('approve_finance')).status,403);
  f.setPermissions({modules:{contracts:'none',accounting:'none','accounting-contracts':'create','accounting-statements':'none'}});
  result=await act('approve_finance');
  assert.equal(result.status,200);
  record=result.result.contract;
  result=await act('record_payment',{amount:31});
  assert.equal(result.status,409);
  assert.equal(result.result.message,'مبلغ بیشتر از مانده واقعی قابل پرداخت است');
  result=await act('record_payment',{amount:30});
  assert.equal(result.status,200);
  assert.equal(result.result.contract.paidAmount,30);
  assert.deepEqual(result.result.contract.paymentDestination,paymentDestination);
  assert.equal(f.payload.contractStatusReports.length,1);
});

test('only an assigned contract editor can save changes during review',async()=>{
  const f=fixture();
  f.payload.contacts=[{id:'reviewer',phones:['0912']}];
  Object.assign(f.payload.contracts[0],{approvalStatus:'pending',approvalContactIds:['other'],approvedContactIds:[]});
  const action={action:'edit_contract_review',version:0,updatedAt:1,changes:{revisionReason:'اصلاح عنوان قرارداد',title:'عنوان اصلاح‌شده'}};
  f.setPermissions({modules:{contracts:'create'}});
  assert.equal((await f.call(action)).status,400);
  f.payload.contracts[0].approvalContactIds=['reviewer'];
  f.setPermissions({modules:{contracts:'view',accounting:'full'}});
  assert.equal((await f.call(action)).status,403);
  f.setPermissions({modules:{contracts:'create'}});
  assert.equal((await f.call({...action,changes:{title:'ویرایش بدون دلیل'}})).status,400);
  const saved=await f.call(action);
  assert.equal(saved.status,200);
  assert.equal(saved.result.contract.title,action.changes.title);
  assert.equal(saved.result.contract.approvalStatus,'pending');
  assert.equal(saved.result.contract.approvalHistory.at(-1).action,'edit_review');
  assert.equal(saved.result.contract.approvalHistory.at(-1).reason,action.changes.revisionReason);
  assert.equal((await f.call(action)).status,409);
});

test('advance workflow edits drafts, routes approval and pays without a signed copy',async()=>{
  const f=fixture();
  const paymentDestination=addStatementDestination(f);
  f.payload.projectMembers[0].contactId='reviewer';
  Object.assign(f.payload.contracts[0],{accountingStatus:'accepted',approvalContactIds:['reviewer'],
    advanceRows:[{id:'advance-row',pricingMode:'agreed',agreedPrice:100}]});
  let record={};
  const act=async(action,fields={})=>{
    const response=await f.call({action,version:record.handoffVersion||0,updatedAt:record.updatedAt||0,...fields},
      '/api/v1/projects/p/statements/statement-00000000-0000-4000-8000-000000000002/handoff');
    if(response.status===200)record=response.result.contract;
    return response.status;
  };
  const request={contractId:'c',statementType:'advance',advanceRowKey:'advance-row',date:'1405/09/01',amount:80};
  assert.equal(await act('save_statement',request),200);
  assert.equal(record.status,'draft');
  assert.equal(record.creationEvent.action,'create');
  Object.assign(f.payload.contractStatusReports[0],{status:'final',isDraft:false,
    approvalStatus:'pending',submittedAt:record.createdAt,creationEvent:undefined});
  assert.equal(await act('approve_statement'),400);
  assert.equal(record.paymentDestination,null);
  assert.equal(await act('send_finance'),400);
  assert.equal(await act('save_statement',{...request,amount:60,paymentDestination}),200);
  assert.equal(record.approvalHistory.at(-1).action,'edit_advance');
  assert.equal(record.creationEvent.at,record.createdAt);
  assert.equal(await act('send_finance'),409);
  f.setPermissions({modules:{contracts:'view',accounting:'create'}});
  assert.equal(await act('submit_advance'),403);
  f.setPermissions({modules:{contracts:'create'}});
  assert.equal(await act('submit_advance'),200);
  assert.equal(record.approvalStatus,'pending');
  assert.equal(await act('save_statement',request),400);
  assert.equal(await act('approve_statement'),200);
  assert.equal(await act('send_finance'),200);
  assert.deepEqual(record.accountingPackage.signedFiles,[]);
  assert.equal(await act('approve_finance'),403);
  f.setPermissions({modules:{contracts:'view',accounting:'create'}});
  assert.equal(await act('approve_finance'),200);
  assert.equal(await act('record_payment',{amount:25,receipts:['foreign']}),400);
  const getMetadata=f.storage.metadata;
  f.storage.metadata=key=>key==='p/advance-receipts/'+record.id+'/receipt'
    ? {id:'receipt',category:'advance-receipts',projectId:'p',recordId:record.id,mime:'application/pdf',uploadedBy:'member'}
    : getMetadata(key);
  assert.equal(await act('record_payment',{amount:25,receipts:['receipt']}),200);
  assert.equal(record.paidAmount,25);
  assert.equal(record.payments[0].receipts[0].id,'receipt');
  assert.equal(record.approvalHistory.at(-1).action,'record_payment');
  assert.equal(await act('record_payment',{amount:1,receipts:['receipt']}),400);
  assert.equal(await act('record_payment',{amount:1}),200);
  assert.equal(record.paidAmount,26);
  const handler=createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage});
  const access=async method=>{
    let status;
    const url=new URL('http://local/api/v1/projects/p/files/advance-receipts/'+record.id+(method==='GET'?'/receipt':''));
    await handler({method,headers:{authorization:'Bearer token'}},{writeHead(code){status=code;},end(){}},url);
    return status;
  };
  f.setPermissions({modules:{contracts:'view',accounting:'none'}});
  assert.equal(await access('GET'),200);
  assert.equal(await access('POST'),403);
  f.setPermissions({modules:{contracts:'none',accounting:'none'}});
  assert.equal(await access('GET'),403);
});

test('finance reviews a paid interim correction without losing the payment and can void an erroneous entry',async()=>{
  const f=fixture();
  const id='statement-00000000-0000-4000-8000-000000000001';
  const route='/api/v1/projects/p/statements/'+id+'/handoff';
  Object.assign(f.payload.contracts[0],{accountingStatus:'accepted',amount:200});
  f.payload.contractStatusReports=[{id,contractId:'c',statementType:'interim',sequence:1,date:'1405/09/07',
    status:'final',approvalStatus:'approved',accountingStatus:'accepted',statementAmount:100,netAmount:100,stageAmount:100,
    paidAmount:100,payments:[{amount:100,at:1}],updatedAt:10,handoffVersion:1}];
  const act=(action,extra={})=>{
    const record=f.payload.contractStatusReports[0];
    return f.call({action,version:record.handoffVersion,updatedAt:record.updatedAt,...extra},route);
  };
  const change={reason:'اصلاح کارکرد',date:'1405/09/08',statementAmount:90};
  f.setPermissions({modules:{contracts:'full','accounting-contracts':'view'}});
  assert.equal((await act('request_statement_correction',change)).status,403);
  assert.equal((await act('void_statement_payment',{paymentIndex:0,reason:'ثبت اشتباه'})).status,403);
  f.setPermissions({modules:{'accounting-contracts':'full'}});
  f.payload.contractStatusReports.push({id:'later',contractId:'c',statementType:'interim',sequence:2,
    status:'final',accountingStatus:'accepted',stageAmount:10});
  assert.equal((await act('request_statement_correction',change)).status,400);
  let result=await act('request_statement_correction',{...change,metadataOnly:true});
  assert.equal(result.status,200,result.result.message);
  result=await act('approve_statement_correction');
  assert.equal(result.status,200,result.result.message);
  assert.equal(result.result.contract.date,change.date);
  assert.equal(result.result.contract.netAmount,100);
  assert.equal(result.result.contract.paidAmount,100);
  f.payload.contractStatusReports.pop();

  result=await act('request_statement_correction',change);
  assert.equal(result.status,200,result.result.message);
  assert.equal(result.result.contract.netAmount,100);
  assert.equal(result.result.contract.pendingStatementCorrection.proposed.netAmount,90);
  assert.equal((await act('void_statement_payment',{paymentIndex:0,reason:'ثبت اشتباه'})).status,400);
  result=await act('approve_statement_correction');
  assert.equal(result.status,200,result.result.message);
  assert.equal(result.result.contract.netAmount,90);
  assert.equal(result.result.contract.paidAmount,100);
  assert.deepEqual(result.result.contract.payments,[{amount:100,at:1}]);
  assert.equal(result.result.contract.financeHistory.at(-1).previous.netAmount,100);
  assert.equal((await act('void_statement_payment',{paymentIndex:0})).status,400);
  result=await act('void_statement_payment',{paymentIndex:0,reason:'ثبت اشتباه'});
  assert.equal(result.status,200,result.result.message);
  assert.equal(result.result.contract.paidAmount,0);
  assert.deepEqual(result.result.contract.payments,[]);
  assert.deepEqual(result.result.contract.financeHistory.at(-1).payment,{amount:100,at:1});
  assert.equal((await act('void_statement_payment',{paymentIndex:0,reason:'ثبت اشتباه'})).status,400);
});

test('purchase quote approval needs the assigned reviewer and shopping write access',async()=>{
  const f=fixture();
  f.payload.contacts=[{id:'reviewer',phones:['0912']}];
  const task={id:'buy',type:'خرید',hasPreInvoice:true,approvalContactId:'other',updatedAt:1,
    purchaseQuote:{supplierId:'vendor',number:'1',date:'1405/06/01',amount:120,files:[{id:'file'}]}};
  f.payload.tasks=[{id:'w',kind:'work',workTasks:[task]}];
  const approve=()=>f.call({action:'approve_purchase_quote',kind:'task',scope:'execution:shopping',workId:'w',updatedAt:1},
    '/api/v1/projects/p/execution-approvals/buy/handoff');
  f.setPermissions({modules:{'execution:shopping':'view'}});
  assert.equal((await approve()).status,403);
  f.setPermissions({modules:{'execution:shopping':'edit'}});
  assert.equal((await approve()).status,403);
  task.approvalContactId='reviewer';
  const response=await approve();
  assert.equal(response.status,200);
  assert.equal(response.result.entity.purchaseQuoteApproval.votes[0].contactId,'reviewer');
  assert.equal(response.result.entity.completed,undefined);
  assert.equal((await approve()).status,409);
});

test('workspace saves cannot manufacture purchase quote approval or bypass the order gate',()=>{
  const task={id:'buy',type:'خرید',hasPreInvoice:true,approvalContactId:'reviewer',
    purchaseQuote:{supplierId:'vendor',number:'1',date:'1405/06/01',amount:120,files:[{id:'file'}]}};
  const current={tasks:[{id:'w',workTasks:[task]}]};
  const forged={...task,purchaseQuoteApproval:{key:'forged',votes:[{contactId:'reviewer'}]}};
  const withTask=row=>({tasks:[{id:'w',workTasks:[row]}]});
  assert.equal(preservePurchaseQuoteApprovals(current,withTask(forged)).tasks[0].workTasks[0].purchaseQuoteApproval,undefined);
  const purchaseOrder={supplierId:'vendor',deliveryDate:'1405/06/10',lines:[{itemId:'line',quantity:1}]};
  assert.throws(()=>preservePurchaseQuoteApprovals(current,withTask({...forged,purchaseOrder})),{statusCode:409});
  assert.doesNotThrow(()=>preservePurchaseQuoteApprovals(current,withTask({...task,purchaseOrder,hasPreInvoice:false})));
});

test('finance acceptance unlocks new work before payment and protects dependent approvals',async()=>{
  const f=fixture();
  const paymentDestination=addStatementDestination(f);
  Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
  f.payload.contractAddenda=[{id:'a',parentContractId:'c',amount:20,accountingStatus:'accepted'}];
  const act=async(n,action,options={})=>{
    const id='statement-00000000-0000-4000-8000-00000000000'+n;
    const record=f.payload.contractStatusReports?.find(item=>item.id===id);
    f.setPermissions({modules:{contracts:'create','accounting-contracts':'create'}});
    return f.call({action,version:record?.handoffVersion||0,updatedAt:record?.updatedAt||0,...options},
      '/api/v1/projects/p/statements/'+id+'/handoff');
  };
  const create={contractId:'c',statementType:'interim',date:'1405/08/26',amount:30,paymentDestination};
  const approve=async n=>{
    assert.equal((await act(n,'send_finance')).status,200);
    assert.equal((await act(n,'approve_finance')).status,200);
  };
  assert.equal((await act(1,'save_statement',create)).status,200);
  assert.equal((await act(2,'save_statement',create)).status,400);
  await approve(1);
  const second=await act(2,'save_statement',{...create,amount:20});
  assert.equal(second.result.contract.netAmount,20);
  assert.equal(second.result.contract.cumulativeAmount,50);
  assert.equal((await act(1,'revoke_finance',{reason:'اصلاح'})).status,409);
  await approve(2);
  assert.equal((await act(3,'save_statement',{...create,amount:20,addendumId:'a'})).status,200);
  await approve(3);
  assert.equal((await act(3,'record_payment',{amount:20})).status,200);
  assert.equal((await act(1,'record_payment',{amount:10})).status,200);
  const {contractStatementTotals,statementDue}=await import('../../src/domain/contractStatements.js');
  const totals=contractStatementTotals(f.payload,f.payload.contracts[0],{combined:true});
  assert.equal(totals.remaining,50);
  assert.equal(totals.payable,40);
  assert.deepEqual(f.payload.contractStatusReports.map(statementDue),[20,20,0]);
});

async function sendSaved(f,path,extra={}){
  const record=path?f.payload.contractStatusReports[0]:f.payload.contracts[0];
  return f.call({action:'send_finance',version:record.handoffVersion,updatedAt:record.updatedAt,...extra},path);
}
test('default routing waits for manual send after signature without recording payment',async()=>{
  const f=fixture();
  delete f.payload.settings;
  const signed=await f.call({action:'save_signed',version:0,updatedAt:1,files:[file]});
  assert.equal(signed.status,200);
  assert.ok(!signed.result.contract.accountingStatus);
  const sent=await sendSaved(f);
  assert.equal(sent.status,200);
  assert.equal(sent.result.contract.accountingStatus,'accepted');
  assert.equal(sent.result.contract.signedBy.id,'member');
  assert.equal(sent.result.contract.accountingDecision.actor.id,'system');
  assert.equal(f.payload.contracts[0].paidAmount,undefined);
});

test('automatic routing never authorizes payment by an unassigned financial writer',async()=>{
  const f=fixture();
  delete f.payload.settings;
  Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
  const path='/api/v1/projects/p/statements/statement-00000000-0000-4000-8000-000000000003/handoff';
  const saved=await f.call({action:'save_statement',contractId:'c',statementType:'interim',
    date:'1405/08/26',amount:40,paymentDestination:addStatementDestination(f),version:0,updatedAt:0},path);
  assert.equal(saved.status,200);
  assert.ok(!saved.result.contract.accountingStatus);
  const sent=await sendSaved(f,path);
  assert.equal(sent.status,200);
  const record=sent.result.contract;
  assert.equal(record.accountingStatus,'accepted');
  assert.equal(record.paidAmount||0,0);
  f.setPermissions({modules:{'accounting-contracts':'full'}});
  const pay=()=>f.call({action:'record_payment',amount:10,version:record.handoffVersion,updatedAt:record.updatedAt},path);
  for(const ids of [[],['other']]){
    f.payload.contracts[0].financeContactIds=ids;
    assert.equal((await pay()).status,403);
    assert.equal(f.commits,2);
  }
  f.payload.contracts[0].financeContactIds=['reviewer'];
  assert.equal((await pay()).status,200);
  assert.equal(f.payload.contractStatusReports[0].paidAmount,10);
});

test('late receipt on a settled statement preserves payment and audits authorized edits',async()=>{
  const f=fixture();
  delete f.payload.settings;
  Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
  const id='statement-00000000-0000-4000-8000-000000000003';
  const path='/api/v1/projects/p/statements/'+id+'/handoff';
  assert.equal((await f.call({action:'save_statement',contractId:'c',statementType:'interim',
    date:'1405/08/26',amount:40,paymentDestination:addStatementDestination(f),version:0,updatedAt:0},path)).status,200);
  assert.equal((await sendSaved(f,path)).status,200);
  f.setPermissions({modules:{contracts:'view',accounting:'full','accounting-contracts':'full'}});
  const current=()=>f.payload.contractStatusReports[0];
  const act=async(action,fields)=>(await f.call({action,version:current().handoffVersion,updatedAt:current().updatedAt,...fields},path)).status;
  for(const amount of [15,25])assert.equal(await act('record_payment',{amount}),200);
  const at=current().payments[1].at;
  let stored;
  f.storage.put=async(key,metadata)=>{stored={key,metadata};};
  f.storage.metadata=async key=>key===stored?.key?stored.metadata:null;
  const handler=createFileUploadHandler({pool:f.pool,sessionSecret:'s',storage:f.storage});
  const upload=async()=>{
    let status;
    const request=Readable.from([Buffer.from('%PDF-1.7\nexample')]);
    request.method='POST';request.headers={authorization:'Bearer token'};
    await handler(request,{writeHead(code){status=code;},end(){}},new URL('http://local/api/v1/projects/p/files/advance-receipts/'+id+'?name=receipt.pdf'));
    return status;
  };
  f.payload.contracts[0].financeContactIds=['other'];
  assert.equal(await act('edit_payment',{paymentIndex:1,amount:20}),403);
  assert.equal(await upload(),403);
  f.payload.contracts[0].financeContactIds=['reviewer'];
  assert.equal(await upload(),201);
  const receipts=[stored.metadata.id];
  assert.equal(await act('edit_payment',{paymentIndex:1,receipts}),200);
  assert.equal(current().paidAmount,40);
  assert.equal(current().payments.length,2);
  assert.equal(current().payments[1].at,at);
  const event=current().approvalHistory.at(-1);
  assert.equal(event.action,'edit_payment');
  assert.equal(event.actor.id,'member');
  assert.deepEqual(event.receiptIds,receipts);
  assert.equal(await act('edit_payment',{paymentIndex:0,receipts}),400);
  assert.notEqual(await act('edit_payment',{paymentIndex:1,amount:26}),200);
  assert.equal(await act('edit_payment',{paymentIndex:1,amount:20}),200);
  assert.equal(current().paidAmount,35);
  assert.equal(current().financeHistory.at(-1).previousAmount,25);
  assert.equal(current().payments[1].receipts[0].id,receipts[0]);
});

test('payment sources require assigned finance write access and each installment keeps its own source',async()=>{
  const settings={accounts:[{id:'bank',kind:'bank',title:'بانک',accountNumber:'1122334455'},
    {id:'cash',kind:'cash',title:'صندوق'}],
    cards:[{id:'card',accountId:'bank',last4:'1234',fingerprint:'secret'}],
    custodians:[{id:'person',contactId:'reviewer',accountIds:['cash'],cardIds:['card']}]};
  const f=fixture(settings);
  delete f.payload.settings;
  Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
  const path='/api/v1/projects/p/statements/statement-00000000-0000-4000-8000-000000000003/handoff';
  assert.equal((await f.call({action:'save_statement',contractId:'c',statementType:'interim',
    date:'1405/08/26',amount:40,paymentDestination:addStatementDestination(f),version:0,updatedAt:0},path)).status,200);
  assert.equal((await sendSaved(f,path)).status,200);
  const current=()=>f.payload.contractStatusReports[0];
  const act=(action,fields)=>f.call({action,version:current().handoffVersion,updatedAt:current().updatedAt,...fields},path);
  const pay=source=>act('record_payment',{amount:20,source});
  f.setPermissions({modules:{contracts:'full','accounting-contracts':'view'}});
  assert.equal((await act('payment_sources')).status,403);
  assert.equal((await pay({accounts:'cash'})).status,403);
  f.setPermissions({modules:{'accounting-contracts':'full'}});
  f.payload.contracts[0].financeContactIds=[];
  assert.equal((await act('payment_sources')).status,403);
  f.payload.contracts[0].financeContactIds=['reviewer'];
  const list=await act('payment_sources');
  assert.equal(list.status,200);
  assert.doesNotMatch(JSON.stringify(list.result),/1122334455|secret/);
  assert.equal((await pay()).status,400);
  assert.equal((await pay({accounts:'cash',cards:'card'})).status,400);
  assert.equal((await pay({accounts:'bank',custodians:'person'})).status,400);
  const card={accounts:'bank',cards:'card',custodians:'person'};
  settings.cards[0].active=false;
  assert.equal((await pay(card)).status,400);
  settings.cards[0].active=true;
  assert.equal((await pay(card)).status,200);
  assert.equal((await pay({accounts:'cash',custodians:'person'})).status,200);
  assert.deepEqual(current().payments.map(p=>p.source.accountId),['bank','cash']);
  assert.equal(current().paidAmount,40);
});

test('dated installments commit together and edits and voids target one payment',async()=>{
  const f=fixture();
  delete f.payload.settings;
  Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
  const id='statement-00000000-0000-4000-8000-000000000003';
  const path='/api/v1/projects/p/statements/'+id+'/handoff';
  assert.equal((await f.call({action:'save_statement',contractId:'c',statementType:'interim',
    date:'1404/01/01',amount:40,paymentDestination:addStatementDestination(f),version:0,updatedAt:0},path)).status,200);
  assert.equal((await sendSaved(f,path)).status,200);
  const current=()=>f.payload.contractStatusReports[0];
  const act=async(action,fields)=>(await f.call({action,version:current().handoffVersion,updatedAt:current().updatedAt,...fields},path)).status;
  const first={amount:15,paymentDate:'1404/02/03',receipts:['one']};
  const second={amount:25,paymentDate:'1404/02/01',receipts:['two']};
  f.storage.metadata=async key=>({id:key.split('/').pop(),projectId:'p',recordId:id,category:'advance-receipts',uploadedBy:'member'});
  const pay=changes=>act('record_payment',{payments:[first,{...second,...changes}]});
  f.setPermissions({modules:{contracts:'full','accounting-contracts':'view'}});
  assert.equal(await pay(),403);
  f.setPermissions({modules:{'accounting-contracts':'full'}});
  assert.equal(await pay({amount:26}),409);
  assert.equal(await pay({paymentDate:'1404/08/31'}),400);
  assert.equal(await pay({receipts:['one']}),400);
  assert.equal(f.commits,2);
  assert.equal(await pay(),200);
  assert.equal(current().paidAmount,40);
  assert.deepEqual(current().payments.map(p=>[p.paymentDate,p.receipts[0].id]),[[first.paymentDate,'one'],[second.paymentDate,'two']]);
  const at=current().payments[1].at;
  assert.equal(await act('edit_payment',{paymentIndex:1,paymentDate:'1404/02/02'}),200);
  assert.equal(current().payments[1].at,at);
  assert.equal(current().financeHistory.at(-1).previousDate,second.paymentDate);
  assert.equal(await act('void_statement_payment',{paymentIndex:0,reason:'واریزی تکراری'}),200);
  assert.equal(current().paidAmount,25);
  assert.equal(current().payments[0].paymentDate,'1404/02/02');
  assert.equal(current().financeHistory.at(-1).payment.receipts[0].id,'one');
});

test('only owner can trash an unpaid approved statement without dependent documents',async()=>{
  const id='statement-00000000-0000-4000-8000-000000000003';
  for(const [account,patch,dependent,status] of [
    ['member',{},false,409],['owner',{paidAmount:1},false,409],
    ['owner',{payments:[{amount:1}]},false,409],['owner',{},true,409],['owner',{},false,200]
  ]){
    const f=fixture(undefined,account);
    f.setPermissions({modules:{contracts:'full'}});
    const record={id,contractId:'c',statementType:'interim',sequence:1,status:'final',approvalStatus:'approved',
      accountingStatus:'accepted',accountingPackage:{contract:{}},netAmount:40,...patch};
    f.payload.contractStatusReports=[record];
    if(dependent)f.payload.contractStatusReports.push({...record,id:'next',sequence:2});
    const response=await f.call({action:'delete_statement',owner:true,version:0,updatedAt:0},'/api/v1/projects/p/statements/'+id+'/handoff');
    assert.equal(response.status,status);
    if(account==='member')assert.match(response.result.message,/مالک پروژه/);
    if(patch.paidAmount || patch.payments)assert.match(response.result.message,/پرداخت ثبت شده/);
    assert.equal(f.commits,status===200?1:0);
    if(status===200){
      const deleted=f.payload.contractStatusReports[0];
      assert.equal(deleted.trashed,true);
      assert.equal(deleted.deletedBy,'owner');
      assert.equal(deleted.approvalHistory.at(-1).action,'delete_statement');
    }
  }
});

test('owner deletion covers all contract document types and respects addendum links',async()=>{
  for(const [statementType,paymentPurpose] of [['final'],['retention-release'],['advance'],['advance','on-account'],[null]]){
    const addendum=!statementType;
    const id=(addendum?'addendum':'statement')+'-00000000-0000-4000-8000-000000000003';
    const collection=addendum?'contractAddenda':'contractStatusReports';
    const path='/api/v1/projects/p/'+(addendum?'addenda':'statements')+'/'+id+'/handoff';
    const body={action:addendum?'delete_addendum':'delete_statement',version:0,updatedAt:0};
    for(const account of ['member','owner']){
      const f=fixture(undefined,account);
      f.setPermissions({modules:{contracts:'full'}});
      const doc={id,status:'final',approvalStatus:'approved',accountingStatus:'accepted',accountingPackage:{contract:{}},
        ...(addendum?{parentContractId:'c'}:{statementType,paymentPurpose,contractId:'c'})};
      f.payload[collection]=[doc];
      if(addendum){
        f.payload.contractStatusReports=[{id:'child',contractId:'c',addendumId:id,status:'draft'}];
        assert.equal((await f.call(body,path)).status,409);
        f.payload.contractStatusReports[0].trashed=true;
      }
      doc.paidAmount=10;
      assert.equal((await f.call(body,path)).status,409);
      doc.paidAmount=0;
      assert.equal((await f.call(body,path)).status,account==='owner'?200:409);
      assert.equal(!!f.payload[collection][0].trashed,account==='owner');
    }
  }
});

test('manual submission validates missing destination, with either review policy',async()=>{
  for(const documents of [true,false]){
    const f=fixture();
    f.payload.settings.contractFinanceReview.documents=documents;
    Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted'});
    const bank=addStatementDestination(f);
    const path='/api/v1/projects/p/statements/statement-00000000-0000-4000-8000-000000000003/handoff';
    const saved=await f.call({action:'save_statement',contractId:'c',statementType:'interim',
      date:'1405/08/26',amount:40,version:0,updatedAt:0},path);
    assert.equal(saved.status,200);
    assert.equal(saved.result.contract.accountingStatus,null);
    assert.equal((await sendSaved(f,path)).status,400);
    assert.equal((await sendSaved(f,path,{paymentDestination:{...bank,account:'fake'}})).status,400);
    const result=await sendSaved(f,path,{paymentDestination:bank});
    assert.equal(result.status,200);
    assert.equal(result.result.contract.accountingStatus,documents?'sent':'accepted');
    assert.equal(result.result.contract.accountingPackage.contract.paymentDestination.account,bank.account);
    assert.equal(result.result.contract.sentToAccountingBy.id,'member');
  }
});

test('owner revision preserves installments, rejects underpayment and restarts review',async()=>{
  for(const role of ['owner','member']){
    const f=fixture(undefined,role);
    f.setPermissions({modules:{contracts:'full'}});
    Object.assign(f.payload.contracts[0],{amount:100,accountingStatus:'accepted',approvalContactIds:['reviewer']});
    const id='statement-00000000-0000-4000-8000-000000000003';
    const payments=[{amount:10,at:1}];
    f.payload.contractStatusReports=[{id,contractId:'c',statementType:'interim',status:'final',approvalStatus:'approved',
      stageAmount:40,netAmount:40,accountingStatus:'accepted',sentToAccountingAt:1,accountingPackage:{contract:{}},payments,paidAmount:10}];
    const edit=amount=>f.call({action:'save_statement',statementType:'interim',owner:true,
      date:'1405/08/26',amount,version:0,updatedAt:0},'/api/v1/projects/p/statements/'+id+'/handoff');
    assert.equal((await edit(9)).status,400);
    const result=await edit(50);
    if(role==='member'){assert.equal(result.status,400);assert.equal(f.commits,0);continue;}
    assert.equal(result.status,200);
    const doc=result.result.contract;
    assert.deepEqual(doc.payments,payments);
    assert.equal(doc.accountingStatus,null);
    assert.equal(doc.approvalStatus,'pending');
    assert.equal(doc.approvalHistory.at(-1).before.netAmount,40);
    assert.equal(doc.approvalHistory.at(-1).after.netAmount,50);
  }
});

test('owner can revise submitted addenda, final statements, retention releases and both advance kinds',async()=>{
  for(const [type,extra] of [['addendum',{}],['final',{}],['retention-release',{amount:5}],
      ['advance',{advanceRowKey:'advance-row',amount:20}],['advance',{paymentPurpose:'on-account',amount:20}]]){
    const addendum=type==='addendum';
    const id=(addendum?'addendum':'statement')+'-00000000-0000-4000-8000-000000000003';
    const path='/api/v1/projects/p/'+(addendum?'addenda':'statements')+'/'+id+'/handoff';
    const f=fixture(undefined,'owner');
    Object.assign(f.payload.contracts[0],{contractNo:'CTR-1',amount:100,accountingStatus:'accepted',retentionPercent:10,
      advanceRows:[{id:'advance-row',pricingMode:'agreed',agreedPrice:100}]});
    const old={id,sequence:2,status:'final',approvalStatus:'approved',accountingStatus:'accepted',sentToAccountingAt:1,accountingPackage:{contract:{}}};
    if(addendum)f.payload.contractAddenda=[{...old,parentContractId:'c',type:'other'}];
    else f.payload.contractStatusReports=[
      {id:'first',contractId:'c',sequence:1,statementType:'interim',accountingStatus:'accepted',stageAmount:100,retentionAmount:10},
      {...old,contractId:'c',statementType:type,paymentPurpose:extra.paymentPurpose}];
    const fields=addendum?{action:'save_addendum',type:'other',contractDate:'1405/08/26'}:
      {action:'save_statement',statementType:type,date:'1405/08/26',...extra};
    const result=await f.call({...fields,note:'اصلاح',version:0,updatedAt:0},path);
    assert.equal(result.status,200,type+' '+result.result.message);
    const doc=result.result.contract;
    assert.equal(doc.note,'اصلاح');
    assert.equal(doc.accountingStatus,null);
    assert.equal(doc.approvalHistory.at(-1).action,'edit_document');
  }
});
