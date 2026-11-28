import {appRouter} from '../../core/router.js';
import {projectRepository} from '../../data/projectRepository.js';
import {openSearchPicker} from '../../ui/searchPickerAdapter.js';
import {openNumpadGeneric} from '../../ui/numpad.js';
import {openWbsSheet,closeWbsSheet,fieldRow} from '../wbs/wbsSheet.js';
import {IRAN_BANKS,FINANCE_GROUPS,ACTIVE_FINANCE_LABELS,financeDefinitions,financeActive,maskFinancialIdentifier,bankFromCard,bankFromSheba,normalizeSheba,validSheba,validCard} from '../../domain/financialSettings.js';
import {canManageFinancialSettings,requestFinancialSettings} from './client.js';

export {canManageFinancialSettings} from './client.js';
const labels={bank:'حساب بانکی',cash:'صندوق نقدی',company:'شرکت',employer:'کارفرما',personal:'شخصی'};
const otherBank={id:'other',name:'سایر بانک‌ها'};
const banks=[...IRAN_BANKS,otherBank];
const pages={menu:'تنظیمات مالی',accounts:'حساب‌ها و کارت‌ها',custodians:'تنخواه‌داران'};
const errors={
  invalid_financial_contact:'شخص را از مخاطبین همین پروژه انتخاب کنید.',
  invalid_financial_account:'اطلاعات حساب کامل نیست یا حساب بانکی معتبر انتخاب نشده است.',
  invalid_account_number:'شمارهٔ حساب باید عددی باشد.',
  invalid_iban:'شمارهٔ شبای ایران معتبر نیست.',
  invalid_card_number:'شمارهٔ کارت بانکی معتبر نیست.',
  financial_identifier_required:'شمارهٔ حساب یا شبا را وارد کنید.',
  financial_bank_required:'بانک را انتخاب یا نام آن را وارد کنید.',
  financial_bank_mismatch:'بانک کارت یا شبا با بانک انتخاب‌شده هم‌خوان نیست.',
  financial_account_in_use:'این حساب به کارت یا تنخواه‌دار متصل است. ابتدا ارتباط‌ها را بردارید یا حساب را غیرفعال کنید.',
  financial_card_in_use:'این کارت به تنخواه‌دار متصل است. ابتدا ارتباط را بردارید یا کارت را غیرفعال کنید.',
  financial_parent_inactive:'ابتدا حساب متصل به کارت را فعال کنید.',
  duplicate_financial_record:'این مورد قبلاً در همین پروژه ثبت شده است.',
  forbidden_project_financial_settings:'تنظیمات مالی فقط برای ادمین همین پروژه در دسترس است.',
  invalid_financial_reference:'حساب یا کارت انتخاب‌شده دیگر در این پروژه موجود نیست.',
};
const errorText=err=>errors[err?.message]||'ذخیره یا دریافت تنظیمات انجام نشد. دوباره تلاش کنید.';
const find=(rows,id)=>rows.find(row=>row.id===id);
const bankName=record=>record?.bankId==='other'?record.bankName:banks.find(item=>item.id===record?.bankId)?.name;
const contactName=contact=>[contact?.type,contact?.firstName,contact?.lastName].filter(Boolean).join(' ')||contact?.name||'مخاطب';
const nav=(projectId,id)=>appRouter.navigate(projectId,id);
function el(tag,cls,text){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text)node.textContent=text;
  return node;
}
function button(text,cls,fn){
  const node=el('button',cls,text);node.type='button';node.onclick=fn;return node;
}
function notice(text){const box=el('div','role-access-denied',text);box.setAttribute('role','status');return box;}
function option(title,onClick){
  const row=button('','workspace-option',onClick);
  const main=el('span','workspace-option-main');main.append(el('span','workspace-option-title',title));
  const arrow=el('span','workspace-option-arrow');arrow.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
  row.append(main,arrow);return row;
}
function pick(label,items,onSelect,resourceType='other'){
  return openSearchPicker({title:label,listTitle:resourceType==='contact'?'مخاطبین':label,
    contextKey:'financial-settings:'+label,items,onSelect,resourceType,showAdd:false,showStar:false});
}
function titleFor(group,row,project){
  if(group==='accounts')return row.title;
  if(group==='cards')return row.title||'کارت '+row.last4;
  return contactName((project?.contacts||[]).find(item=>String(item.id)===row.contactId));
}
function box(title,description){
  const root=el('section','bank-entry');
  const head=el('div','bank-entry-head');
  head.append(el('strong','bank-entry-title',title));root.append(head);
  if(description)root.append(el('div','workspace-option-meta',description));
  return {root,head};
}
function deny(body){
  body.replaceChildren(notice(errors.forbidden_project_financial_settings));
}

function editor({projectId,group,record,accountId,data,onSaved}){
  const project=projectRepository.find(projectId);
  const contacts=(project?.contacts||[]).filter(c=>!c.trashed).map(c=>({id:String(c.id),name:contactName(c)}));
  const defaultEmployer=String(project?.settings?.projectDetails?.employerId||'');
  const defaults=group==='accounts'?{title:'',kind:'bank',ownerType:'company',ownerId:'',ownerName:'',bankId:'',bankName:'',iban:'',accountNumber:''}
    :group==='cards'?{title:'',accountId,holderId:'',number:''}:{contactId:'',accountIds:[],cardIds:[]};
  const draft={...defaults,...record};
  const form=el('div','bank-grid');
  const error=notice('');error.hidden=true;
  let saving=false;
  const sheet=openWbsSheet({title:(record?'ویرایش ':'افزودن ')+ACTIVE_FINANCE_LABELS[group],
    body:form,historyKey:'financial-settings-editor',autoFocus:false,onSave:()=>{
      if(saving)return false;
      saving=true;sheet.querySelector('.wbs-sheet-save').disabled=true;error.hidden=true;
      requestFinancialSettings(projectId,{group,action:'save',id:record?.id,record:draft})
        .then(next=>{if(sheet.isConnected)closeWbsSheet();onSaved(next);})
        .catch(err=>{error.textContent=errorText(err);error.hidden=false;})
        .finally(()=>{saving=false;sheet.querySelector('.wbs-sheet-save').disabled=false;});
      return false;
    },
  });
  const textField=(label,key)=>{
    const input=el('input','wbs-input');input.type='text';input.autocomplete='off';input.maxLength=100;input.value=draft[key]||'';
    input.oninput=()=>{draft[key]=input.value;};form.append(fieldRow(label,input));
  };
  const select=(label,value,onClick)=>{
    const control=button(value||'انتخاب','wbs-input',onClick);
    control.setAttribute('aria-label',label);form.append(fieldRow(label,control));
  };
  function numberField(label,key,{maxLen,prefix='',validate,after}){
    const refresh=value=>{draft[key]=prefix&&value?normalizeSheba(value):value;after?.();paint();};
    select(label,draft[key]||'وارد کردن یا چسباندن',()=>openNumpadGeneric(draft[key],refresh,{
      suffix:'',prefix,group:false,maxLen,allowPaste:true,validate,rejectOverflowPaste:true,strictNumericPaste:true,
    }));
  }
  const choose=(label,key,options,after)=>select(label,options.find(item=>item.id===draft[key])?.name,()=>pick(label,options,item=>{draft[key]=item.id;after?.();paint();}));
  const person=(label,key)=>select(label,contacts.find(item=>item.id===draft[key])?.name,()=>pick(label,contacts,item=>{draft[key]=item.id;paint();},'contact'));
  function multi(label,key,items){
    form.append(el('strong','wbs-field-label',label));
    const selected=[...draft[key]];
    for(const id of selected){
      const row=box(items.find(item=>item.id===id)?.name||'مورد غیرفعال یا حذف‌شده');
      const x=button('×','bank-remove',()=>window.KarhaLegacy?.openConfirm?.('این اتصال برداشته شود؟',()=>{
        draft[key]=draft[key].filter(value=>value!==id);paint();
      },'برداشتن'));
      x.setAttribute('aria-label','برداشتن اتصال '+row.head.textContent);row.head.append(x);form.append(row.root);
    }
    form.append(button('+ افزودن '+label,'wbs-input',()=>pick(label,items.filter(item=>item.active&&!selected.includes(item.id)),item=>{
      draft[key]=[...draft[key],item.id];paint();
    })));
  }
  function paint(){
    form.replaceChildren();
    if(group==='accounts'){
      textField('عنوان حساب یا صندوق','title');
      if(!record)choose('نوع حساب','kind',[{id:'bank',name:labels.bank},{id:'cash',name:labels.cash}]);
      choose('مالک حساب','ownerType',['company','employer','personal'].map(id=>({id,name:labels[id]})),()=>{
        if(draft.ownerType==='employer')draft.ownerId=defaultEmployer;
      });
      if(draft.ownerType==='company')textField('نام شرکت','ownerName');
      if(draft.ownerType==='personal')person('صاحب حساب','ownerId');
      if(draft.ownerType==='employer'){
        if(draft.ownerId||defaultEmployer){
          const owner=contacts.find(item=>item.id===(draft.ownerId||defaultEmployer));
          form.append(el('p','workspace-option-meta','کارفرما: '+(owner?.name||'مخاطب حذف‌شده')));
        }else form.append(el('p','workspace-option-meta','کارفرما هنوز در مشخصات این پروژه تعریف نشده است.'));
      }
      if(draft.kind==='bank'){
        numberField('شماره حساب','accountNumber',{maxLen:32});
        numberField('شماره شبا','iban',{maxLen:24,prefix:'IR',
          validate:number=>!number||validSheba(number)?'':errors.invalid_iban,
          after:()=>{const match=bankFromSheba(draft.iban);if(match)draft.bankId=match.id;},
        });
        choose('انتخاب بانک','bankId',banks);
        if(draft.bankId==='other')textField('نام بانک','bankName');
        form.append(el('p','workspace-option-meta','بانک از شبای معتبر پیشنهاد می‌شود؛ با شمارهٔ حساب به‌تنهایی، بانک را انتخاب کنید.'));
      }
    }else if(group==='cards'){
      const account=find(data.accounts,draft.accountId);
      form.append(el('p','workspace-option-meta','حساب متصل: '+(account?.title||'—')));
      textField('عنوان کارت (اختیاری)','title');
      if(record)form.append(el('p','workspace-option-meta','شمارهٔ کارت: '+maskFinancialIdentifier(record.last4)));
      else numberField('شماره کارت','number',{maxLen:16,validate:number=>validCard(number)?'':errors.invalid_card_number});
      const issuer=bankFromCard(draft.number)||banks.find(bank=>bank.id===record?.issuerBankId);
      if(issuer)form.append(el('p','workspace-option-meta','بانک کارت: '+issuer.name));
      form.append(el('p','workspace-option-meta','برای شناسایی بعدی فقط چهار رقم آخر کارت نمایش داده می‌شود.'));
      person('دارنده یا تحویل‌گیرندهٔ کارت (اختیاری)','holderId');
    }else{
      person('شخص تنخواه‌دار','contactId');
      multi('حساب مجاز','accountIds',data.accounts.filter(item=>!item.deletedAt).map(item=>({
        id:item.id,name:item.title+' · '+labels[item.ownerType],active:financeActive(item),
      })));
      multi('کارت مجاز','cardIds',data.cards.filter(item=>!item.deletedAt).map(item=>{
        const acc=find(data.accounts,item.accountId);
        return {id:item.id,name:titleFor('cards',item,project)+' · '+(labels[acc?.ownerType]||''),active:financeActive(item)&&financeActive(acc)};
      }));
    }
    form.append(error);
  }
  paint();
}

const routes={menu:'financial-settings',accounts:'financial-settings-accounts',custodians:'financial-settings-custodians'};
let generation=0;
function mount(mode,projectId){
  const body=document.getElementById('financialSettingsPageBody');
  const run=++generation;
  const id=routes[mode];
  const mounted={projectId,moduleId:id};
  if(!body)return mounted;
  body.replaceChildren();
  document.getElementById('financialSettingsTitle').textContent=pages[mode];
  document.getElementById('closeFinancialSettingsPage').onclick=()=>{
    if(window.KarhaBrowserHistory?.back)window.KarhaBrowserHistory.back();
    else nav(projectId,mode==='menu'?'people':routes.menu);
  };
  if(!canManageFinancialSettings(projectId)){deny(body);return mounted;}
  if(mode==='menu'){
    const list=el('div','workspace-option-list');
    list.append(option(pages.accounts,()=>nav(projectId,routes.accounts)),
      option(pages.custodians,()=>nav(projectId,routes.custodians)),
      option('دسترسی‌های مالی',()=>nav(projectId,'role-management')));
    body.append(list);
    return mounted;
  }
  const current=()=>run===generation&&window.KarhaRoute?.projectId===projectId&&window.KarhaRoute?.moduleId===id&&canManageFinancialSettings(projectId);
  function paint(raw){
    if(!current())return;
    const data=financeDefinitions(raw);
    const project=projectRepository.find(projectId);
    const list=el('div','bank-list');
    const error=notice('');error.hidden=true;
    const open=(group,record,accountId)=>editor({projectId,group,record,accountId,data,onSaved:paint});
    let busy=false;
    function mutate(group,row,action){
      if(busy||!current())return;
      busy=true;error.hidden=true;
      list.setAttribute('aria-busy','true');
      requestFinancialSettings(projectId,{group,id:row.id,action}).then(paint).catch(err=>{
        if(current()){error.textContent=errorText(err);error.hidden=false;}
      }).finally(()=>{busy=false;list.removeAttribute('aria-busy');});
    }
    function recordBox(group,row,parentInactive=false){
      const name=titleFor(group,row,project);
      let meta=group==='accounts'?[labels[row.kind],labels[row.ownerType],bankName(row),maskFinancialIdentifier(row.iban||row.accountNumber)]
        :group==='cards'?[maskFinancialIdentifier(row.last4),(row.holderId&&contactName((project?.contacts||[]).find(c=>String(c.id)===row.holderId)))]
          :[row.accountIds.length+' حساب',row.cardIds.length+' کارت'];
      if(!financeActive(row))meta.push('غیرفعال');
      else if(parentInactive)meta.push('حساب متصل غیرفعال است');
      const {root,head}=box(name,[...new Set(meta.filter(Boolean))].join(' · '));
      root.dataset.financialRecord=group;
      const remove=button('×','bank-remove',()=>window.KarhaLegacy?.openConfirm?.('«'+name+'» به حذف‌شده‌ها منتقل شود؟',()=>mutate(group,row,'delete'),'حذف'));
      remove.setAttribute('aria-label','حذف '+name);head.append(remove);
      const actions=el('div','role-member-actions');
      actions.append(button('ویرایش','',()=>open(group,row)),button(financeActive(row)?'غیرفعال‌سازی':'فعال‌سازی','',()=>mutate(group,row,financeActive(row)?'deactivate':'activate')));
      root.append(actions);
      return root;
    }
    if(mode==='accounts'){
      list.append(button('+ افزودن حساب یا صندوق','wbs-input',()=>open('accounts')));
      const rows=data.accounts.filter(row=>!row.deletedAt);
      if(!rows.length)list.append(el('p','role-empty','هنوز حساب یا صندوقی برای این پروژه ثبت نشده است.'));
      for(const row of rows){
        const account=recordBox('accounts',row);
        if(row.kind==='bank'){
          const children=el('div','bank-list');
          for(const card of data.cards.filter(card=>!card.deletedAt&&card.accountId===row.id))children.append(recordBox('cards',card,!financeActive(row)));
          if(financeActive(row))children.append(button('+ افزودن کارت','wbs-input',()=>open('cards',null,row.id)));
          account.append(children);
        }
        list.append(account);
      }
    }else{
      list.append(button('+ افزودن تنخواه‌دار','wbs-input',()=>open('custodians')));
      const rows=data.custodians.filter(row=>!row.deletedAt);
      if(!rows.length)list.append(el('p','role-empty','هنوز تنخواه‌داری برای این پروژه ثبت نشده است.'));
      rows.forEach(row=>list.append(recordBox('custodians',row)));
    }
    body.replaceChildren(list,error);
  }
  function load(){
    body.replaceChildren(el('p','role-empty','در حال دریافت تنظیمات مالی…'));
    requestFinancialSettings(projectId).then(paint).catch(err=>{
      if(current())body.replaceChildren(notice(errorText(err)),button('تلاش مجدد','wbs-input',load));
    });
  }
  load();
  return mounted;
}

export function appendFinancialTrash(container,projectId,isCurrent=()=>true,onRefresh=()=>{}){
  if(!canManageFinancialSettings(projectId))return;
  const refresh=()=>requestFinancialSettings(projectId).then(raw=>{
    if(!container.isConnected||!isCurrent())return;
    const data=financeDefinitions(raw);
    const project=projectRepository.find(projectId);
    const rows=FINANCE_GROUPS.flatMap(group=>data[group].filter(row=>row.deletedAt).map(row=>({group,row})))
      .sort((a,b)=>b.row.deletedAt-a.row.deletedAt);
    container.replaceChildren();
    if(!rows.length){onRefresh(false);return;}
    onRefresh(true);
    container.append(el('h3','wbs-task-form-section','تنظیمات مالی'));
    for(const {group,row} of rows){
      const item=box(titleFor(group,row,project),ACTIVE_FINANCE_LABELS[group]);
      const restore=button('بازگردانی','restore-btn',()=>{
        restore.disabled=true;
        requestFinancialSettings(projectId,{group,id:row.id,action:'restore'}).then(refresh).catch(err=>{
          if(container.isConnected&&isCurrent())item.root.append(notice(errorText(err)));
        }).finally(()=>{restore.disabled=false;});
      });
      item.head.append(restore);container.append(item.root);
    }
  }).catch(()=>{
    if(container.isConnected&&isCurrent())container.replaceChildren(notice('دریافت حذف‌شده‌های مالی انجام نشد.'),button('تلاش مجدد','wbs-input',refresh));
  });
  void refresh();
}

const modules=Object.entries(routes).map(([mode,id])=>({id,title:pages[mode],assignablePermission:false,mount:({projectId})=>mount(mode,projectId)}));
export default modules;
