import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={location:{hash:'',search:''}};
const {projectRepository}=await import('../../data/projectRepository.js');
const {approvalNavigationRow,pendingApprovals,renderPendingApprovals}=await import('./pendingApprovals.js');

const actor={uid:'user',phoneNumber:'0912'};
const windowFor=modules=>({firebase:{auth:()=>({currentUser:actor})},KarhaSaosaWorkspaceAccess:{p:{role:'member',permissions:{modules}}}});
const record={status:'final',approvalStatus:'pending',approvalContactIds:['me','other'],approvedContactIds:[]};
const project={
  id:'p',contacts:[{id:'me',phones:['0912']}],
  contracts:[{...record,id:'contract'},{...record,id:'already',approvedContactIds:['me'],approvalHistory:[{action:'approve',at:1700000000000,actor:{contactId:'me'}}]}],
  contractAddenda:[{...record,id:'addendum',parentContractId:'contract'}],
  tasks:[{id:'work',kind:'work',workTasks:[
    {id:'buy',type:'خرید',approvalContactId:'me',completionState:'pending_approval'},
    {id:'exec',type:'اجرا',approvalContactId:'me',completionState:'pending_approval'},
    {id:'other',type:'اجرا',approvalContactId:'other',completionState:'pending_approval'},
  ]}],
};

test('the inbox counts only the current reviewer’s pending items in each separate category',()=>{
  const {assigned,groups,count}=pendingApprovals(project,windowFor({contracts:'view','execution:shopping':'full','execution:today':'create'}));
  assert.equal(assigned,true);
  assert.equal(count,4);
  assert.equal(groups[0].title,'قراردادها');
  assert.deepEqual(groups.map(group=>[group.id,group.writable,group.items.map(item=>item.id)]),[
    ['addenda',false,['contract','addendum']],['shopping',true,['buy']],['execution',true,['exec']],
  ]);
  const restricted=pendingApprovals(project,windowFor({contracts:'none','execution:today':'full'}));
  assert.deepEqual(restricted.groups.map(group=>group.items.length),[0,0,1]);
  assert.equal(pendingApprovals(project,windowFor({})).assigned,false);
  assert.equal(pendingApprovals({...project,contacts:[]},windowFor({contracts:'full'})).assigned,false);
});

test('an approval navigation row shows its title, count and arrow and opens its category',()=>{
  const make=tag=>({tag,children:[],append(...children){this.children.push(...children);},setAttribute(){}});
  let opened=false;
  const row=approvalNavigationRow({createElement:make},'خریدها',1,()=>{opened=true;});
  const empty=approvalNavigationRow({createElement:make},'اجرا',0,()=>{}).children[1].children[0];
  assert.equal(empty.textContent,'۰');
  assert.equal(empty.className,'approval-option-count is-zero');
  assert.equal(row.children[0].children[0].textContent,'خریدها');
  assert.equal(row.children[1].children[0].textContent,'۱');
  assert.equal(row.children[1].children[0].className,'approval-option-count');
  assert.match(row.children[1].children[1].innerHTML,/<svg/);
  row.onclick();
  assert.equal(opened,true);
});

test('the approval inbox renders the original cards with only review controls',()=>{
  class Element {
    constructor(tag){
      this.tag=tag;this.children=[];this.dataset={};this.className='';this.ownerDocument=documentRef;
      this.classList={add:className=>{this.className+=' '+className;}};
    }
    append(...children){this.children.push(...children);}
    appendChild(child){this.append(child);}
    replaceChildren(...children){this.children=children;}
    setAttribute(){}
    addEventListener(){}
    querySelector(selector){
      if(selector==='.today-task-primary' && this.innerHTML?.includes('today-task-primary')){
        const primary=new Element('div');
        primary.className='today-task-primary';
        this.append(primary);
        return primary;
      }
      return null;
    }
    nodes(){return [this,...this.children.flatMap(child=>child.nodes())];}
  }
  const documentRef={createElement:tag=>new Element(tag)};
  const old=[globalThis.window,globalThis.document,globalThis.Node,projectRepository.find];
  globalThis.window={...old[0],...windowFor({contracts:'create','execution:today':'create','execution:shopping':'create'})};
  globalThis.document=documentRef;
  globalThis.Node=Element;
  projectRepository.find=()=>project;
  const body=documentRef.createElement('div');
  try{
    renderPendingApprovals(body,'p','approvals-addenda',()=>{});
    const contracts=body.children[2].children;
    assert.equal(contracts.length,1);
    const card=contracts[0];
    assert.equal(card.className,'contract-row');
    assert.equal(card.nodes().find(node=>node.className==='contract-addenda-children').hidden,false);
    assert.equal(card.nodes().filter(node=>node.className.split(' ').includes('today-progress-circle')).length,2);
    assert.ok(card.nodes().some(node=>/^الحاقیه /.test(node.textContent)));
    assert.ok(!card.nodes().some(node=>node.className==='contract-addendum-create'));
    const controls=body.children[1];
    controls.nodes().find(node=>node.dataset.tab==='approved').onclick();
    assert.equal(body.children[2].children.length,1);
    assert.ok(body.children[2].nodes().some(node=>node.textContent?.startsWith('تأیید شما ·')));
    assert.ok(!body.children[2].nodes().some(node=>node.textContent==='تأیید'));
    const approvedEvent={action:'approve',at:1700000000000,actor:{contactId:'me'}};
    const mine={...project.contractAddenda[0],approvalStatus:'approved',approvedContactIds:['me','other'],approvalHistory:[approvedEvent]};
    const source={...project,contracts:project.contracts.map(parent=>parent.id===mine.parentContractId
      ? {...parent,approvalStatus:'approved',approvedContactIds:['me','other'],approvalHistory:[approvedEvent]} : parent),contractAddenda:[
      mine,
      {...mine,id:'signed',signedAt:2},
      {...mine,id:'sent',accountingStatus:'sent'},
      {...mine,id:'former',approvalStatus:'unapproved',approvedContactIds:[]},
      {...mine,id:'someone-else',approvedContactIds:['other']},
      {...mine,id:'partial',approvalStatus:'pending',approvedContactIds:['me']},
    ]};
    projectRepository.find=()=>source;
    renderPendingApprovals(body,'p','approvals-addenda',()=>{});
    const revokeButtons=()=>body.children[2].nodes().filter(node=>node.textContent==='لغو تأیید من');
    assert.equal(revokeButtons().length,2);
    const family=body.children[2].children.find(node=>node.nodes().some(child=>child.textContent==='لغو تأیید من'));
    assert.ok(!family.nodes().some(node=>node.className==='contract-approval-decision'));
    assert.ok(!family.nodes().some(node=>node.textContent==='وضعیت: تأیید شده است'));
    assert.ok(revokeButtons().every(node=>node.className.includes('danger')));
    window.KarhaSaosaWorkspaceAccess.p.permissions.modules.contracts='view';
    renderPendingApprovals(body,'p','approvals-addenda',()=>{});
    assert.equal(revokeButtons().length,0);
    window.KarhaSaosaWorkspaceAccess.p.permissions.modules.contracts='create';
    projectRepository.find=()=>project;
    renderPendingApprovals(body,'p','approvals-addenda',()=>{});
    const search=body.children[1].nodes().find(node=>node.type==='search');
    search.value='ناموجود';search.oninput();
    assert.equal(body.children[2].children[0].className,'mgmt-empty');
    search.value='';search.oninput();
    body.children[1].nodes().find(node=>node.dataset.tab==='pending').onclick();
    for(const [group,css,label] of [
      ['execution','wbs-costline-work','تأیید'],
      ['shopping','shopping-item-card','تأیید خرید'],
    ]){
      renderPendingApprovals(body,'p','approvals-'+group,()=>{});
      const card=body.children[1].children[0];
      assert.ok(card.className.split(' ').includes(css));
      const buttons=card.nodes().filter(node=>node.tag==='button');
      if(group==='execution'){
        assert.ok(card.nodes().some(node=>node.className==='today-table-row today-table-heading'));
        assert.ok(card.nodes().some(node=>node.tag==='span' && node.className.startsWith('today-report-circle')));
        const actions=card.children.at(-1);
        assert.equal(actions.className,'today-card-approval-actions');
        assert.deepEqual(actions.children.map(node=>node.textContent),['تأیید','رد کردن']);
        assert.deepEqual(buttons,[buttons[0],...actions.children]);
      }else{
        assert.match(card.innerHTML,/purchase-summary/);
        assert.doesNotMatch(card.innerHTML,/purchase-operations|purchase-overview|<button/);
        assert.deepEqual(buttons.map(node=>node.textContent),[label]);
      }
    }
    window.KarhaSaosaWorkspaceAccess.p.permissions.modules.contracts='view';
    renderPendingApprovals(body,'p','approvals-addenda',()=>{});
    assert.ok(!body.children[2].nodes().some(node=>node.textContent==='تأیید'));
  }finally{
    [globalThis.window,globalThis.document,globalThis.Node,projectRepository.find]=old;
  }
});

test('shopping inbox routes only submitted rows to the configured default reviewer',async()=>{
  const {submitRequest,approveRequest}=await import('../../domain/wbs/purchaseRequest.js');
  const rules={request:'required',reviewer:'me'};
  const draft={id:'buy',title:'خرید بتن',type:'خرید',purchaseItems:[{id:'a',name:'بتن',quantity:240,unit:'مترمکعب'}]};
  const queue=task=>pendingApprovals({...project,settings:{purchaseRules:rules},tasks:[
    {...project.tasks[0],workTasks:[task]}]},windowFor({'execution:shopping':'full'})).groups.find(g=>g.id==='shopping').items;
  assert.equal(queue(draft).length,0);
  const sent=submitRequest(draft,rules,['a'],1);
  assert.deepEqual(queue(sent).map(i=>[i.id,i.requestReview]),[['buy',true]]);
  assert.equal(queue(approveRequest(sent,rules,{contactId:'me'},2,'اصلاح شود')).length,0);
});

test('project work approver receives their own request only with shopping access',async()=>{
  const {recordAndSend}=await import('../../domain/wbs/purchaseRequest.js');
  const {policyOf}=await import('../../domain/wbs/purchasePolicy.js');
  const settings={purchaseRules:{request:'required',buyer:'other'},projectDetails:{responsibilities:{workApproval:['me']}}};
  const draft={id:'buy',title:'خرید بتن',type:'خرید',executionApproverContactIds:[],assigneeContactId:'other',
    purchaseItems:[{id:'a',name:'بتن',quantity:20,unit:'مترمکعب'}]};
  const sent=recordAndSend(draft,policyOf(settings),['a'],1,{contactId:'me'});
  const data={...project,settings,tasks:[{...project.tasks[0],workTasks:[sent]}]};
  const queue=level=>pendingApprovals(data,windowFor({'execution:shopping':level,'execution:today':'full'}))
    .groups.find(g=>g.id==='shopping');
  assert.equal(queue('none').items.length,0);
  assert.equal(queue('view').writable,false);
  assert.deepEqual(queue('full').items.map(i=>[i.id,i.requestReview]),[['buy',true]]);
});
