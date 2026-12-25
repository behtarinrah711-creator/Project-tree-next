import test from 'node:test';
import assert from 'node:assert/strict';


const workflow=card=>card.children.find(node=>node.className.split(' ').includes('contract-workflow-panel'));
const stages=card=>workflow(card)?.children[0].children[0];
const make=tag=>({tag,children:[],dataset:{},className:'',
  append(...children){this.children.push(...children);},
  appendChild(child){this.append(child);},
  prepend(child){this.children=[child,...this.children.filter(node=>node!==child)];},
  replaceChildren(...children){this.children=children;},
  setAttribute(){},
  addEventListener(type,fn){this[type]=fn;},
  remove(){},
});

test('saved addenda use the contract card layout and their own status, number and history',async()=>{
  const oldWindow=globalThis.window;
  globalThis.window={location:{hash:'',search:''}};
  const {renderContractAddenda}=await import('./contractAddendaView.js');
  const {projectRepository}=await import('../../data/projectRepository.js');
  const {contactApi}=await import('../../domain/contactApi.js');
  const old=[oldWindow,globalThis.document,projectRepository.find,contactApi.lookup];
  const parent={id:'c',contractNo:'CTR-1',contractorId:'person',projectItemPath:'تصفیه خانه / فونداسیون',status:'final'};
  const draft={id:'a',parentContractId:'c',contractNo:'CTR-1-A01',createdAt:1000,isDraft:true,
    approvalHistory:[{action:'create',at:1000,actor:{name:'سازنده الحاقیه'}}]};
  const accepted={...draft,isDraft:false,status:'final',approvalStatus:'approved',accountingStatus:'accepted',
    signedAt:2000,sentToAccountingAt:3000,amount:100,
    accountingPackage:{contract:{parentDocument:parent},signedFiles:[{id:'file'}]},
    financeHistory:[{action:'approve_finance',at:4000,actor:{name:'مالی'}}]};
  const project={id:'p',settings:{contractFinanceReview:{contracts:true,documents:true}},tasks:[],contracts:[parent],contractAddenda:[draft]};
  globalThis.document={createElement:make};
  projectRepository.find=()=>project;
  contactApi.lookup=()=>({firstName:'جواد',lastName:'قریشی'});
  try{
    for(const finance of [false,true]){
      project.contractAddenda=[finance?accepted:draft];
      const body=make('div');
      renderContractAddenda(body,'p',{finance});
      const card=body.children[0].children.at(-1);
      const [heading,status]=card.children;
      assert.equal(heading.className,'contract-card-heading');
      assert.equal(typeof heading.onclick,'function');
      assert.equal(heading.children[0].tabIndex,0);
      let menuClickStopped=false;
      heading.children[2].onclick({stopPropagation(){menuClickStopped=true;}});
      assert.ok(menuClickStopped);
      assert.deepEqual(heading.children.map(node=>node.className),['contract-main','contract-created','contract-actions','contract-card-visible-actions']);
      assert.deepEqual(heading.children[0].children.map(node=>node.textContent),
        ['الحاقیه قرارداد پیمانکاری جواد قریشی','CTR-1-A01']);
      assert.equal(status.children[0].textContent,finance?'وضعیت: تأیید شده توسط بخش مالی':'وضعیت: ناقص');
      assert.equal(status.children.at(-1).textContent,'مشاهده قرارداد اصلی');
      const progress=stages(card);
      if(finance){
        assert.equal(progress,undefined);
        assert.equal(status.className,'contract-workflow-row contract-workflow-row--signed-addendum');
        assert.deepEqual(status.children.slice(1).map(node=>node.textContent),['نسخه امضا شده الحاقیه','مشاهده قرارداد اصلی']);
        assert.equal(typeof status.children[1].onclick,'function');
        assert.ok(!card.children.some(node=>node.className.includes('contract-signed-section')));
      }else{
        assert.equal(workflow(card),card.children[2]);
        assert.equal(progress.children.find(node=>node.dataset.step==='completed').children[0].disabled,false);
        assert.equal(progress.children.filter(node=>node.className.includes('is-complete')).length,1);
      }
      assert.equal(card.children.at(-1).className,'contract-history');
    }
    project.contractAddenda=[{...accepted,accountingStatus:'rejected',sentToAccountingAt:null,signedAt:null,
      signedFiles:accepted.accountingPackage.signedFiles,financeRejection:{reason:'اسکن ناقص است'}}];
    for(const finance of [false,true]){
      const body=make('div');
      renderContractAddenda(body,'p',{finance});
      const card=body.children[0].children.at(-1);
      const toolbar=card.children[1];
      const status=toolbar.children.find(node=>node.className.includes('contract-status-badge'));
      assert.equal(status.textContent,'وضعیت: توسط مالی رد شد');
      assert.ok(status.className.includes('is-unapproved'));
      if(!finance){
        assert.ok(toolbar.children.some(node=>node.textContent==='نسخه امضاشده الحاقیه'));
        assert.ok(toolbar.children.some(node=>node.textContent==='لغو اعلام تکمیل' && node.className.includes('danger')));
        const progress=stages(card);
        assert.ok(progress.children.at(-1).className.includes('is-rejected'));
      }
    }
    project.contractAddenda=[{...accepted,accountingStatus:'sent',signedFiles:accepted.accountingPackage.signedFiles}];
    for(const readOnly of [false,true]){
      if(readOnly)window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view',accounting:'full'}}}};
      const body=make('div');
      renderContractAddenda(body,'p');
      const card=body.children[0].children.at(-1);
      const toolbar=card.children[1];
      assert.equal(toolbar.children[0].textContent,'نسخه امضاشده الحاقیه');
      assert.ok(toolbar.children.some(node=>node.textContent==='وضعیت: ارسال شده به مالی'));
      assert.ok(toolbar.children.some(node=>node.textContent==='مشاهده قرارداد اصلی'));
      const withdraw=toolbar.children.find(node=>node.textContent==='× پس گرفتن از مالی');
      assert.equal(!!withdraw,!readOnly);
      if(withdraw)assert.ok(withdraw.className.includes('danger'));
      assert.ok(!card.children.some(node=>node.className.includes('contract-signed-section')));
    }
    delete window.KarhaSaosaWorkspaceAccess;
    window.firebase={auth:()=>({currentUser:{uid:'reviewer',phoneNumber:'0912'}})};
    project.contacts=[{id:'reviewer-contact',phones:['0912']}];
    const ready={...draft,status:'final',isDraft:false,contractApproverContactIds:['reviewer-contact']};
    const pending={...ready,id:'pending',approvalStatus:'pending',approvalContactIds:['reviewer-contact'],approvedContactIds:[],submittedBy:{id:'reviewer'}};
    project.contractAddenda=[ready,pending];
    const body=make('div');
    renderContractAddenda(body,'p');
    const [list]=body.children;
    assert.equal(body.children.length,1);
    assert.equal(list.children.length,2);
    const readyBadge=list.children[0].children[1].children[0];
    assert.equal(readyBadge.textContent,'وضعیت: در انتظار تأیید');
    assert.ok(readyBadge.className.includes('is-incomplete'));
    const legacyCard=list.children[0];
    assert.ok(!legacyCard.children.some(row=>row.children.some(node=>['اعلام تکمیل','تأیید الحاقیه'].includes(node.textContent))));
    const menuActions=card=>{
      const toolbar=card.children[0].children.find(node=>node.className==='contract-card-visible-actions');
      const wrap=toolbar.children.at(-1);
      wrap.children[0].onclick({stopPropagation(){}});
      const strip=toolbar.children.find(node=>node.className==='contract-action-strip');
      return [...strip.children.filter(node=>node.textContent==='ویرایش').map(node=>node.textContent), ...wrap.children.find(node=>node.className==='nb-project-menu').children.map(node=>node.title)];
    };
    assert.deepEqual(menuActions(legacyCard),['ویرایش','خروجی','حذف']);
    assert.deepEqual(menuActions(list.children[1]),['خروجی']);
    const pendingCard=list.children[1];
    assert.ok(!pendingCard.children.some(row=>row.children.some(node=>node.textContent==='تأیید الحاقیه')));
    const withdraw=pendingCard.children[1].children.find(node=>node.textContent==='× پس گرفتن از مسئول تأیید');
    assert.ok(withdraw?.className.includes('danger'));
    window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'view'}}}};
    renderContractAddenda(body,'p');
    assert.equal(body.children.length,1);
    assert.deepEqual(menuActions(body.children[0].children[0]),['خروجی']);
    assert.ok(body.children[0].children.every(card=>!card.children.some(row=>row.children.some(node=>node.textContent==='تأیید الحاقیه'))));
    delete window.KarhaSaosaWorkspaceAccess;
    project.contacts.push({id:'first',name:'مسئول اول',phones:['0913']});
    project.contacts[0].name='مسئول دوم';
    project.contractAddenda=[{...pending,approvalContactIds:['first','reviewer-contact'],approvedContactIds:['first']}];
    renderContractAddenda(body,'p');
    assert.equal(body.children.length,1);
    const card=body.children[0].children[0];
    assert.deepEqual(card.children.find(node=>node.className.includes('contract-addendum-reviewers')).children.map(node=>node.textContent),
      ['مسئول اول · تأیید کرد','مسئول دوم · در انتظار تأیید']);
    const approvalStep=stages(card).children.find(node=>node.dataset.step==='approved');
    assert.ok(!approvalStep.className.includes('is-complete'));
    project.contractAddenda=[draft,{...ready,id:'deleted',trashed:true}];
    window.KarhaSaosaWorkspaceAccess={p:{role:'member',permissions:{modules:{contracts:'create'}}}};
    renderContractAddenda(body,'p');
    assert.equal(body.children[0].children.length,1);
    assert.deepEqual(menuActions(body.children[0].children[0]),['ویرایش','خروجی']);
  }finally{[globalThis.window,globalThis.document,projectRepository.find,contactApi.lookup]=old;}
});

test('finance approval shows a failed save on the card and rerenders an accepted addendum after a successful save',async t=>{
  const original={window:globalThis.window,document:globalThis.document};
  t.after(()=>Object.assign(globalThis,original));
  const parent={id:'c',contractNo:'CTR-1',amount:1000,financeContactIds:['reviewer']};
  const addendum={id:'addendum-00000000-0000-4000-8000-000000000001',parentContractId:'c',contractNo:'CTR-1-A01',
    createdAt:1,updatedAt:10,handoffVersion:2,status:'final',approvalStatus:'approved',amount:100,accountingStatus:'sent',
    sentToAccountingAt:9,accountingPackage:{contract:{amount:100,parentDocument:parent},signedFiles:[]}};
  const accepted={...addendum,accountingStatus:'accepted',updatedAt:11,handoffVersion:3};
  const projects=[{id:'p',contacts:[{id:'reviewer',phone:'0912'}],contracts:[parent],contractAddenda:[addendum]}];
  const permissions={p:{role:'member',permissions:{modules:{'accounting-contracts':'full'}}}};
  globalThis.window={
    location:{hash:'',search:''},
    localStorage:{getItem:()=>JSON.stringify({token:'test',phone:'0912',expiresAt:Date.now()+60000})},
    KarhaAppData:{getProjects:()=>projects,setProjects:value=>value},
    KarhaSaosaWorkspaceAccess:permissions,
    dispatchEvent(){},
  };
  const controls=Object.fromEntries(['confirmOverlay','confirmText','confirmOkBtn','confirmCancelBtn'].map(id=>
    [id,{classList:new Set(['hidden'])}]));
  controls.confirmOverlay.classList.remove=controls.confirmOverlay.classList.delete;
  globalThis.document={createElement:tag=>({...make(tag),remove(){
    if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);
  },appendChild(child){child.parent=this;this.children.push(child);}}),getElementById:id=>controls[id]};
  const {installConfirmBindings}=await import('../../ui/confirm.js');
  const {renderAccountingContracts}=await import('../accounting/accountingContracts.js');
  installConfirmBindings({documentRef:document});
  const mock=t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.equal(url,'/api/v1/projects/p/addenda/'+addendum.id+'/handoff');
    assert.deepEqual(JSON.parse(request.body),{action:'approve_finance',version:2,updatedAt:10});
    return mock.mock.callCount()===0
      ? {ok:false,json:async()=>({message:'ارتباط قطع شد؛ دوباره تلاش کنید'})}
      : {ok:true,json:async()=>({contract:accepted})};
  });

  const body=make('div');
  renderAccountingContracts(body,'p');
  const list=body.children.find(node=>node.className==='contract-list');
  assert.equal(list.children.length,1);
  const documents=list.children[0].children.find(node=>node.className==='contract-addenda-row');
  assert.equal(documents.children[1].hidden,false);
  assert.equal(documents.children[1].children.at(-1).className,'contract-row');
  const {renderAddendumCard}=await import('./contractAddendaView.js');
  const card=()=>renderAddendumCard(projects[0],projects[0].contractAddenda[0],()=>renderAccountingContracts(body,'p'),true);
  let detail=card();
  const actions=()=>detail.children.find(node=>node.className.includes('contract-finance-actions'));
  parent.financeContactIds=['another-person'];
  assert.equal(card().children.find(node=>node.className.includes('contract-finance-actions')).children.length,0);
  parent.financeContactIds=['reviewer'];
  const approve=actions().children[0];
  assert.equal(approve.textContent,'تأیید الحاقیه');
  const confirmApproval=async()=>{
    approve.onclick();
    assert.equal(controls.confirmOverlay.classList.has('hidden'),false);
    controls.confirmOkBtn.onclick();
    await new Promise(resolve=>setImmediate(resolve));
  };

  await confirmApproval();
  assert.equal(projects[0].contractAddenda[0].accountingStatus,'sent');
  assert.equal(actions().children.at(-1).textContent,'ارتباط قطع شد؛ دوباره تلاش کنید');
  assert.equal(approve.disabled,false);

  await confirmApproval();
  assert.equal(mock.mock.callCount(),2);
  assert.equal(projects[0].contractAddenda[0].accountingStatus,'accepted');
  detail=card();
  assert.equal(detail.children[1].children[0].textContent,'وضعیت: تأیید شده توسط بخش مالی');
  assert.ok(!actions().children.some(node=>node.textContent==='تأیید الحاقیه'));
  assert.match(detail.children[2].textContent,/جمع الحاقیه‌های تأییدشده: ۱۰۰ تومان/);

  permissions.p.permissions.modules['accounting-contracts']='view';
  projects[0].contractAddenda=[addendum];
  renderAccountingContracts(body,'p');
  detail=card();
  assert.equal(actions().children.length,0);
});

test('addendum document stages are visible, with one metadata line and approval actions only in the inbox',async t=>{
  const original={window:globalThis.window,document:globalThis.document};
  t.after(()=>Object.assign(globalThis,original));
  const parent={id:'c',contractNo:'CTR-1',projectItemPath:'ساختمان / نما'};
  const addendum={id:'a',parentContractId:'c',contractNo:'CTR-1-A01',type:'extra',contractDate:'1405/09/08',
    amount:100,status:'final',createdAt:1000,updatedAt:10,handoffVersion:2,approvalStatus:'pending',
    approvalContactIds:['reviewer'],approvedContactIds:[],approvalHistory:[
      {action:'complete',at:1000,actor:{name:'تکمیل‌کننده'}},
      {action:'approve',at:2000,actor:{name:'تأییدکننده'}},
    ]};
  const project={id:'p',settings:{contractFinanceReview:{contracts:true,documents:true}},contracts:[parent],contractAddenda:[addendum],contacts:[{id:'reviewer',phones:['0912']}]};
  const permissions={p:{role:'member',permissions:{modules:{contracts:'full',accounting:'full'}}}};
  globalThis.window={
    location:{hash:'',search:''},KarhaSaosaWorkspaceAccess:permissions,
    localStorage:{getItem:()=>JSON.stringify({token:'test',phone:'0912',expiresAt:Date.now()+60000})},
    KarhaAppData:{getProjects:()=>[project],setProjects:([updated])=>Object.assign(project,updated)},
    firebase:{auth:()=>({currentUser:{uid:'actor',phoneNumber:'0912'}})},
    dispatchEvent(){},
  };
  globalThis.document={createElement:make};
  const {renderContractDocuments}=await import('./contractDocumentsView.js');
  const {renderAddendumCard}=await import('./contractAddendaView.js');
  const documents=renderContractDocuments(project,parent);
  const card=documents.children[1].children.at(-1);
  assert.equal(workflow(card).children[0].hidden,false);
  assert.deepEqual(card.children[0].children[0].children.map(node=>node.className),['contract-title','contract-meta contract-number']);
  assert.match(card.children[0].children[0].children[1].textContent,/کارهای اضافی \| ۱۰۰ تومان \|/);
  assert.equal(stages(card).children.find(node=>node.dataset.step==='finance').children[0].disabled,true);

  let approved=0;
  const inboxApproval={action:{textContent:'تأیید الحاقیه',click:()=>approved++},reject:async()=>{}};
  function stageSheet(approval,step='approved'){
    let root;
    const card=renderAddendumCard(project,addendum,()=>{},false,approval,{nested:true,openStageSheet:({body})=>{
      root=make('div');root.classList=new Set();body(root);
    }});
    stages(card).children.find(node=>node.dataset.step===step).children[0].onclick({stopPropagation(){}});
    return root;
  }
  const approvalControls=approval=>stageSheet(approval).children.find(node=>node.className==='contract-addendum-toolbar')?.children || [];
  const history=(step)=>stageSheet(undefined,step).children[0].children.slice(1)
    .map(entry=>entry.children[0].children[1].textContent);
  const approvedHistory=stageSheet().children[0];
  assert.ok(approvedHistory.className.includes('contract-history--titled'));
  assert.equal(approvedHistory.children[0].textContent,'تاریخچه');
  assert.equal(approvedHistory.children[0].hidden,false);
  assert.deepEqual(approvedHistory.children[1].children[0].children.at(-1).children.map(node=>node.tag),['span','bdi']);
  assert.deepEqual(history('approved'),['تأییدکننده']);
  assert.deepEqual(history('completed'),['تکمیل‌کننده']);
  // Even the assigned reviewer with full access cannot act from the source card.
  assert.equal(approvalControls().length,0);
  permissions.p.permissions.modules.contracts='view';
  assert.equal(approvalControls().length,0);
  permissions.p.permissions.modules.contracts='full';
  const [approve,reject]=approvalControls(inboxApproval);
  assert.equal(approve.textContent,'تأیید الحاقیه');
  assert.equal(reject.textContent,'رد کردن');
  assert.equal(approved,0);
  // The stage uses the real inbox control rather than deriving approval from the card.
  approve.click();
  assert.equal(approved,1);
});
