import {isWork} from '../../domain/wbs/normalize.js';
import {collectTodayItems,executionWorkKey} from '../../domain/wbs/todayDomain.js';
import {openWbsSheet} from './wbsSheet.js';

export function executionFilterTree(project,day,items=collectTodayItems(project,day,{includeApproved:true})){
  const byWork=new Map();
  for(const item of items){
    const key=String(item.kind==='standalone'?String(item.entity.linkedWbsId||'').replace(/^branch:/,''):item.workId);
    if(!byWork.has(key))byWork.set(key,[]);
    byWork.get(key).push(item);
  }
  function branches(items){
    return (items||[]).filter(item=>item && !item.trashed).flatMap(node=>{
      const own=byWork.get(String(node.id))||[];
      const children=branches(node.subtasks);
      for(const task of own.filter(item=>item.kind==='task')){
        const key=executionWorkKey(task);
        children.push({id:key,title:task.entity.title,children:[],keys:[key]});
      }
      const keys=[...own.filter(item=>item.kind!=='task').map(executionWorkKey),...children.flatMap(child=>child.keys)];
      return keys.length?[{id:'branch:'+node.id,title:node.text||node.title,children,keys}]:[];
    });
  }
  return {id:'',title:'مراحل و کارها',children:branches(project.tasks)};
}

export function searchExecutionBranches(node,query){
  const normalize=value=>String(value??'').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/\u200c/g,' ').trim().toLowerCase();
  const words=normalize(query).split(/\s+/).filter(Boolean);
  const matches=[];
  const visit=(branch,parents)=>branch.children.forEach(child=>{
    const path=[...parents,child.title];
    if(words.every(word=>normalize(path.join(' ')).includes(word)))matches.push({node:child,path});
    visit(child,path);
  });
  visit(node,[]);
  return matches;
}

export function selectableWbsTree(project){
  const taskTree=(tasks,workId,parentId='')=>tasks.filter(task=>task&&!task.trashed && (task.parentTaskId||'')===parentId).map(task=>({
    id:'task:'+workId+':'+task.id,title:task.title||'کار',children:taskTree(tasks,workId,task.id),
  }));
  const walk=nodes=>(nodes||[]).filter(node=>node&&!node.trashed).map(node=>({
    id:'branch:'+node.id,title:node.text||node.title||'بدون عنوان',isWork:isWork(node),children:[
      ...walk(node.subtasks),...taskTree(node.workTasks||[],node.id),
    ],
  }));
  return {id:'',title:'انتخاب مرحله یا کار',children:walk(project.tasks)};
}

export function selectedWbsBranches(tree, ids){
  const wanted=new Set(Array.isArray(ids)?ids:[ids]);
  return searchExecutionBranches(tree,'').filter(({node})=>wanted.has(node.id));
}

function matchingWorkCount(nodes){
  const keys=new Set();
  const visit=node=>{
    if(node.keys)node.keys.forEach(key=>keys.add(key));
    else{
      if((node.id.startsWith('task:') && !node.children.length) ||
        (node.isWork && !node.children.some(child=>child.id.startsWith('task:'))))keys.add(node.id);
      node.children.forEach(visit);
    }
  };
  nodes.forEach(visit);
  return keys.size;
}

export function openExecutionBranchFilter(project,tree,onSelect,selectedBranch=null,{categoryMode=false,stagesOnly=false,selectionMode=false,keepParent=false,canSelect=()=>true,canAddStage=()=>false,onAddStage,multiple=!selectionMode,selectedIds=[]}={}){
  const historyKey=(selectionMode?'wbs-selection:':'execution-branch-filter:')+project.id;
  const stack=[tree];
  let caption,back,search,list,dismiss;
  const draft=new Map(selectedWbsBranches(tree,multiple?selectedIds:selectedBranch?.id).map(({node})=>[node.id,node]));
  if(!multiple && selectedBranch?.id)draft.set(selectedBranch.id,selectedBranch);
  const apply=document.createElement('button');
  apply.type='button';
  apply.className='execution-branch-apply';
  const footer=document.createElement('div');
  footer.className='execution-branch-footer';
  footer.append(apply);
  const format=new Intl.NumberFormat('fa-IR');
  const updateApply=()=>{
    const chosen=[...draft.values()];
    const count=multiple?matchingWorkCount(chosen.length?chosen:tree.children):chosen.length;
    apply.textContent=multiple && selectionMode
      ? (chosen.length?'تأیید انتخاب '+format.format(chosen.length)+' کار':'بدون ارتباط با درخت پروژه')
      :multiple?'نمایش '+format.format(count)+' کار':'تأیید انتخاب';
    apply.disabled=!multiple && !chosen.length;
  };
  apply.onclick=()=>{
    const ids=[...draft.keys()];
    const selected=()=>onSelect(multiple?ids:ids[0]);
    const history=globalThis.window?.KarhaChildHistory;
    // A single selection may open a numpad or another sheet. Finish the picker traversal first.
    if(selectionMode && !multiple && !keepParent && history?.afterFuturePop &&
      history.isOpen?.(historyKey) && window.KarhaBrowserHistory?.go){
      history.afterFuturePop(selected);
      dismiss();
      return;
    }
    dismiss();
    selected();
  };
  const isChecked=nodeId=>draft.has(nodeId) || (multiple && !nodeId && !draft.size);
  const updateSelection=()=>{
    updateApply();
    for(const checkbox of list.querySelectorAll('input[data-branch-id]')){
      checkbox.checked=isChecked(checkbox.dataset.branchId);
    }
  };
  const select=node=>{
    if(!multiple || !node.id)draft.clear();
    if(multiple && selectionMode && draft.has(node.id))draft.delete(node.id);
    else if(node.id || !multiple)draft.set(node.id,node);
    updateSelection();
  };
  function paint(direction=''){
    const current=stack.at(-1);
    caption.textContent=current.title;
    back.textContent=stack.length>1?'→':'×';
    back.setAttribute('aria-label',stack.length>1?'بازگشت':'بستن');
    updateApply();
    list.replaceChildren();
    const buttons=document.createElement('div');
    buttons.className='execution-branch-filter-options'+(direction?' is-'+direction:'');
    const add=(label,detail,action,{hasNext=false,all=false,node}={})=>{
      const button=document.createElement('button');
      button.type='button';button.className='execution-branch-filter-choice'+(all?' is-all':'');
      const text=document.createElement('span');text.textContent=label;
      if(detail){
        const path=document.createElement('small');path.textContent=detail;
        text.append(path);
      }
      const row=document.createElement('div');
      row.className='execution-branch-filter-row'+(all?' is-all':'');
      if(node && canSelect(node)){
        const checkbox=document.createElement('input');
        checkbox.type='checkbox';
        checkbox.setAttribute('aria-label',label);
        checkbox.dataset.branchId=node.id;
        checkbox.checked=isChecked(node.id);
        checkbox.onchange=()=>{
          if(checkbox.checked || (multiple && !node.id))select(node);
          else{draft.delete(node.id);updateSelection();}
        };
        row.append(checkbox);
      }
      button.append(text);
      if(hasNext){
        const arrow=document.createElement('span');arrow.className='workspace-option-arrow';
        arrow.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';arrow.setAttribute('aria-hidden','true');button.append(arrow);
      }
      button.onclick=action;
      row.append(button);
      buttons.append(row);
    };
    const query=search.value.trim();
    const rows=query?searchExecutionBranches(current,query):current.children.map(node=>({node,path:[]}));
    if(!query && canSelect(current))add(selectionMode?(current.id?'انتخاب '+current.title:'بدون ارتباط با درخت پروژه'):(current.id?'همهٔ '+current.title:'همهٔ مراحل و کارها'),'',()=>select(current),{all:true,node:current});
    for(const {node,path} of rows){
      const nested=node.children.length>0 || canAddStage(node);
      if(!nested && !canSelect(node))continue;
      add(node.title,path.slice(0,-1).join(' · '),()=>{
        if(!nested){select(node);return;}
        stack.push(node);search.value='';list.scrollTop=0;paint('forward');
      },{hasNext:nested,node});
    }
    if(!query && onAddStage && canAddStage(current)){
      add(categoryMode?'＋ افزودن دسته':'＋ افزودن مرحله','',()=>onAddStage(current,child=>{
        current.children.push(child);
        paint();
        list.scrollTop=list.scrollHeight;
      }));
    }
    if(!buttons.childElementCount){
      const empty=document.createElement('p');empty.className='empty-state';empty.textContent='موردی پیدا نشد.';
      buttons.append(empty);
    }
    list.append(buttons);
  }
  const sheet=openWbsSheet({
    title:tree.title,keepParent,footer,showSave:false,autoFocus:false,historyKey,
    requestClose(){
      if(stack.length===1){dismiss();return;}
      stack.pop();search.value='';list.scrollTop=0;paint('backward');
    },
    body(root,close){
      dismiss=close;
      root.classList.add('execution-branch-filter');
      search=document.createElement('input');search.type='search';
      search.className='execution-branch-search';
      search.placeholder=categoryMode?'جست‌وجو در دسته‌ها…':stagesOnly?'جست‌وجو در مراحل…':'جست‌وجو در مراحل و کارها…';
      search.setAttribute('aria-label',categoryMode?'جست‌وجو در دسته‌ها':stagesOnly?'جست‌وجو در مراحل':'جست‌وجو در مراحل و کارها');
      search.oninput=()=>{list.scrollTop=0;paint();};
      list=document.createElement('div');list.className='execution-branch-filter-list';
      if(selectedBranch){
        const selected=document.createElement('div');
        selected.className='execution-branch-selection';
        const value=document.createElement('span');
        value.className='execution-details-filter-value';
        value.textContent=selectedBranch.title;
        const clear=document.createElement('button');
        clear.type='button';
        clear.className='execution-details-filter-clear';
        clear.textContent='×';
        clear.setAttribute('aria-label','پاک کردن انتخاب '+selectedBranch.title);
        clear.onclick=()=>{selected.remove();draft.clear();updateSelection();};
        selected.append(value,clear);
        root.append(selected);
      }
      root.append(search,list);
    },
  });
  sheet.classList.add('execution-branch-filter-overlay');
  caption=sheet.querySelector('.sheet-caption');
  back=sheet.querySelector('.close-btn');
  paint();
}
