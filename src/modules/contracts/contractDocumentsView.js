import {financeCategory} from '../../domain/contractLifecycle.js';
import { isAddendumVisibleInFinance } from '../../domain/contractHandoff.js';
import { projectRepository } from '../../data/projectRepository.js';
import { canCreateAddendumFromContract } from '../../domain/contractAddenda.js';
import { statementsFor, isOnAccountPayment } from '../../domain/contractStatements.js';
import { canWriteProjectModule } from '../roleManagement/permissionState.js';
import { openWbsSheet } from '../wbs/wbsSheet.js';
import { openAddendumForContract, renderAddendumCard } from './contractAddendaView.js';
import { openStatementForm, renderStatementCard, statementTypes } from './contractStatementsView.js';

const number=new Intl.NumberFormat('fa-IR');
function button(label,classes,action){
  const control=document.createElement('button');
  control.type='button';control.textContent=label;control.className='contract-review-action '+classes;
  control.onclick=event=>{event.stopPropagation();action();};
  return control;
}

export function renderContractDocuments(project,contract,{onChanged=()=>{},reviewOnly=false,finance=false,financeFilter,approvals=new Map()}={}){
  const row=document.createElement('section');row.className='contract-addenda-row';
  const toolbar=document.createElement('div');toolbar.className='contract-addenda-row-toolbar';
  const matches=item=>!financeFilter || financeCategory(item)===financeFilter;
  const visibleStatements=source=>statementsFor(source,contract.id).filter(item=>!finance ||
    matches(item) && ['sent','accepted','rejected'].includes(item.accountingStatus));
  const list=document.createElement('div');list.className='contract-addenda-children';list.hidden=!approvals.size && !(project.contractAddenda||[]).some(item=>!item.trashed && String(item.parentContractId)===String(contract.id) && (!finance || (matches(item) && isAddendumVisibleInFinance(item)))) && !visibleStatements(project).length;
  const current=()=>projectRepository.find(project.id)||project;
  const toggle=button('','contract-addenda-toggle',()=>{list.hidden=!list.hidden;paint(current());});
  const changed=()=>{if(row.isConnected)paint(current());onChanged();};
  const created=()=>{list.hidden=false;changed();};
  function paint(source){
    const addenda=(source.contractAddenda||[]).filter(item=>!item.trashed && (!finance || (matches(item) && isAddendumVisibleInFinance(item))) && String(item.parentContractId)===String(contract.id));
    const statements=visibleStatements(source);
    toggle.textContent='اسناد ('+number.format(addenda.length+statements.length)+')';
    toggle.setAttribute('aria-expanded',String(!list.hidden));
    if(list.hidden)return;
    const groups=[
      ['الحاقیه‌ها',addenda,item=>renderAddendumCard(source,item,changed,finance,reviewOnly?(approvals.get(item.id)||{}):undefined,{nested:true})],
      ['صورت‌وضعیت‌ها',statements.filter(item=>!['retention-release','advance'].includes(item.statementType)),item=>renderStatementCard(source,contract,item,changed,reviewOnly?(approvals.get(item.id)||{}):undefined,{finance})],
      ['پیش‌پرداخت‌ها',statements.filter(item=>item.statementType==='advance' && !isOnAccountPayment(item)),item=>renderStatementCard(source,contract,item,changed,reviewOnly?(approvals.get(item.id)||{}):undefined,{finance})],
      ['علی‌الحساب‌ها',statements.filter(isOnAccountPayment),item=>renderStatementCard(source,contract,item,changed,reviewOnly?(approvals.get(item.id)||{}):undefined,{finance})],
      ['آزادسازی حسن انجام کار',statements.filter(item=>item.statementType==='retention-release'),item=>renderStatementCard(source,contract,item,changed,reviewOnly?(approvals.get(item.id)||{}):undefined,{finance})],
    ];
    list.replaceChildren();
    for(const [label,records,render] of groups){
      if(!records.length)continue;
      const heading=document.createElement('h3');heading.className='contract-meta contract-project-path';heading.textContent=label;
      list.append(heading,...[...records].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).map(render));
    }
    if(!list.children.length){
      const empty=document.createElement('p');empty.className='contract-meta';empty.textContent='هنوز سندی ثبت نشده است.';
      list.append(empty);
    }
  }
  toolbar.append(toggle);
  const writable=!contract.closedAt && !finance && !reviewOnly && canWriteProjectModule(project.id,'contracts');
  const addendum=writable && canCreateAddendumFromContract(contract,project);
  const statement=writable && contract.accountingStatus==='accepted';
  if(addendum || statement)toolbar.append(button('ثبت سند','contract-addendum-create',()=>{
    const source=current();
    const latest=(source.contracts||[]).find(item=>String(item.id)===String(contract.id))||contract;
    if(!canWriteProjectModule(project.id,'contracts')){
      window.KarhaLegacy?.showToast?.('دسترسی ثبت سند برای این پروژه را ندارید.');
      return;
    }
    const options=[];
    if(canCreateAddendumFromContract(latest,source))options.push(['الحاقیه',()=>openAddendumForContract(project.id,contract.id,created)]);
    if(latest.accountingStatus==='accepted')for(const [type,label] of statementTypes){
      options.push([['retention-release','advance','on-account'].includes(type)?label:'صورت‌وضعیت '+label,()=>openStatementForm(source,latest,created,null,type)]);
    }
    if(!options.length){
      window.KarhaLegacy?.showToast?.('در وضعیت فعلی قرارداد، ثبت سند در دسترس نیست.');
      return;
    }
    openWbsSheet({title:'انتخاب نوع سند',showSave:false,reuseHistoryOnReplace:true,historyKey:'contract-document-type:'+contract.id,
      body(root){
        root.classList.add('contract-status-sheet');
        const choices=document.createElement('div');choices.className='workspace-option-list contract-document-options';
        choices.append(...options.map(([label,action])=>button(label,'workspace-option',()=>{
          try{action();}
          catch(error){
            console.error('Could not open contract document form',error);
            window.KarhaLegacy?.showToast?.('فرم سند باز نشد. صفحه را به‌روز کنید و دوباره تلاش کنید.');
          }
        })));
        root.append(choices);
      },
    });
  }));
  row.append(toolbar,list);
  paint(project);
  return row;
}
