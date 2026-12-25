import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={location:{hash:'',search:''}};
const {renderContractSignedSection}=await import('./contractSignedView.js');
const {contractProgressSteps}=await import('./contractProgressView.js');
class Node{constructor(tag){this.tag=tag;this.children=[];this.classList={add(){}};}appendChild(node){this.children.push(node);return node;}append(...nodes){this.children.push(...nodes);}}
const documentRef={createElement:tag=>new Node(tag)};
const labels=node=>node.children.filter(c=>c.tag==='button').map(c=>c.textContent);
const project={id:'p',settings:{contractFinanceReview:{contracts:true,documents:true}}};
const file={id:'f',name:'signed.jpg',mime:'image/jpeg'};
test('incomplete and approved cards offer the appropriate separate attachment and finance actions',()=>{
  globalThis.document=documentRef;
  let c={id:'c',status:'draft',isDraft:true};
  assert.equal(renderContractSignedSection(project,c),null);
  c={id:'c',status:'final',approvalStatus:'approved',contractApproverContactIds:[]};
  assert.deepEqual(labels(renderContractSignedSection(project,c)),['افزودن عکس یا PDF قرارداد']);
  c={...c,signedAt:1,signedFiles:[file]};
  assert.deepEqual(labels(renderContractSignedSection(project,c)),['نسخه امضاشده قرارداد','ارسال به واحد مالی','بازگشت برای ویرایش']);
  assert.deepEqual(contractProgressSteps(c,project).map(s=>s.done),[true,true,true,false,false]);
  c={...c,sentToAccountingAt:2,accountingStatus:'sent',accountingPackage:{contract:{...c},signedFiles:[file]}};
  assert.deepEqual(labels(renderContractSignedSection(project,c)),['پس‌گرفتن از مالی','نسخه امضاشده قرارداد']);
  assert.deepEqual(contractProgressSteps(c,project).map(s=>s.done),[true,true,true,true,false]);
});
test('read-only project members cannot see mutation actions on signed or finance cards',()=>{
  globalThis.document=documentRef;window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view'}}}};
  const c={id:'c',status:'final',approvalStatus:'approved',signedAt:1,signedFiles:[file]};
  assert.deepEqual(labels(renderContractSignedSection(project,c)),['نسخه امضاشده قرارداد']);
  assert.equal(renderContractSignedSection(project,{...c,signedFiles:[]}),null);
  assert.deepEqual(labels(renderContractSignedSection(project,{...c,accountingStatus:'sent',sentToAccountingAt:2,accountingPackage:{contract:c}},{finance:true})),['نسخه امضاشده قرارداد']);
  delete window.KarhaSaosaWorkspaceAccess;
});

test('returned legacy contracts show their printed copies while fresh drafts have no inactive upload message',()=>{
 globalThis.document=documentRef;
 assert.equal(renderContractSignedSection(project,{id:'new',status:'draft',isDraft:true}),null);
 const returned={id:'c',status:'draft',isDraft:true,accountingStatus:'rejected',signedFiles:[],accountingPackage:{signedFiles:[file]}};
 const section=renderContractSignedSection(project,returned);
 assert.deepEqual(labels(section),['نسخه امضاشده قرارداد']);
 assert.ok(!section.children.some(node=>String(node.textContent).includes('فایل ذخیره شده')));
 assert.ok(!section.children.some(node=>String(node.textContent).includes('پس از تکمیل')));
});

test('recompleted contracts can resend the same signed copy when their content is unchanged',()=>{
  globalThis.document=documentRef;
  const previous={id:'c',title:'قرارداد',contractNo:'CTR-1',status:'final',approvalStatus:'approved',signedAt:10,signedFiles:[file]};
  const returned={...previous,signedAt:null,accountingStatus:'rejected',accountingPackage:{contract:previous,signedFiles:[file]}};
  assert.deepEqual(labels(renderContractSignedSection(project,returned)),['نسخه امضاشده قرارداد','ارسال به واحد مالی','بازگشت برای ویرایش']);
  assert.deepEqual(contractProgressSteps(returned,project).map(s=>s.done),[true,true,true,false,false]);
  for(const contract of [{...returned,approvalStatus:'pending'},{...returned,title:'نسخه اصلاحی'},{...returned,signedFiles:[{...file,id:'replacement'}]}]){
    assert.deepEqual(labels(renderContractSignedSection(project,contract)),['نسخه امضاشده قرارداد']);
  }
  window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view',accounting:'full'}}}};
  try{
    assert.deepEqual(labels(renderContractSignedSection(project,returned)),['نسخه امضاشده قرارداد']);
  }finally{delete window.KarhaSaosaWorkspaceAccess;}
});

test('stage-scoped actions keep upload, send and withdrawal separate',()=>{
 globalThis.document=documentRef;
 const signed={id:'c',status:'final',approvalStatus:'approved',signedAt:1,signedFiles:[file]};
 assert.deepEqual(labels(renderContractSignedSection(project,signed,{stage:'signed'})),['نسخه امضاشده قرارداد','بازگشت برای ویرایش']);
 assert.deepEqual(labels(renderContractSignedSection(project,signed,{stage:'finance'})),['ارسال به واحد مالی']);
 const sent={...signed,accountingStatus:'sent',sentToAccountingAt:2,accountingPackage:{contract:signed,signedFiles:[file]}};
 assert.deepEqual(labels(renderContractSignedSection(project,sent,{stage:'finance'})),['پس‌گرفتن از مالی']);
 window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view',accounting:'full'}}}};
 try{
   assert.equal(renderContractSignedSection(project,signed,{stage:'finance'}),null);
   assert.equal(renderContractSignedSection(project,sent,{stage:'finance-approved'}),null);
 }finally{delete window.KarhaSaosaWorkspaceAccess;}
});

test('signed upload opens one sheet with the uploader and no return or status controls',async()=>{
 const {openContractSignedUpload}=await import('./contractSignedView.js');
 const previous=[globalThis.document,globalThis.MutationObserver,globalThis.window];
 let opened=0,options,uploadOptions;
 const root=new Node('div');
 globalThis.document={...documentRef,body:new Node('body')};
 globalThis.window={location:{hash:'',search:''}};
 globalThis.MutationObserver=class{observe(){}disconnect(){}};
 const openSheet=value=>{opened++;options=value;value.body(root);return {isConnected:true,classList:{add(){}}};};
 const mountUploader=(body,value)=>{uploadOptions=value;body.appendChild(new Node('uploader'));return {isBusy:()=>true,destroy(){}};};
 try{
   openContractSignedUpload(project,{id:'c',status:'final',approvalStatus:'approved'},{openSheet,mountUploader});
   assert.equal(opened,1);assert.equal(options.showSave,true);
   assert.equal(options.title,'بارگذاری نسخه امضاشده قرارداد');
   assert.deepEqual(root.children.map(node=>node.tag),['uploader']);
   assert.equal(uploadOptions.readOnly,false);
   assert.equal(options.onSave(),false);
   root.children=[];
   window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view',accounting:'full'}}}};
   openContractSignedUpload(project,{id:'c',status:'final',approvalStatus:'approved',signedFiles:[file]},{openSheet,mountUploader});
   assert.equal(options.showSave,false);assert.equal(uploadOptions.readOnly,true);
   assert.equal(options.onSave(),false);
   assert.deepEqual(root.children.map(node=>node.tag),['uploader']);
   root.children=[];
   openContractSignedUpload(project,{id:'a',parentContractId:'c',status:'final',approvalStatus:'approved',
     signedFiles:[file],approvalHistory:[{action:'add_signed',at:1,actor:{name:'بارگذار'}},{action:'approve',at:2,actor:{name:'تأییدکننده'}}]},
   {openSheet,mountUploader,historyActions:['add_signed']});
   assert.deepEqual(root.children.map(node=>node.tag),['details','uploader']);
   assert.equal(root.children[0].children.length,2);
   assert.equal(root.children[0].children[1].children[0].children[1].textContent,'بارگذار');
 }finally{[globalThis.document,globalThis.MutationObserver,globalThis.window]=previous;}
});
