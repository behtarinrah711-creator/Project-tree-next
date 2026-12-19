import {purchaseStageTree} from '../../domain/wbs/branchingPolicy.js';
import {policyOf,purchaseIssue} from '../../domain/wbs/purchasePolicy.js';
import {purchaseRecordFields} from './purchaseRecord.js';
import {saveIndependentPurchase} from '../../domain/wbs/workTaskApi.js';
import { canManageFinancialSettings, requestFinancialSettings } from '../financialSettings/client.js';
import { financeActive } from '../../domain/financialSettings.js';
import { baselineVersions } from '../../domain/wbs/baseline.js';
import { workMilestoneField } from './stageMilestoneSheet.js';
import { renderWorkFormHistory } from './workFormHistory.js';
import { projectResponsibleIds } from '../projectSettings/projectDetailsDomain.js';
import { responsibleContactPicker } from '../../ui/responsibleContactPicker.js';
import {executionDateRange,flattenDependencyCandidates,jalaliDayNumber,projectInterruptionForecast,projectWithInterruptionEntity,projectWithPlannedSchedule,requiredScheduleStart,scheduleDate,scheduleRangeOf,updatedStartOverride} from '../../domain/wbs/scheduling.js';
import {confirmSaosaWorkspaceSave,isSaosaHost,saosaWorkspaceSaveDiagnostic} from '../../cloud/saosaWorkspaceSync.js';
import {workPath} from '../../domain/wbs/costline.js';
import {findInTree} from '../../domain/wbs/normalize.js';
import {mountFileUploader} from '../files/fileUploader.js';
import {uid} from '../../data/projectFactories.js';
import {appendTaskInformation,appendTaskPanel} from './taskInformation.js';
import {canWriteProjectModule,projectPermissionState} from '../roleManagement/permissionState.js';
import { contactRepository } from '../../data/contactRepository.js';
import { activityRepository } from '../../data/activityRepository.js';
import { projectRepository } from '../../data/projectRepository.js';
import { FOLLOW_UP_WORK_TYPE, ODD_JOB_TYPES, WORK_TYPES, WORK_TYPE_TOGGLES, taskCostOf } from '../../domain/wbs/normalize.js';
import { workTaskApi, affectsSchedule, workFormChanges } from '../../domain/wbs/workTaskApi.js';
import { TASK_PRIORITIES, activeWorkTasks, executionApproverIds, isTaskComplete, normalizePurchasePayment } from '../../domain/wbs/workTaskModel.js';
import { formatJalaliWithWeekday } from '../../ui/jalali.js';
import { toEnglishDigits } from '../../ui/digits.js';
import { openSearchPicker } from '../../ui/searchPickerAdapter.js';
import { openNumpadGeneric } from '../../ui/numpad.js';
import {selectedWbsBranches,selectableWbsTree,openExecutionBranchFilter} from './executionBranchFilter.js';
import { isExpanded, toggleExpanded } from './wbsExpandState.js';
import { closeWbsSheet, fieldRow, openWbsSheet, appendSheetPath } from './wbsSheet.js';
import { predecessorField } from './predecessorField.js';

import { purchaseOrderField } from './purchaseOrderField.js';
import { validatePurchaseItems } from '../../domain/wbs/purchaseItems.js';

const PRIORITY_LABELS = Object.freeze({ low:'بحرانی', normal:'عادی', high:'مهم' });
const TYPE_CLASSES = new Map([
  ['پیمانکار','type-1'], ['خرید','type-2'], ['نیروی کار','type-3'], ['حمل و نقل','type-4'],
  ['خدمات','type-5'], ['پیگیری','type-6'], ['ماشین آلات','type-7'],
  ['کرایه','type-8'], ['سایر','type-9'],
]);
const COUNTERPARTY_LABELS = Object.freeze({
  'پیمانکار':'پیمانکار',
  'خرید':'فروشنده',
  'نیروی کار':'شخص',
  'حمل و نقل':'راننده',
  'خدمات':'ارائه‌دهنده',
  'ماشین آلات':'شخص',
  'کرایه':'اجاره‌دهنده',
});

function escapeHtml(value){
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
  }[char]));
}

function contactName(contact){
  return [contact?.type, contact?.firstName, contact?.lastName].filter(Boolean).join(' ').trim()
    || contact?.name || 'مخاطب';
}


function clearSelection(control,label,clear,hasValue){
  const wrap=document.createElement('div');wrap.className='wbs-clearable-value';
  const button=document.createElement('button');button.type='button';button.className='wbs-selection-clear';
  button.textContent='×';button.setAttribute('aria-label','پاک کردن '+label);
  const paint=()=>{
    button.hidden=!hasValue() || control.disabled;
    wrap.classList.toggle('has-clear',!button.hidden);
  };
  button.onclick=event=>{event.preventDefault();event.stopPropagation();clear();paint();(control.matches('button')?control:control.querySelector('button'))?.focus();};
  wrap.append(control,button);
  return {wrap,paint};
}

function optionButton({ name, value, options, onChange, placeholder = 'انتخاب کنید', clearLabel }){
  const root=document.createElement('div');root.className='wbs-task-option-select';
  const input=document.createElement('input');input.type='hidden';input.name=name;input.value=String(value ?? '');
  const button=document.createElement('button');button.type='button';button.className='wbs-input wbs-task-option-trigger';
  const label=document.createElement('span');
  const arrow=document.createElement('span');arrow.className='wbs-task-option-arrow';arrow.textContent='⌄';
  const menu=document.createElement('div');menu.className='wbs-task-option-menu';menu.setAttribute('role','listbox');
  const close=()=>{menu.classList.remove('open');button.classList.remove('open');};
  let clear;
  const paint=()=>{label.textContent=options.find(item=>String(item.id)===input.value)?.name || placeholder;clear?.paint();};
  options.forEach(item=>{
    const option=document.createElement('button');option.type='button';option.className='wbs-task-option-item';
    option.textContent=item.name;option.dataset.value=String(item.id);
    option.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();input.value=String(item.id);paint();close(); if(onChange) onChange(input.value);});
    menu.appendChild(option);
  });
  button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();const opening=!menu.classList.contains('open');document.querySelectorAll('.wbs-task-option-menu.open').forEach(open=>open.classList.remove('open'));document.querySelectorAll('.wbs-task-option-trigger.open').forEach(open=>open.classList.remove('open'));if(opening){menu.classList.add('open');button.classList.add('open');}});
  button.append(label,arrow);root.append(input,button,menu);
  root.setOption=value=>{input.value=value;paint();};
  if(clearLabel){
    clear=clearSelection(root,clearLabel,()=>{input.value='';close();onChange?.('');paint();},()=>Boolean(input.value));
    clear.wrap.addEventListener('focusin',paint);
  }
  paint();return clear?.wrap||root;
}

export function numericButton(name, value, { money=false, suffix='', onChange, decimal=name==='taskWeight', unit }={}){
  const button=document.createElement('button');
  button.type='button';button.name=name;button.className='wbs-input wbs-inline-number';button.dataset.value=String(value ?? 0);
  const paint=()=>{button.textContent=`${new Intl.NumberFormat('fa-IR',unit?{maximumSignificantDigits:15}:{}).format(Number(button.dataset.value)||0)}${money?' تومان':suffix}`;};
  button.addEventListener('click',()=>{
    openNumpadGeneric(unit?button.dataset.value:'',raw=>{
      if(raw==='')return;
      button.dataset.value=toEnglishDigits(String(raw)).replace(/[^\d.]/g,'');paint();onChange?.(Number(button.dataset.value));
    },{group:money,allowDecimal:decimal,suffix:money?' تومان':unit?.() ? ' '+unit() : suffix,maxLen:unit?15:onChange?5:16});
  });
  paint();return button;
}

function dateField(documentRef, name, label, value, onChange){
  const button = documentRef.createElement('button');
  button.type = 'button'; button.name = name; button.className = 'wbs-input wbs-date-input';
  button.dataset.value = value || '';
  const selection=clearSelection(button,label,()=>{button.dataset.value='';paint();onChange?.();},()=>Boolean(button.dataset.value));
  const paint = () => { button.textContent = button.dataset.value ? formatJalaliWithWeekday(button.dataset.value) : 'انتخاب کنید';selection.paint(); };
  button.repaintDate=paint;
  button.addEventListener('click', () => documentRef.defaultView?.KarhaUI?.openJalaliPicker?.(button.dataset.value, next => {
    button.dataset.value = next; paint(); onChange?.();
  }));
  paint();
  return fieldRow(label, selection.wrap);
}

function renderToggles(container,type,task){
  container.innerHTML = '';
  const toggles=(WORK_TYPE_TOGGLES[type]||[]).filter(toggle=>toggle.key!=='hasContract' && (type!=='پیمانکار' || toggle.key!=='hasProgressReport'));
  if(!toggles.length) return;
  const row = document.createElement('div');
  row.className = 'wbs-toggles-row';
  toggles.forEach(toggle => {
    const label = document.createElement('label');
    label.className = 'wbs-toggle-label';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = toggle.key;
    checkbox.checked = Boolean(task?.[toggle.key]);
    const text = document.createElement('span');
    text.textContent=toggle.label;
    label.append(checkbox, text);
    row.appendChild(label);
  });
  container.appendChild(row);
}

function renderCounterparty(container, { type, contacts, activities, value, onSelect, workId, documentRef }){
  container.replaceChildren();
  const label = COUNTERPARTY_LABELS[type];
  if(!label) return;
  const button = documentRef.createElement('button');
  button.type = 'button'; button.name = 'taskCounterparty'; button.className = 'wbs-input';
  button.dataset.value = value || '';
  const select = id => {button.dataset.value=String(id);onSelect(button.dataset.value);paint();};
  const selection=clearSelection(button,label,()=>select(''),()=>type==='پیمانکار' && Boolean(button.dataset.value));
  const paint = () => {
    const selected = contacts.find(contact => String(contact.id) === String(button.dataset.value));
    button.textContent = selected ? contactName(selected) : type === 'پیمانکار' ? 'انتخاب کنید' : `انتخاب ${label}`;
    selection.paint();
  };
  button.addEventListener('click', () => openSearchPicker({
    title:`انتخاب ${label}`, listTitle:'مخاطبین', selectedTitle:`${label} منتخب`,
    contextKey:`wbs-task-counterparty:${workId}`,
    items:[
      ...(type === 'پیمانکار' && button.dataset.value ? [{id:'',name:'حذف انتخاب پیمانکار'}] : []),
      ...contacts.map(contact => {
        const name = contactName(contact);
        if(type !== 'پیمانکار' || !Array.isArray(contact.activities)) return { id:contact.id, name };
        const activityNames = contact.activities
          .map(id => activities.find(activity => String(activity.id) === String(id))?.name)
          .filter(Boolean);
        return { id:contact.id, name:activityNames.length ? `${name} (${activityNames.join('، ')})` : name };
      }),
    ],
    resourceType:'contact', showStar:false, showAdd:true,
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      window.KarhaApp?.modules?.get('people')?.openContactForm?.(null,{pickerMode:true,onCreated:created=>{
        contacts.push(created);select(created.id);
      }});
    },
    onSelect:selected=>select(selected.id),
  }));
  paint();
  container.appendChild(fieldRow(label, selection.wrap));
}

function renderActivity(container,{activities,value,onSelect,workId,documentRef}){
  const button=documentRef.createElement('button');
  button.type='button';button.name='taskActivity';button.className='wbs-input';button.dataset.value=value || '';
  const select=id=>{button.dataset.value=String(id);onSelect(button.dataset.value);paint();};
  const selection=clearSelection(button,'فعالیت',()=>select(''),()=>Boolean(button.dataset.value));
  const paint=()=>{
    const selected=activities.find(activity=>String(activity.id)===String(button.dataset.value));
    button.textContent=selected?.name || 'انتخاب کنید';
    selection.paint();
  };
  button.addEventListener('click',()=>openSearchPicker({
    title:'انتخاب فعالیت',listTitle:'فعالیت‌ها',selectedTitle:'فعالیت منتخب',
    contextKey:`wbs-task-activity:${workId}`,
    items:[{id:'',name:'بدون فعالیت'},...activities.map(activity=>({id:activity.id,name:activity.name||'فعالیت'}))],
    resourceType:'activity',showStar:false,showAdd:true,
    onAdd:()=>{
      window.KarhaSearchTemplate?.close(false);
      window.KarhaApp?.modules?.get('activities')?.openActivityForm?.({pickerMode:true,onCreated:created=>{
        activities.push(created);select(created.id);
      }});
    },
    onSelect:selected=>select(selected.id),
  }));
  paint();container.appendChild(fieldRow('فعالیت',selection.wrap));
}

export function workFormResponsibleIds(project,task,{contractLocked=false}={}){
  const emptyRoles=task?.clearedResponsibilityRoles || [];
  const resolve=(role,ids,locked=false)=>ids.length || locked || task?.isSubwork || emptyRoles.includes(role)
    ? [...ids] : projectResponsibleIds(project,role);
  const assignees=task?.assigneeContactIds?.length?task.assigneeContactIds
    :task?.assigneeContactId?[String(task.assigneeContactId)]:[];
  return {
    followUp:resolve('followUp',assignees),
    finance:resolve('finance',task?.financeContactIds || []),
    workApproval:resolve('workApproval',executionApproverIds(task),task?.completionState==='pending_approval'),
    contractApproval:resolve('contractApproval',task?.contractApproverContactIds || [],contractLocked),
  };
}

async function confirmDetailSave(projectId,workId,saved,patch){
  try{
    const snapshot=await confirmSaosaWorkspaceSave();
    const project=snapshot?.projects?.find(row=>String(row.id)===String(projectId));
    const confirmed=findInTree(project?.tasks||[],workId)?.item.workTasks?.find(row=>String(row.id)===String(saved.id));
    if(confirmed?.updatedAt>saved.updatedAt)return;
    if(!confirmed || confirmed.updatedAt!==saved.updatedAt ||
        Object.keys(patch).some(key=>JSON.stringify(confirmed[key])!==JSON.stringify(saved[key]))){
      throw new Error(saosaWorkspaceSaveDiagnostic() || 'work_edit_not_confirmed');
    }
  }catch{
    window.KarhaUI?.showToast?.('ذخیرهٔ تغییرات «'+saved.title+'» در سرور تأیید نشد. اتصال و اطلاعات کار را بررسی کنید.');
  }
}

let taskPanelSequence=0;
function taskForm({ promotion=null, purchaseEntry=null, fromTree=false, fromGantt=false, insertion=null, projectId, work, task = null, onChanged, readOnly=false, canDelete=true, saveStandalone, purchaseSection='', keepParent=false }){
  const projectDefaults = projectRepository.find(projectId);
  if(!promotion && task && !saveStandalone)task=workTaskApi.get(projectId,work.id,task.id) || task;
  const path=workPath(projectDefaults?.tasks,work.id);
  const editing = Boolean(task) && !promotion;
  const canSee=key=>projectPermissionState(projectId,[key]).visible;
  const ganttSchedule=fromGantt && canSee('planning:timeline');
  const purchaseSchedule=!saveStandalone && !fromGantt && !task?.isSubwork && (purchaseEntry || task?.type==='خرید' || !task && fromTree)
    && canWriteProjectModule(projectId,'planning:timeline');
  const showSchedule=ganttSchedule || purchaseSchedule || !!saveStandalone;
  const scheduleRevisions=editing && !saveStandalone && showSchedule?flattenDependencyCandidates(projectDefaults?.tasks).flatMap(row=>
    (row.item.executionHistory||[]).flatMap(event=>
      [...(event.scheduleImpactHistory||[]),event.scheduleImpact].filter(Boolean).flatMap(revision=>{
        const dates=row.id===String(task.id)?revision:revision.affectedRows?.find(value=>value.id===String(task.id));
        return dates?[{...dates,at:revision.at||event.at,reason:event.reason}]:[];
      }))).sort((a,b)=>b.at-a.at):[];
  const forecast=editing && canSee('planning:timeline')?projectInterruptionForecast(projectDefaults):null;
  const projected=forecast && flattenDependencyCandidates(forecast.project.tasks).find(row=>row.id===String(task.id))?.item;
  const actualFinish=editing?executionDateRange(task)?.end:null;
  const locked=Boolean(projected?.scheduleStart && projected.scheduleEnd && (
    task.baselineStart && task.baselineEnd || task.updatedSchedule || forecast.starts.has(String(task.id)) ||
    projected.scheduleStart!==task.scheduleStart || projected.scheduleEnd!==task.scheduleEnd));
  const stopped=locked && forecast.starts.has(String(task.id));
  const subwork=task?.isSubwork===true;
  const parentTaskId=task?.parentTaskId||'';
  const documentRef = document;
  const initialResponsibilities=workFormResponsibleIds(projectDefaults,task);
  let titleEditor;
  let saving=false;
  let milestoneField;
  let purchaseDocuments,purchaseRecord;
  const rules=policyOf(projectDefaults?.settings);
  const configured=!!projectDefaults?.settings?.purchaseRules || !!saveStandalone;
  if((purchaseEntry || task?.type==='خرید') && configured){
    if(!task?.assigneeContactId && rules.buyer)initialResponsibilities.followUp=[rules.buyer];
    if(!task?.financeContactIds?.length && rules.financeReviewer)initialResponsibilities.finance=[rules.financeReviewer];
    if(!executionApproverIds(task||{}).length && rules.reviewer)initialResponsibilities.workApproval=[rules.reviewer];
  }
  let dismissForm,formRoot,initialDraft;
  let activityId=task?.activityId || '';
  function revealPanel(selector){
    const panel=formRoot.querySelector(selector);
    if(panel && !panel.hidden)panel.open=true;
  }
  function readDraft(root){
    const responsibilities={
      followUp:root._assigneeIds(),finance:root._financeIds(),
      workApproval:root._executionApproverIds(),
    };
    const clearedResponsibilityRoles=Object.keys(responsibilities).filter(role=>
      !responsibilities[role].length && (initialResponsibilities[role].length || task?.clearedResponsibilityRoles?.includes(role)));
    const scheduling=showSchedule && (ganttSchedule || root.classList.contains('purchase-form'));
    const draft = {
      title:(titleEditor.textContent || '').trim(),
      type:(root.querySelector('[name="taskType"]')?.value ?? task?.type ?? ''),
      ...(scheduling?{
        scheduleStart:root.querySelector('[name="taskStart"]').dataset.value,
        scheduleEnd:root.querySelector('[name="taskEnd"]').dataset.value,
        scheduleMode:saveStandalone?'manual':root.querySelector('[name="taskScheduleMode"]').value||'manual',
        scheduleDuration:Number(root.querySelector('[name="taskDuration"]').dataset.value),
        predecessorIds:root._taskDependency?.value() || [],
        dependencies:root._taskDependency?.relations() || [],
      }:{}),
      priority:root.querySelector('[name="taskPriority"]').value||'normal',
      assigneeContactIds:responsibilities.followUp,
      financeContactIds:responsibilities.finance,
      assigneeContactId:responsibilities.followUp[0] || '',
      clearedResponsibilityRoles,
      activityId:root.querySelector('[name="taskActivity"]')?.dataset.value ?? (root.classList.contains('purchase-form') ? activityId : ''),
      counterpartyContactId:root.querySelector('[name="taskCounterparty"]')?.dataset.value || '',
      executionApproverContactIds:responsibilities.workApproval,
      contractorContactId:'',
      weight:Number(root.querySelector('[name="taskWeight"]').dataset.value),
      hasProgressReport:(root.querySelector('[name="taskType"]')?.value ?? task?.type ?? '')==='پیمانکار'
        ?Boolean(task?.type==='پیمانکار' && task.hasProgressReport):!!root.querySelector('[name="hasProgressReport"]')?.checked,
      hasInvoice:!!root.querySelector('[name="hasInvoice"]')?.checked,
      hasPreInvoice:!!root.querySelector('[name="hasPreInvoice"]')?.checked,
      hasLaborPayroll:!!root.querySelector('[name="hasLaborPayroll"]')?.checked,
      isRental:!!root.querySelector('[name="isRental"]')?.checked,
    };
    if(!subwork)Object.assign(draft,normalizePurchasePayment({...draft,
      purchaseFinanceApproval:root.querySelector('[name="purchaseFinanceApproval"]')?.value,
      purchasePaymentRoute:root.querySelector('[name="purchasePaymentRoute"]')?.value,
      purchaseCustodianId:root.querySelector('[name="purchaseCustodianId"]')?.value,
    }));
    if(scheduling && locked)Object.assign(draft,{scheduleStart:task.scheduleStart,scheduleEnd:task.scheduleEnd,scheduleDuration:task.scheduleDuration,
      scheduleMode:task.scheduleMode||'manual',updatedSchedule:root._updatedSchedule()});
    if(draft.type==='خرید' && !subwork){
      draft.purchaseItems=task?.purchaseItems||[];
      if(purchaseRecord){
        draft.purchaseRecord=purchaseRecord.value();
        if(saveStandalone)draft.purchaseRequestApproval=task.purchaseRequestApproval;
        if(rules.finance!=='optional')draft.purchaseFinanceApproval=rules.finance==='required'?'required':'not_required';
        if(rules.quote!=='optional')draft.hasPreInvoice=rules.quote==='required';
        if(rules.invoice!=='optional')draft.hasInvoice=rules.invoice==='required';
      }
      if(purchaseDocuments)Object.assign(draft,purchaseDocuments.value(draft.counterpartyContactId));
      else if(task?.type==='خرید')Object.assign(draft,{purchaseQuote:task.purchaseQuote,purchaseOrder:task.purchaseOrder});
      if(draft.purchaseQuote && rules.quote!=='off')draft.hasPreInvoice=true;
      if(draft.purchaseRecord?.invoice?.length && rules.invoice!=='off')draft.hasInvoice=true;
      if(draft.purchaseRecord && !draft.purchaseRecord.request && !draft.purchaseRecord.review &&
        !(draft.hasPreInvoice && (rules.quoteReview==='required'||draft.purchaseRecord.quoteReview && rules.quoteReview==='optional')))
        draft.executionApproverContactIds=[];
    }
    return draft;
  }

  const overlay=openWbsSheet({
    title:saveStandalone || purchaseEntry?'خرید:':subwork?'زیرکار:':'کار:', presentation:'stage-create', autoFocus:false,
    historyKey:`wbs-work-task:${projectId}:${task?.id || work.id}`,
    saveLabel:'ذخیره',readOnly,keepParent,onClose:()=>{purchaseDocuments?.destroy();purchaseRecord?.destroy();},
    body(root,dismiss){
      formRoot=root;
      dismissForm=dismiss;
      root.classList.add('wbs-compact-task-form');
      const planning=fromTree || fromGantt;
      if(planning)root.classList.add('planning-task-accordion');
      const basicFields=[];
      let refreshTypeSummary=()=>{};
      const contacts = contactRepository.list(projectId).filter(contact => contact && !contact.trashed);
      const activities=activityRepository.list(projectId).filter(activity=>activity && !activity.trashed);
      let counterpartyContactId=task?.counterpartyContactId || task?.contractorContactId || '';
      const togglesContainer = documentRef.createElement('div');
      togglesContainer.className = 'wbs-toggles-container';
      const counterpartyContainer = documentRef.createElement('div');
      counterpartyContainer.className = 'wbs-counterparty-container';
      const activityContainer=documentRef.createElement('div');
      let refreshPurchaseApprovers=()=>{};
      const purchaseFields=documentRef.createElement('div');
      const purchasePolicy=projectDefaults?.settings?.purchaseFinanceApproval || 'optional';
      const defaultRequired=purchasePolicy!=='optional';
      const approvalChoices=[
        {id:'',name:'طبق تنظیمات پروژه ('+(defaultRequired?'لازم است':'لازم نیست')+')'},
        {id:'required',name:'لازم است'},
        ...(purchasePolicy==='locked' ? [] : [{id:'not_required',name:'لازم نیست'}]),
      ];
      const custodianFields=documentRef.createElement('div');
      const custodianId=documentRef.createElement('input');
      custodianId.type='hidden';
      custodianId.name='purchaseCustodianId';
      custodianId.value=task?.purchaseCustodianId || '';
      const paymentRoute=optionButton({name:'purchasePaymentRoute',value:task?.purchasePaymentRoute,options:[
        {id:'',name:'بعداً مشخص شود'},{id:'company',name:'پرداخت مستقیم شرکت'},{id:'custodian',name:'تنخواه‌دار'},
      ],onChange:value=>{custodianFields.hidden=value!=='custodian';}});
      custodianFields.hidden=task?.purchasePaymentRoute!=='custodian';
      const paymentRow=fieldRow('مسیر پرداخت',paymentRoute);
      purchaseFields.append(
        fieldRow('نیاز به تأیید مالی',optionButton({name:'purchaseFinanceApproval',
          value:purchasePolicy==='locked' && task?.purchaseFinanceApproval==='not_required'?'':task?.purchaseFinanceApproval,
          options:approvalChoices})),
        paymentRow,custodianId,custodianFields,
      );
      let custodiansRequested=false;
      function loadPurchaseCustodians(){
        if(custodiansRequested || subwork || readOnly || !canManageFinancialSettings(projectId))return;
        custodiansRequested=true;
        requestFinancialSettings(projectId).then(data=>{
          const options=data.custodians.filter(financeActive).flatMap(record=>{
            const contact=contacts.find(item=>String(item.id)===String(record.contactId));
            return contact?[{id:String(record.id),name:contactName(contact)}]:[];
          });
          custodianFields.append(fieldRow('تنخواه‌دار پیشنهادی',optionButton({
            value:custodianId.value,placeholder:'بعداً مشخص شود',
            options:[{id:'',name:'بعداً مشخص شود'},...options],
            onChange:value=>{custodianId.value=value;},
          })));
        }).catch(()=>{
          custodianFields.textContent='فهرست تنخواه‌داران بارگیری نشد.';
        });
      }
      let extras,refreshLayout=()=>{};
      const updateExtras=()=>{
        if(extras)extras.hidden=![...extras.querySelector('.task-panel-fields').children]
          .some(field=>!field.hidden && field.childElementCount);
      };
      const renderTypeFields = val => {
        root.classList.toggle('purchase-form',val==='خرید');
        purchaseFields.hidden=val!=='خرید';
        if(val==='خرید' && purchaseSection)loadPurchaseCustodians();
        renderToggles(togglesContainer,val,task);
        if(val==='خرید'){
          for(const [name,mode] of [['hasPreInvoice',rules.quote],['hasInvoice',rules.invoice]]){
            const field=togglesContainer.querySelector('[name="'+name+'"]');
            if(field && mode!=='optional'){field.checked=mode==='required';field.closest('label').hidden=true;}
          }
          purchaseFields.firstElementChild.hidden=rules.finance!=='optional';
        }
        if(purchaseRecord)purchaseRecord.element.hidden=val!=='خرید';
        if(purchaseDocuments)purchaseDocuments.element.hidden=val!=='خرید';
        renderCounterparty(counterpartyContainer, {
          type:val, contacts, activities, value:counterpartyContactId, workId:work.id, documentRef,
          onSelect:value => { counterpartyContactId = value; },
        });
        activityContainer.replaceChildren();
        if(val !== FOLLOW_UP_WORK_TYPE && val!=='خرید'){
          renderActivity(activityContainer,{activities,value:activityId,workId:work.id,documentRef,onSelect:value=>{activityId=value;}});
        }
        refreshPurchaseApprovers();
        updateExtras();
        refreshTypeSummary();
        refreshLayout(val);
      };
      const initialType=purchaseEntry?'خرید':task?.type || '';
      const type=optionButton({name:'taskType',value:initialType,clearLabel:'نوع کار',options:WORK_TYPES.filter(value=>!promotion || value!=='خرید').map(value=>({id:value,name:value})), onChange:renderTypeFields});
      if(!subwork)basicFields.push(fieldRow('نوع کار',type));
      const firstExtra=root.childElementCount;
      if(!subwork)root.append(togglesContainer);
      if(!subwork)root.append(counterpartyContainer,purchaseFields);
      if(!subwork)renderTypeFields(initialType);
      if(!subwork)root.append(activityContainer);
      const extraFields=Array.from(root.children).slice(firstExtra);
      const documents=[];
      let notes;
      if(!subwork){
        purchaseRecord=purchaseRecordFields({includeDocuments:!!purchaseSection,task:task||{},projectId,contacts,rules,numericButton,dateField,readOnly});
        purchaseFields.append(purchaseRecord.element);
        purchaseRecord.element.addEventListener('change',()=>refreshPurchaseApprovers());
        notes=purchaseRecord.element.querySelector('details');
        notes.classList.add('task-info');
        root.append(notes);
        if(purchaseSection && task?.type==='خرید'){
          purchaseDocuments=purchaseOrderField({documentRef,projectId,task,readOnly,numericButton,dateField,
            items:()=>task.purchaseItems||[],notify:message=>documentRef.defaultView?.KarhaUI?.showToast?.(message)});
          if(rules.quote==='off')purchaseDocuments.element.firstElementChild.remove();
          documents.push(...purchaseDocuments.element.children);
        }
        documents.push(...purchaseRecord.element.querySelectorAll('details'));
        for(const panel of documents){
          panel.classList.add('task-info');
          root.append(panel);
        }
      }
      const priority=optionButton({name:'taskPriority',value:task?.priority || 'normal',clearLabel:'درجه اهمیت',options:TASK_PRIORITIES.map(value=>({id:value,name:PRIORITY_LABELS[value]})),onChange:()=>refreshTypeSummary()});
      basicFields.push(fieldRow('درجه اهمیت',priority));
      if(!planning && !subwork)root.prepend(basicFields[0]);
      if(saveStandalone){
        let linked=task.linkedWbsId||'';
        root._linkedWork=()=>linked;
        if(canSee('planning:tree')){
          const tree=selectableWbsTree(projectDefaults);
          const find=node=>node.id===linked?node:node.children.map(find).find(Boolean);
          const pick=documentRef.createElement('button');
          pick.className='wbs-input';pick.type='button';
          const clear=documentRef.createElement('button');
          const paint=()=>{
            pick.textContent=(linked && find(tree)?.title)||'انتخاب مرحله یا کار (اختیاری)';
            clear.hidden=!linked;
          };
          pick.onclick=()=>openExecutionBranchFilter(projectDefaults,tree,id=>{linked=id;paint();},find(tree),{selectionMode:true,keepParent:true});
          paint();
          clear.type='button';clear.textContent='×';clear.setAttribute('aria-label','حذف ارتباط');
          clear.onclick=()=>{linked='';paint();};
          const link=documentRef.createElement('div');
          link.className='purchase-link';
          link.append(pick,clear);root.append(link);
        }
      }
      if(!planning)root.append(basicFields.at(-1));
      let schedulePanel,baselinePanel;
      if(showSchedule){
        const preferredMode=saveStandalone?'manual':editing?(task.scheduleMode||'manual'):'';
        let scheduleModeTouched=false;
        let duration=task?.scheduleDuration||0;
        if(locked && !duration){
          const from=jalaliDayNumber(task.scheduleStart),to=jalaliDayNumber(task.scheduleEnd);
          if(from!==null && to!==null)duration=to-from+1;
        }
        let selectedEnd=task?.scheduleEnd||'';
        let manualStart=task?.scheduleStart||'',manualEnd=selectedEnd;
        let wasAutomatic=preferredMode==='auto';
        const sourceItems=new Map(flattenDependencyCandidates(projectWithPlannedSchedule(projectDefaults)?.tasks)
          .map(row=>[row.id,row.kind==='workTask'?{...row.item,kind:'workTask'}:row.item]));
        const mode=optionButton({name:'taskScheduleMode',value:preferredMode||'manual',clearLabel:'روش زمان‌بندی',
          options:[{id:'manual',name:'دستی'},{id:'auto',name:'خودکار براساس پیش‌نیاز'}],
          onChange:()=>{scheduleModeTouched=true;updateSchedule('mode');}});
        const startRow=dateField(documentRef,'taskStart','تاریخ شروع',task?.scheduleStart||'',()=>updateSchedule('start'));
        const endRow=dateField(documentRef,'taskEnd','تاریخ پایان',selectedEnd,()=>{
          selectedEnd=end.dataset.value;updateSchedule('end');
        });
        const start=startRow.querySelector('button'),end=endRow.querySelector('button');
        const durationButton=numericButton('taskDuration',duration,{suffix:' روز',onChange:value=>{
          duration=value;updateSchedule('duration');
        }});
        const manualDates=documentRef.createElement('div');
        const calculatedDates=documentRef.createElement('div');
        calculatedDates.className='wbs-calculated-dates';
        calculatedDates.hidden=true;
        calculatedDates.setAttribute('aria-live','polite');
        const warning=documentRef.createElement('p');
        warning.className='wbs-sheet-hint';
        warning.setAttribute('role','status');
        const lookup=id=>scheduleRangeOf(sourceItems.get(id));
        const setDate=(button,value)=>{
          button.dataset.value=value||'';
          button.repaintDate();
        };
        let refreshUpdatedSchedule, arrangeGanttSchedule;
        function updateSchedule(trigger){
          if(trigger==='dependency')arrangeGanttSchedule?.();
          if(locked){
            refreshUpdatedSchedule?.();
            return;
          }
          const relations=root._taskDependency?.relations()||[];
          if(!editing && !scheduleModeTouched)mode.querySelector('.wbs-task-option-select').setOption(relations.length?'auto':'manual');
          const auto=mode.querySelector('input').value==='auto';
          if(auto && !wasAutomatic){
            manualStart=start.dataset.value;
            manualEnd=end.dataset.value;
          }
          if(!auto && wasAutomatic){
            setDate(start,manualStart);
            setDate(end,manualEnd);
          }
          wasAutomatic=auto;
          const dates=auto?calculatedDates:manualDates;
          if(startRow.parentNode!==dates)dates.append(startRow,endRow);
          calculatedDates.hidden=!auto;
          start.disabled=auto;
          let first=jalaliDayNumber(start.dataset.value),last=jalaliDayNumber(end.dataset.value);
          if(auto){
            if((trigger==='end'||(!duration && selectedEnd)) && selectedEnd){
              const limit=jalaliDayNumber(selectedEnd);
              const bounds=relations.map(link=>{
                const range=lookup(link.predecessorId);
                if(!range)return null;
                if(link.type==='FF')return limit>=range.end+link.lagDays?undefined:null;
                return (link.type==='SS'?range.start:range.end+1)+link.lagDays;
              });
              const starts=bounds.filter(Number.isFinite);
              if(starts.length && !bounds.includes(null) && limit>=Math.max(...starts))duration=limit-Math.max(...starts)+1;
              else if(trigger==='end')duration=0;
            }
            first=requiredScheduleStart({dependencies:relations},Math.max(1,duration),lookup);
            setDate(start,first===null?'':scheduleDate(first));
            setDate(end,first!==null && duration>0?scheduleDate(first+duration-1):'');
            warning.textContent=first===null?(subwork && relations.length?'تاریخ‌ها پس از زمان‌بندی پیش‌نیاز محاسبه می‌شوند.':'برای زمان‌بندی خودکار، پیش‌نیاز را انتخاب کنید.')
              :duration<=0?'مدت را وارد کنید یا تاریخ پایان معتبر انتخاب کنید.':'';
          }else{
            if((trigger==='duration'||(trigger==='start' && last===null)) && first!==null && duration>0){
              last=first+duration-1;setDate(end,scheduleDate(last));
            }else duration=first!==null && last!==null && last>=first?last-first+1:0;
            const bound=requiredScheduleStart({dependencies:relations},Math.max(1,duration),lookup);
            warning.textContent=first!==null && bound!==null && first<bound?'تاریخ شروع با پیش‌نیاز تداخل دارد.':'';
          }
          end.disabled=auto && duration>0;
          start.repaintDate();end.repaintDate();
          durationButton.dataset.value=String(duration);
          durationButton.textContent=duration?new Intl.NumberFormat('fa-IR').format(duration)+' روز':'وارد کردن مدت';
        }
        manualDates.append(startRow,endRow);
        const planned=saveStandalone?[manualDates,fieldRow('مدت خرید',durationButton)]:[
          fieldRow('روش زمان‌بندی',mode),manualDates,
          fieldRow(locked?'مدت مبنا':'مدت انجام کار',durationButton),warning,
        ];
        const current=documentRef.createElement('div');
        if(!locked)current.append(...planned);
        if(locked){
          if(task.baselineStart && task.baselineEnd){
            setDate(start,task.baselineStart);
            setDate(end,task.baselineEnd);
            const baseDays=jalaliDayNumber(task.baselineEnd)-jalaliDayNumber(task.baselineStart)+1;
            durationButton.textContent=new Intl.NumberFormat('fa-IR').format(baseDays)+' روز';
          }
          for(const control of [...mode.querySelectorAll('button'),...manualDates.querySelectorAll('button'),durationButton])control.disabled=true;
          const automatic=preferredMode==='auto';
          const updatedStart=dateField(documentRef,'updatedTaskStart','تاریخ شروع',projected.scheduleStart||'');
          const updatedEnd=dateField(documentRef,'updatedTaskEnd','تاریخ پایان',projected.scheduleEnd||'');
          const first=updatedStart.querySelector('button'),last=updatedEnd.querySelector('button');
          const segment=forecast.segments.get(String(task.id))?.at(-1);
          const initial=stopped?segment.end-segment.start+1:
            jalaliDayNumber(projected.scheduleEnd)-jalaliDayNumber(projected.scheduleStart)+1;
          let durationValue=initial;
          const revisedDuration=numericButton('updatedTaskDuration',initial,{suffix:' روز',onChange:value=>{
            durationValue=value;
            if(automatic || stopped){
              refreshUpdatedSchedule?.();
            }else{
              const day=jalaliDayNumber(first.dataset.value);
              if(day!==null && value>0)setDate(last,scheduleDate(day+value-1));
            }
          }});
          first.disabled=automatic || stopped || actualFinish!=null;
          last.disabled=automatic || stopped || actualFinish!=null;
          revisedDuration.disabled=actualFinish!=null;
          current.append(updatedStart,updatedEnd,fieldRow(stopped?'مدت باقی‌مانده':'مدت انجام کار',revisedDuration));
          root._updatedSchedule=()=>{
            if(stopped)return durationValue===initial?task.updatedSchedule:{...task.updatedSchedule,remainingDuration:durationValue};
            if(automatic)return durationValue===initial?task.updatedSchedule:{duration:durationValue};
            if(first.dataset.value===projected.scheduleStart && last.dataset.value===projected.scheduleEnd && durationValue===initial)return task.updatedSchedule;
            const from=jalaliDayNumber(first.dataset.value),to=jalaliDayNumber(last.dataset.value);
            const duration=from===null || to===null?0:to-from+1;
            const previousStart=updatedStartOverride(task);
            const changedStart=first.dataset.value!==projected.scheduleStart;
            const explicitStart=changedStart?from:previousStart;
            return explicitStart===null?{duration}:{start:scheduleDate(explicitStart),startExplicit:true,duration};
          };
          if(automatic || stopped)refreshUpdatedSchedule=()=>{
            const dependencies=root._taskDependency?.relations()||[];
            const draft={...task,dependencies,predecessorIds:dependencies.map(link=>link.predecessorId),
              updatedSchedule:root._updatedSchedule()};
            const preview=projectInterruptionForecast(projectWithInterruptionEntity(projectDefaults,{kind:'task',id:task.id},draft));
            const current=flattenDependencyCandidates(preview.project.tasks).find(row=>row.id===String(task.id))?.item;
            if(current){
              setDate(first,current.scheduleStart);
              setDate(last,current.scheduleEnd);
            }
          };
        }
        if(!saveStandalone){
          const dependency = predecessorField({ fromGantt, documentRef, project:projectRepository.find(projectId), consumerId:task?.id || `new:${work.id}`, excludeIds:subwork?[String(work.id),String(parentTaskId)]:[], initial:task?(task.dependencies?.length?task.dependencies:task.predecessorIds||[])
            :!insertion && !activeWorkTasks(work).length?(work.dependencies?.length?work.dependencies:work.predecessorIds||[]):[], onChange:()=>updateSchedule('dependency') });
          root._taskDependency=dependency;
        }
        updateSchedule('initial');
        root.classList.add('wbs-gantt-task-form');
        const dependency=root._taskDependency;
        const scheduleFields=[current];
        if(dependency){
          if(!locked)manualDates.after(calculatedDates);
          scheduleFields.push(dependency.element);
          arrangeGanttSchedule=()=>{
            if(dependency.value().length)dependency.element.after(current);
            else dependency.element.before(current);
          };
        }
        schedulePanel=appendTaskPanel(root,'زمان‌بندی',scheduleFields);
        schedulePanel.classList.add('task-schedule-panel');
        arrangeGanttSchedule?.();
        if(locked){
          baselinePanel=appendTaskPanel(root,'بیس‌لاین',planned);
          baselinePanel.classList.add('wbs-gantt-baseline');
          baselinePanel.hidden=!(task.baselineStart && task.baselineEnd);
        }
      }
      const firstRole=root.childElementCount;

      let assigneeIds=initialResponsibilities.followUp;
      if(!subwork)root.append(fieldRow('مسئول پیگیری کار',responsibleContactPicker({
        contacts,ids:assigneeIds,label:'مسئول پیگیری کار',contextKey:'wbs-task-assignee:'+work.id,
        readOnly,onChange:ids=>{assigneeIds=ids;},
      })));
      root._assigneeIds=()=>assigneeIds;
      let financeIds=initialResponsibilities.finance;
      if(!subwork)root.append(fieldRow('مسئول مالی',responsibleContactPicker({
        contacts,ids:financeIds,label:'مسئول مالی',contextKey:'wbs-task-finance:'+work.id,
        readOnly,onChange:ids=>{financeIds=ids;},
      })));
      root._financeIds=()=>financeIds;

      const approvers=documentRef.createElement('div');
      let approverIds=initialResponsibilities.workApproval;
      const approversLocked=readOnly || task?.completionState==='pending_approval';
      const paintApprovers=()=>{
        approvers.replaceChildren();
        for(const id of approverIds){
          const person=contacts.find(contact=>String(contact.id)===id);
          const row=documentRef.createElement('div');row.className='wbs-contract-approver';
          const name=documentRef.createElement('span');name.textContent=person?contactName(person):'مخاطب حذف‌شده';
          name.title=name.textContent;
          const remove=documentRef.createElement('button');remove.type='button';remove.textContent='×';
          remove.disabled=approversLocked;
          remove.setAttribute('aria-label','برداشتن '+name.textContent);
          remove.onclick=()=>{approverIds=approverIds.filter(value=>value!==id);paintApprovers();};
          row.append(name,remove);approvers.append(row);
        }
        const add=documentRef.createElement('button');add.type='button';add.name='taskApprover';add.className='wbs-input';
        add.disabled=approversLocked;add.textContent=approverIds.length?'+ افزودن مسئول تأیید':'انتخاب کنید';
        add.classList.toggle('wbs-approver-add-inline',approverIds.length>0);
        add.onclick=()=>openSearchPicker({
          title:'انتخاب مسئول تأیید',listTitle:'مخاطبین',contextKey:`wbs-task-approver:${work.id}`,
          items:contacts.filter(contact=>!approverIds.includes(String(contact.id))).map(contact=>({id:contact.id,name:contactName(contact)})),
          resourceType:'contact',showStar:false,showAdd:false,
          onSelect:selected=>{approverIds=[...new Set([...approverIds,String(selected.id)])];paintApprovers();},
        });
        approvers.append(add);
      };
      paintApprovers();
      const approverRow=fieldRow('مسئولان تأیید کار',approvers);
      refreshPurchaseApprovers=()=>{
        const purchase=type.querySelector('[name="taskType"]').value==='خرید';
        const pre=togglesContainer.querySelector('[name="hasPreInvoice"]')?.checked;
        approverRow.hidden=purchase && !purchaseRecord && !configured && !pre;
        if(purchase && purchaseRecord)approverRow.hidden=rules.request==='off' && rules.review==='off' && rules.quoteReview==='off';
        approverRow.querySelector('.wbs-field-label').textContent=purchase?'مسئولان تأیید خرید و پیش‌فاکتور':'مسئولان تأیید کار';
      };
      if(!subwork){
        root.append(approverRow);
        refreshPurchaseApprovers();
        togglesContainer.addEventListener('change',refreshPurchaseApprovers);
      }
      root._executionApproverIds=()=>approverRow.hidden?[]:approverIds;
      const roles=Array.from(root.children).slice(firstRole);
      const weight=fieldRow('وزن',numericButton('taskWeight',task?.weight||1));
      if(saveStandalone || purchaseEntry)root.classList.add('independent-purchase');
      if(planning)basicFields.push(weight);
      else root.append(weight);
      if(ganttSchedule){
        milestoneField=workMilestoneField(projectDefaults,work.id,task?.id,optionButton);
        if(milestoneField)schedulePanel.querySelector('.task-panel-fields').append(milestoneField.row);
      }
      if(editing && !readOnly){
        if(canDelete){
          const remove = documentRef.createElement('button');
          remove.type = 'button'; remove.className = 'wbs-task-delete';
          remove.textContent=subwork?'حذف زیرکار':'حذف کار';
          remove.addEventListener('click', () => {
            requestPlanningTaskDelete({documentRef,projectId,workId:work.id,taskId:task.id,onChanged:()=>{
              closeWbsSheet();
              onChanged?.();
            }});
          });
          root.appendChild(remove);
        }
      }
      const taskBaselines=editing && showSchedule?baselineVersions(projectDefaults).filter(version=>version.ranges?.[String(task.id)]):[];
      if(scheduleRevisions.length || taskBaselines.length){
        const history=documentRef.createElement('details');
        const summary=documentRef.createElement('summary');
        summary.textContent='تاریخچهٔ تغییرات زمان‌بندی';
        history.append(summary);
        for(const version of taskBaselines.slice().reverse()){
          const range=version.ranges[String(task.id)];
          const line=documentRef.createElement('p');
          line.textContent=['بیس‌لاین '+new Intl.NumberFormat('fa-IR').format(version.number),range.start+' تا '+range.end,
            version.at?new Intl.DateTimeFormat('fa-IR').format(version.at):'',version.actor?.name].filter(Boolean).join(' · ');
          history.append(line);
        }
        for(const entry of scheduleRevisions){
          const line=documentRef.createElement('p');
          const previous=entry.before, next=entry.after;
          line.textContent=[new Intl.DateTimeFormat('fa-IR').format(entry.at),entry.reason,
            previous?.scheduleStart && previous?.scheduleEnd?previous.scheduleStart+' تا '+previous.scheduleEnd:'',
            next?.scheduleStart && next?.scheduleEnd?'زمان‌بندی به‌روز: '+next.scheduleStart+' تا '+next.scheduleEnd:''].filter(Boolean).join(' · ');
          history.append(line);
        }
        root.append(history);
      }
      if(editing && ganttSchedule && canSee('execution:today')){
        const interruptions=(task.executionHistory||[]).filter(event=>['planned_pause','execution_obstacle','start_delayed'].includes(event?.type));
        if(interruptions.length){
          const details=documentRef.createElement('details');
          const summary=documentRef.createElement('summary');
          summary.textContent='توقف‌ها و دلایل تأخیر';
          details.append(summary);
          for(const event of interruptions){
            const row=documentRef.createElement('p');
            const type=event.type==='planned_pause'?'توقف مجاز':event.type==='execution_obstacle'?'توقف غیرمجاز':'تأخیر شروع';
            row.textContent=[type,event.day,event.reason,event.description,
              event.resumedOn?'ازسرگیری '+event.resumedOn:event.resumeOn?'ادامهٔ برنامه‌ریزی‌شده '+event.resumeOn:'']
              .filter(Boolean).join(' · ');
            details.append(row);
          }
          root.append(details);
        }
      }
      if(editing && !saveStandalone && canSee('planning:tree') && canSee('planning:costline') && canSee('planning:timeline') && canSee('execution:today') && canSee('contracts')){
        root.append(renderWorkFormHistory(documentRef,task));
      }
      root.classList.add('wbs-work-profile');
      const logs=Array.from(root.querySelectorAll(':scope > details:not(.task-info)'));
      let typePanel;
      if(planning){
        typePanel=appendTaskPanel(root,'نوع کار',basicFields);
        typePanel.classList.add('task-type-panel');
        const brief=typePanel.querySelector('summary > span:last-child');
        refreshTypeSummary=()=>{
          const kind=type.querySelector('[name="taskType"]').value;
          const level=priority.querySelector('[name="taskPriority"]').value;
          brief.textContent=[kind,PRIORITY_LABELS[level]].filter(Boolean).join(' · ');
        };
        refreshTypeSummary();
      }
      if(roles.length){
        const rolePanel=appendTaskPanel(root,'مسئولان',roles);
        rolePanel.classList.add('task-roles-panel');
        if(planning){
          const brief=rolePanel.querySelector('summary > span:last-child');
          const update=()=>{
            const people=contacts.filter(person=>assigneeIds.some(id=>String(id)===String(person.id)));
            brief.textContent=people.map(contactName).join('، ');
          };
          rolePanel.addEventListener('toggle',update);
          update();
        }
      }
      if(extraFields.length){
        extras=appendTaskPanel(root,saveStandalone?'مشخصات خرید':'جزئیات کار',extraFields);
        extras.classList.add('task-extra-panel');
        updateExtras();
      }
      if(schedulePanel)root.append(schedulePanel);
      if(baselinePanel)root.append(baselinePanel);
      if(editing && !saveStandalone && task.type!=='خرید')appendTaskInformation(root,{project:projectDefaults,work,task,projected,contacts,canSee,includeSchedule:!showSchedule});
      for(const log of logs){
        log.classList.add('task-info');
        root.append(log);
      }
      const history=root.querySelector(':scope > .contract-history-sheet');
      if(history)appendTaskPanel(root,'تاریخچه',[history]);
      const panels=root.querySelectorAll(':scope > details.task-info');
      const group='task-panels-'+(++taskPanelSequence);
      for(const panel of panels){
        panel.setAttribute('name',group);
        panel.ontoggle=()=>{
          if(panel.open)for(const other of panels)if(other!==panel)other.open=false;
          if(panel===schedulePanel && !panel.open){
            const duration=panel.querySelector('[name="updatedTaskDuration"],[name="taskDuration"]');
            const days=Number(duration?.dataset.value);
            panel.querySelector('summary > span:last-child').textContent=days>0?days.toLocaleString('fa-IR')+' روز':'';
          }
        };
      }
      if(!subwork){
        const rolePanel=root.querySelector('.task-roles-panel');
        const priorityRow=basicFields.find(row=>row.contains(priority));
        const holder=priorityRow.parentNode;
        const next=priorityRow.nextSibling;
        const settings=extras.querySelector('.task-panel-fields');
        const followUpLabel=roles[0].querySelector('.wbs-field-label');
        if(saveStandalone || purchaseEntry){
          basicFields[0].hidden=true;
          weight.hidden=true;
        }
        refreshLayout=val=>{
          const buying=val==='خرید';
          notes.hidden=!buying;
          activityContainer.hidden=buying;
          const compact=buying && !purchaseSection;
          for(const panel of documents)panel.hidden=!buying;
          counterpartyContainer.hidden=compact;
          togglesContainer.hidden=compact;
          paymentRow.hidden=compact;
          custodianFields.hidden=compact || paymentRoute.querySelector('input').value!=='custodian';
          if(purchaseSchedule)schedulePanel.hidden=!buying;
          if(buying && !planning)settings.prepend(priorityRow);
          else if(priorityRow.parentNode!==holder)holder.insertBefore(priorityRow,next);
          extras.querySelector('summary span').textContent=buying?'تنظیمات خرید':'جزئیات کار';
          rolePanel.querySelector('summary span').textContent=buying?'مسئولان و تأییدها':'مسئولان';
          followUpLabel.textContent=buying?'مسئول خرید':'مسئول پیگیری کار';
          updateExtras();
        };
        refreshLayout(initialType);
        if(schedulePanel && !fromGantt)rolePanel.before(schedulePanel);
        root.append(notes);
      }
      const initial=fromTree && !fromGantt ? typePanel : (schedulePanel && !schedulePanel.hidden ? schedulePanel : typePanel);
      if(initial)initial.open=true;
      const remove=root.querySelector(':scope > .wbs-task-delete');
      if(remove)root.append(remove);
    },
    onSave(root){
      if(saving)return false;
      if(purchaseDocuments?.isBusy() || purchaseRecord?.isBusy()){
        revealPanel('.task-extra-panel');
        documentRef.defaultView?.KarhaUI?.showToast?.('ابتدا بارگذاری پیش‌فاکتور را کامل کنید');
        return false;
      }
      if((insertion && !insertion.canSave()) || (purchaseEntry && (!purchaseEntry.canSave() || (showSchedule && !canWriteProjectModule(projectId,'planning:timeline'))))){
        documentRef.defaultView?.KarhaUI?.showToast?.('محل ثبت یا دسترسی به آن تغییر کرده است');
        return false;
      }
      const draft=readDraft(root);
      if(purchaseEntry?.fromOddJobs)draft.fromOddJobs=true;
      if(saveStandalone)draft.linkedWbsId=root._linkedWork();
      if(!draft.title && draft.type==='خرید'){
        titleEditor.focus();
        documentRef.defaultView?.KarhaUI?.showToast?.('عنوان خرید را وارد کنید');
        return false;
      }
      const issue=purchaseIssue({...task,...draft},rules);
      if(issue){window.KarhaUI?.showToast?.(issue);return false;}
      if(insertion){
        draft.ganttPlacement=insertion.placement;
      }
      const patch=initialDraft?workFormChanges(initialDraft,draft):draft;
      const milestoneChanged=Boolean(milestoneField?.changed?.());
      if(initialDraft && !milestoneChanged && !Object.keys(patch).length)return true;
      const timing=!initialDraft || milestoneChanged || affectsSchedule(patch);
      const dependencyCheck = timing && draft.scheduleMode && root._taskDependency?.validate();
      if(dependencyCheck && !dependencyCheck.ok){
        revealPanel('.task-schedule-panel');
        documentRef.defaultView?.KarhaUI?.showToast?.(dependencyCheck.code === 'cycle' ? 'وابستگی دوری مجاز نیست' : 'انتخاب پیش‌نیاز تکراری یا نامعتبر است');
        return false;
      }
      if(timing && draft.scheduleMode==='auto' && (!draft.scheduleDuration || !draft.predecessorIds.length || (!subwork && (!draft.scheduleStart || !draft.scheduleEnd)))){
        revealPanel('.task-schedule-panel');
        root.querySelector('.wbs-sheet-hint')?.scrollIntoView?.({block:'nearest'});
        return false;
      }
      if(draft.type==='خرید' && !subwork && ('purchaseItems' in patch || 'type' in patch)){
        const items=validatePurchaseItems(draft.purchaseItems);
        if(!items.ok){
          documentRef.defaultView?.KarhaUI?.showToast?.('برای هر قلم، نام، مقدار بیشتر از صفر و واحد را وارد کنید');
          return false;
        }
        draft.purchaseItems=patch.purchaseItems=items.items;
      }
      // Full schedule validation needs the form's normalized dates, dependencies and defaults.
      // Keep isolated detail edits sparse so they never overwrite unrelated fields.
      const changes=timing ? draft : patch;
      const result = saveStandalone ? saveStandalone(draft) : editing
        ? workTaskApi.update(projectId, work.id, task.id, changes, Date.now, {fromForm:true,forceSchedule:timing})
        : workTaskApi.create(projectId, work.id, draft, Date.now, promotion);
      if(!result.ok){
        if(['dates','automatic_schedule'].includes(result.code))revealPanel('.task-schedule-panel');
        else if(['approver','purchase_quote_approver'].includes(result.code))revealPanel('.task-roles-panel');
        else if(result.code?.startsWith('purchase_'))revealPanel('.task-extra-panel');
        documentRef.defaultView?.KarhaUI?.showToast?.(result.code === 'dates'
          ? 'تاریخ پایان باید برابر یا بعد از تاریخ شروع باشد'
          : result.code==='promotion' ? 'مرحله، دسترسی یا خرده‌کار تغییر کرده است. دوباره انتخاب کنید.'
          : result.code === 'persist' ? 'ذخیره انجام نشد. فضای ذخیره‌سازی دستگاه را بررسی کنید و دوباره تلاش کنید.'
          : result.code === 'amount' ? 'مبلغ معتبر وارد کنید'
          : result.code === 'automatic_schedule' ? 'برای زمان‌بندی خودکار، پیش‌نیاز تاریخ‌دار و مدت معتبر لازم است'
          : result.code === 'contract_locked' ? 'برای برداشتن تیک قرارداد، ابتدا خود قرارداد را حذف کنید'
          : result.code === 'purchase_quote_approver' ? 'مسئول تأیید پیش‌فاکتور را مشخص کنید'
          : result.code === 'purchase_quote_approval_required' ? 'پیش‌فاکتور را جداگانه ذخیره کنید تا مسئول آن را تأیید کند؛ سپس سفارش را ثبت کنید'
          : result.code === 'purchase_quote_required' ? 'برای ثبت سفارش، ابتدا پیش‌فاکتور را کامل و پیوست کنید'
          : result.code === 'purchase_quote' ? 'فروشنده، شماره، تاریخ، مبلغ و پیوست پیش‌فاکتور را بررسی کنید'
          : result.code === 'purchase_order' ? 'فروشنده، موعد تحویل و اقلام معتبر سفارش را مشخص کنید'
          : result.code === 'approver' ? 'مسئول تأیید را انتخاب کنید'
          : 'اطلاعات کار را کامل و معتبر وارد کنید');
        return false;
      }
      if(!saveStandalone && (!editing || milestoneChanged))milestoneField?.save(projectId,result.task.id);
      if(result.partial){
        // The repository has persisted the local edit. Let the sheet dismiss before
        // rendering and confirming the queued workspace snapshot.
        setTimeout(()=>{
          if(isSaosaHost())void confirmDetailSave(projectId,work.id,result.task,patch);
          onChanged?.();
        },0);
        return true;
      }
      if(editing && !saveStandalone && isSaosaHost()){
        saving=true;
        const button=overlay.querySelector('.wbs-sheet-save');
        button.disabled=true;
        button.textContent='در حال ذخیره…';
        void confirmSaosaWorkspaceSave().then(snapshot=>{
          if(!snapshot)throw new Error(saosaWorkspaceSaveDiagnostic() || 'save_response_unavailable');
          const project=snapshot?.projects?.find(row=>String(row.id)===String(projectId));
          const confirmed=findInTree(project?.tasks||[],work.id)?.item.workTasks?.find(row=>String(row.id)===String(task.id));
          if(!confirmed || confirmed.updatedAt!==result.task.updatedAt)throw new Error('HTTP 200 · work_edit_not_confirmed');
          if(confirmed.scheduleStart!==result.task.scheduleStart || confirmed.scheduleEnd!==result.task.scheduleEnd){
            throw new Error('HTTP 200 · work_schedule_not_confirmed');
          }
          const actual=(confirmed.assigneeContactIds?.length?confirmed.assigneeContactIds:[confirmed.assigneeContactId]).filter(Boolean).map(String);
          const expected=(result.task.assigneeContactIds?.length?result.task.assigneeContactIds:[result.task.assigneeContactId]).filter(Boolean).map(String);
          if(JSON.stringify(actual)!==JSON.stringify(expected)){
            throw new Error('مسئول پیگیری در سرور ذخیره نشد');
          }
          if(overlay.isConnected)dismissForm();
          onChanged?.();
        }).catch(error=>{
          window.KarhaUI?.showToast?.('ذخیره در سرور تأیید نشد ('+error.message+'). دوباره تلاش کنید.');
        }).finally(()=>{
          saving=false;
          button.disabled=false;
          button.textContent='ذخیره';
        });
        return false;
      }
      if(!saveStandalone && !editing && !isExpanded(projectId, work.id)) toggleExpanded(projectId, work.id);
      if(insertion)insertion.onCreated(result.task);
      else if(purchaseEntry)onChanged?.(result.task);
      else onChanged?.();
      return true;
    },
  });
  overlay.classList.add('wbs-task-form-overlay');
  titleEditor=documentRef.createElement('span');titleEditor.className='wbs-stage-edit-title';titleEditor.contentEditable=readOnly?'false':'true';titleEditor.setAttribute('role','textbox');titleEditor.setAttribute('aria-label',subwork?'عنوان زیرکار':'عنوان کار');titleEditor.textContent=task?.title || '';if(saveStandalone || purchaseEntry){
    titleEditor.setAttribute('aria-label','عنوان خرید');
    titleEditor.classList.add('purchase-title');
  }
  titleEditor.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});overlay.querySelector('.sheet-caption').append(' ',titleEditor);
  appendSheetPath(overlay,path);
  // Compare rendered values, including defaults and projected dates, not the raw record.
  if(editing && !saveStandalone && !readOnly)initialDraft=structuredClone(readDraft(formRoot));
}

export function openIndependentPurchase(projectId,onChanged,existing=null,fromOddJobs=false,purchaseSection=''){
  if(!existing){
    const allowed=()=>canWriteProjectModule(projectId,'execution:shopping') &&
      canWriteProjectModule(projectId,'planning:tree') && (!fromOddJobs || canWriteProjectModule(projectId,'execution:today'));
    if(!allowed())return;
    const project=projectRepository.find(projectId);
    const tree=purchaseStageTree(project);
    if(!tree.children.length)return window.KarhaUI?.showToast?.('ابتدا مرحلهٔ نهایی را در درخت پروژه بسازید');
    openExecutionBranchFilter(project,tree,key=>{
      const canSave=()=>allowed() && selectedWbsBranches(purchaseStageTree(projectRepository.find(projectId)),key)[0]?.node.final;
      if(!canSave())return;
      const work=findInTree(projectRepository.find(projectId).tasks,key.slice(7)).item;
      taskForm({projectId,work,onChanged,purchaseEntry:{canSave,fromOddJobs}});
    },null,{selectionMode:true,stagesOnly:true,canSelect:node=>node.final});
    return;
  }
  const task=existing,id=task.id;
  taskForm({projectId,work:{id},task,purchaseSection,canDelete:false,onChanged:undefined,
    saveStandalone:draft=>{
      const result=saveIndependentPurchase(projectId,{...draft,id,fromOddJobs:task.fromOddJobs},existing);
      if(result.ok)onChanged?.(result.task);
      return result;
    }});
}

function oddJobStages(project){
  return {...purchaseStageTree(project),title:'انتخاب مرحله'};
}

export function promoteOddJob(projectId,entity,onChanged){
  const project=projectRepository.find(projectId);
  const tree=oddJobStages(project);
  if(!tree.children.length)return window.KarhaUI?.showToast?.('ابتدا مرحلهٔ نهایی را در درخت پروژه بسازید');
  const selected=selectedWbsBranches(tree,entity.linkedWbsId)[0]?.node;
  openExecutionBranchFilter(project,tree,key=>{
    const current=projectRepository.find(projectId);
    if(!selectedWbsBranches(oddJobStages(current),key)[0]?.node.final)return;
    const work=findInTree(current.tasks,key.slice(7))?.item;
    if(!work)return;
    const approver=entity.approvalContactId || entity.expenseApproverContactId;
    const type=({'خدمات و تعمیر':'خدمات','حمل':'حمل و نقل','پیگیری':FOLLOW_UP_WORK_TYPE})[entity.oddJobType] || 'سایر';
    const task={...entity,type,approvalContactId:approver,executionApproverContactIds:approver?[approver]:[]};
    taskForm({projectId,work,task,promotion:entity,fromGantt:true,canDelete:false,onChanged});
  },selected?.final?selected:null,{selectionMode:true,stagesOnly:true,canSelect:node=>node.final});
}

export async function openStandaloneWorkSheet({projectId,onChanged,saveStandalone,existing=null}){
  const id=existing?.id || 'oddjob-'+uid();
  const invoices=[...(existing?.invoices||[])];
  const {ftSelectRow,ftNumberRow}=await import('../contracts/realContractFormModule.js');
  const {openStaticChoicePicker}=await import('../contracts/contractPickers.js');
  const draft={
    oddJobType:existing?.oddJobType||ODD_JOB_TYPES[0],
    assigneeContactId:existing?.assigneeContactId||'',
    priority:existing?.priority||'normal',
    scheduleStart:existing?.scheduleStart||existing?.dueDate||'',
    scheduleEnd:existing?.scheduleEnd||existing?.dueDate||'',
    expenseApproverContactId:existing?.expenseApproverContactId||'',
    amount:existing?.amount??'',
    title:existing?.title||'',
    description:existing?.description||'',
    linkedWbsId:existing?.linkedWbsId||'',
  };
  const types=ODD_JOB_TYPES.filter(type=>type!=='خرید فوری' || existing?.oddJobType===type);
  const toast=message=>window.KarhaUI?.showToast?.(message);
  const invoiceTypes=new Set(['خرید فوری','خدمات و تعمیر','حمل']);
  const photoLabel=()=>invoiceTypes.has(draft.oddJobType)?'افزودن عکس فاکتور':'اضافه کردن عکس';
  let uploader;
  const sheet=openWbsSheet({
    title:existing?'ویرایش خرده کار':'ثبت خرده کار',presentation:'stage-create',autoFocus:false,historyKey:'oddjob:'+id,
    body(root){
      root.classList.add('form-template','contract-form-body','oddjob-form','planning-task-accordion','wbs-compact-task-form');
      const fields=document.createElement('div');
      const attachment=document.createElement('div');
      root.append(fields);
      let active='نوع کار';
      const paint=()=>{
        if(fields.childElementCount)active=fields.querySelector('details[open]')?.dataset.panel;
        fields.replaceChildren();
        const panel=(name,summary,count,extra=[])=>{
          const rows=Array.from(fields.children).slice(-count);
          const box=appendTaskPanel(fields,name,[...rows,...extra]);
          box.name='oddjob-'+id;
          box.dataset.panel=name;
          box.querySelector('summary span:last-child').textContent=summary;
          box.open=active===name;
        };
        const textRow=(label,key)=>{
          const row=document.createElement('label');row.className='ft-row';
          const caption=document.createElement('span');caption.className='ft-label';caption.textContent=label;
          const input=document.createElement('input');input.className='ft-input';input.value=draft[key]||'';
          input.classList.add('oddjob-inline-text-value');
          input.placeholder='وارد کنید';input.oninput=()=>{draft[key]=input.value;};
          row.append(caption,input);fields.append(row);
        };
        const update=(key,value)=>{draft[key]=value;paint();};
        const choice=(label,key,options)=>ftSelectRow(fields,label,options.find(option=>option.value===draft[key])?.label,
          ()=>openStaticChoicePicker(label,'گزینه‌ها',options,draft[key],value=>update(key,value),null,{preserveOrder:true}));
        const person=(label,key)=>{
          const contacts=contactRepository.list(projectId).filter(contact=>!contact.trashed);
          const selected=contacts.find(contact=>String(contact.id)===draft[key]);
          ftSelectRow(fields,label,selected?contactName(selected):'',()=>openSearchPicker({
            title:'انتخاب '+label,listTitle:'مخاطبین',selectedTitle:label+' منتخب',
            contextKey:'oddjob:'+projectId+':'+key,resourceType:'contact',showStar:false,showAdd:false,
            items:[{id:'',name:'بدون '+label},...contacts.map(contact=>({id:contact.id,name:contactName(contact)}))],
            onSelect:contact=>update(key,String(contact.id||'')),
          }));
        };
        textRow('عنوان','title');

        const project=projectRepository.find(projectId);
        if(project){
          const tree=oddJobStages(project);
          const node=selectedWbsBranches(tree,draft.linkedWbsId)[0]?.node;
          const selected=node?.final?node:null;


          const row=document.createElement('div');row.className='execution-details-filter-row';
          const pick=document.createElement('button');pick.type='button';pick.className='execution-details-filter-picker';
          const label=document.createElement('span');label.textContent='مرحله (اختیاری)';
          const value=document.createElement('span');value.textContent=selected?.title||(draft.linkedWbsId?'ارتباط قبلی':'انتخاب مرحله');
          value.className=selected?'execution-details-filter-value':'is-placeholder';
          pick.append(label,value);
          pick.onclick=()=>openExecutionBranchFilter(project,tree,id=>update('linkedWbsId',id),selected,{selectionMode:true,keepParent:true,stagesOnly:true,canSelect:node=>node.final});
          row.append(pick);
          if(draft.linkedWbsId){
            const clear=document.createElement('button');clear.type='button';clear.className='execution-details-filter-clear';clear.textContent='×';
            clear.setAttribute('aria-label','حذف ارتباط با '+(selected?.title||'مرحله'));
            clear.onclick=()=>update('linkedWbsId','');row.append(clear);
          }
          fields.append(row);
        }
        choice('نوع کار','oddJobType',types.map(value=>({value,label:value})));

        choice('درجه اهمیت','priority',Object.entries(PRIORITY_LABELS).map(([value,label])=>({value,label})));
        panel('نوع کار',draft.oddJobType+' · '+PRIORITY_LABELS[draft.priority],2);
        person('مسئول پیگیری','assigneeContactId');
        person('مسئول تأیید','expenseApproverContactId');
        const names=[draft.assigneeContactId,draft.expenseApproverContactId].map(key=>
          contactRepository.list(projectId).find(c=>key && String(c.id)===key)).filter(Boolean).map(contactName);
        panel('مسئولان',names.join('، '),2);
        ftSelectRow(fields,'تاریخ شروع',formatJalaliWithWeekday(draft.scheduleStart),()=>window.KarhaUI?.openJalaliPicker?.(
          draft.scheduleStart,value=>update('scheduleStart',value)),{placeholder:'انتخاب تاریخ'});
        ftSelectRow(fields,'تاریخ پایان',formatJalaliWithWeekday(draft.scheduleEnd),()=>window.KarhaUI?.openJalaliPicker?.(
          draft.scheduleEnd,value=>update('scheduleEnd',value)),{placeholder:'انتخاب تاریخ'});
        const start=jalaliDayNumber(draft.scheduleStart),end=jalaliDayNumber(draft.scheduleEnd);
        const days=start!==null && end!==null && end>=start ? end-start+1 : '';
        ftNumberRow(fields,'مدت',days,value=>{
          const n=Number(toEnglishDigits(String(value)));
          if(!Number.isInteger(n) || n<1 || n>36500)return;
          if(start===null)return toast('ابتدا تاریخ شروع را انتخاب کنید');
          draft.scheduleEnd=scheduleDate(start+n-1);
        },{suffix:'روز',onCommit:paint});
        panel('زمان‌بندی',days?days.toLocaleString('fa-IR')+' روز':'',3);
        textRow('شرح کوتاه','description');
        panel('توضیحات',draft.description,1);
        ftNumberRow(fields,'مبلغ',draft.amount,value=>{draft.amount=toEnglishDigits(String(value)).replace(/[^\d]/g,'');},
          {suffix:'تومان',onCommit:paint});
        panel('هزینه و پیوست',draft.amount?Number(draft.amount).toLocaleString('fa-IR')+' تومان':'',1,[attachment]);
        const action=attachment.querySelector('.filepond--label-action');
        if(action)action.textContent=photoLabel();
      };
      paint();
      uploader=mountFileUploader(attachment,{projectId,recordId:id,category:'oddjob-invoices',files:invoices,label:photoLabel(),buttonLabel:true,onError:toast});
    },
    onSave(){
      if(uploader?.isBusy()){toast('ابتدا بارگذاری عکس را تمام کنید');return false;}
      const result=saveStandalone({...draft,id,amount:Number(draft.amount)||0,invoices});
      if(!result.ok){toast('اطلاعات خرده‌کار را کامل و معتبر وارد کنید');return false;}
      onChanged?.();
      return true;
    },
  });
  sheet.classList.add('wbs-task-form-overlay');
  const observer=new MutationObserver(()=>{
    if(sheet.isConnected)return;
    uploader?.destroy();observer.disconnect();
  });
  observer.observe(document.body,{childList:true});
}

export function requestPlanningTaskDelete({documentRef,projectId,workId,taskId,onChanged}){
  const perform = () => {
    const result = workTaskApi.remove(projectId, workId, taskId);
    const showToast = documentRef.defaultView?.KarhaUI?.showToast;
    if(!result.ok){
      showToast?.(result.message || (result.code === 'not_found' ? 'این کار در درخت پروژه پیدا نشد' : 'حذف کار انجام نشد'));
      return;
    }
    onChanged?.();
    showToast?.('کار از درخت پروژه حذف شد');
  };
  if(typeof documentRef.defaultView?.KarhaUI?.openConfirm === 'function') documentRef.defaultView.KarhaUI.openConfirm('این کار از برنامه پروژه حذف شود؟', perform, 'حذف');
  else if(documentRef.defaultView?.confirm?.('این کار از برنامه پروژه حذف شود؟')) perform();
}

export function openCreateWorkTaskSheet(options){ taskForm(options); }

let activeTaskDragCleanup = null;

export function bindTaskReorder(group, row, { projectId, workId, taskId, onChanged, documentRef = document }){
  const grip = row.querySelector('.wbs-grip');
  if(!grip) return;
  grip.addEventListener('pointerdown', event => {
    if(event.button === 2) return;
    event.preventDefault(); event.stopPropagation();
    activeTaskDragCleanup?.();
    const moving=row.parentElement?.classList.contains('wbs-task-branch')?row.parentElement:row;
    const rows = () => Array.from(group.querySelectorAll(':scope > .wbs-task-branch, :scope > .wbs-work-task'));
    const startRows = rows();
    if(startRows.length < 2) return;
    const initialIds = startRows.map(item => String(item.dataset.taskId));
    const pointerId = event.pointerId;
    const eventTarget = documentRef.defaultView || documentRef;
    const indicator = documentRef.createElement?.('span') || null;
    if(indicator){
      indicator.className = 'wbs-task-drop-indicator';
      group.appendChild(indicator);
    }
    let moved = false;
    let finished = false;
    row.classList.add('is-dragging');
    const move = ev => {
      if(ev.pointerId !== pointerId) return;
      ev.preventDefault?.();
      moved = true;
      const others = rows().filter(item => item !== moving);
      let before = null;
      for(const candidate of others){
        const rect = candidate.getBoundingClientRect();
        if(ev.clientY < rect.top + rect.height / 2){ before = candidate; break; }
      }
      if(before){
        group.insertBefore(moving, before);
      }else if(others.length){
        group.appendChild(moving);
      }
      if(indicator){
        group.insertBefore(indicator, before || moving);
        indicator.classList.add('is-visible');
      }
    };
    const cleanup = () => {
      if(finished) return false;
      finished = true;
      eventTarget.removeEventListener('pointermove', move, true);
      eventTarget.removeEventListener('pointerup', end, true);
      eventTarget.removeEventListener('pointercancel', end, true);
      if(eventTarget !== documentRef){
        documentRef.removeEventListener('pointermove', move);
        documentRef.removeEventListener('pointerup', end);
        documentRef.removeEventListener('pointercancel', end);
      }
      documentRef.defaultView?.removeEventListener('blur', end);
      documentRef.removeEventListener('visibilitychange', onVisibilityChange);
      if(grip.hasPointerCapture?.(pointerId)){
        try{ grip.releasePointerCapture(pointerId); }catch(_error){}
      }
      row.classList.remove('is-dragging');
      indicator?.remove();
      if(activeTaskDragCleanup === cleanup) activeTaskDragCleanup = null;
      return true;
    };
    const end = ev => {
      if(ev?.pointerId != null && ev.pointerId !== pointerId) return;
      if(!cleanup()) return;
      const orderedIds = rows().map(item => String(item.dataset.taskId));
      const changed = moved && orderedIds.some((id, index) => id !== initialIds[index]);
      if(!changed) return;
      const result = workTaskApi.reorder(projectId, workId, orderedIds);
      onChanged?.(result);
    };
    const onVisibilityChange = () => {
      if(documentRef.visibilityState === 'hidden') end();
    };
    activeTaskDragCleanup = cleanup;
    eventTarget.addEventListener('pointermove', move, { capture:true, passive:false });
    eventTarget.addEventListener('pointerup', end, true);
    eventTarget.addEventListener('pointercancel', end, true);
    if(eventTarget !== documentRef){
      documentRef.addEventListener('pointermove', move);
      documentRef.addEventListener('pointerup', end);
      documentRef.addEventListener('pointercancel', end);
    }
    documentRef.defaultView?.addEventListener('blur', end);
    documentRef.addEventListener('visibilitychange', onVisibilityChange);
    try{ grip.setPointerCapture(event.pointerId); }catch(_error){}
  });
}

export function treeWorkTypeChip(type){
  return type ? `<span class="wbs-type-chip ${TYPE_CLASSES.get(type) || 'type-7'}">${escapeHtml(type)}</span>` : '';
}

export function renderWorkTasks({ documentRef = document, projectId, work, view, onChanged, readOnly=false, canDelete=true, treeDepth=null }){
  const treeLayout = treeDepth !== null;
  const tasks = workTaskApi.list(projectId, work.id);
  if(!tasks.length) return null;
  const group = documentRef.createElement('div');
  group.className = 'wbs-work-tasks';
  group.setAttribute('role', 'list');
  const renderTask=(task,target,depth)=>{
    const children=tasks.filter(child=>child.parentTaskId===task.id);
    const expanded=isExpanded(projectId,task.id);
    const complete = isTaskComplete(task);
    const isContractorTask = task.type === 'پیمانکار';
    const contractor = !treeLayout && isContractorTask ? contactRepository.get(projectId, task.counterpartyContactId ?? task.contractorContactId) : null;
    const contact = !treeLayout && task.assigneeContactId ? contactRepository.get(projectId, task.assigneeContactId) : null;
    const details = treeLayout ? '' :
      `${isContractorTask ? `<span class="wbs-task-contractor">${contractor && !contractor.trashed ? escapeHtml(contactName(contractor)) : 'بدون پیمانکار'}</span>` : ''}${contact ? `<span class="wbs-task-assignee">${escapeHtml(contactName(contact))}</span>` : ''}${task.isSubwork?'':`<span class="wbs-task-priority priority-${task.priority}">${escapeHtml(PRIORITY_LABELS[task.priority] || PRIORITY_LABELS.normal)}</span>`}`;
    const row = documentRef.createElement('button');
    row.type = 'button';
    row.className = 'wbs-work-task' + (complete ? ' is-complete' : '');
    row.dataset.taskId = task.id;
    row.setAttribute('role', 'listitem');
    row.innerHTML = `
      ${treeLayout && readOnly ? '' : '<span class="wbs-grip" aria-label="جابجایی کار" role="button">⋮⋮</span>'}
      <span class="wbs-task-connector" aria-hidden="true"></span>
      <span class="wbs-task-content">
        <span class="wbs-task-main">${treeLayout || task.isSubwork?'':`<span class="wbs-type-chip ${TYPE_CLASSES.get(task.type) || 'type-7'}">${escapeHtml(task.type || '؟')}</span>`}<span class="wbs-task-title">${escapeHtml(task.title)}</span>${treeLayout && !task.isSubwork ? treeWorkTypeChip(task.type) : ''}</span>
        <span class="wbs-task-secondary">${details}${view === 'progress' ? `<span class="wbs-task-progress">٪${new Intl.NumberFormat('fa-IR').format(task.progress || 0)}</span>` : ''}${view === 'estimate' && task.type !== FOLLOW_UP_WORK_TYPE ? `<span class="wbs-task-cost">${new Intl.NumberFormat('fa-IR').format(taskCostOf(task))} تومان</span>` : ''}</span>
      </span>`;
    row.addEventListener('click', event => {
      if(event.target.closest('.wbs-grip')) return;
      taskForm({ fromTree:true, projectId, work, task, onChanged, readOnly, canDelete });
    });
    const branch=documentRef.createElement('div');
    branch.className='wbs-task-branch';
    branch.dataset.taskId=task.id;
    if(treeLayout){
      branch.className += ' wbs-tree-level-' + Math.min(8,depth);
      const continuation = documentRef.createElement('span');
      continuation.className = 'wbs-tree-continuation';
      continuation.setAttribute('aria-hidden','true');
      branch.appendChild(continuation);
    }
    const controls=documentRef.createElement('div');
    controls.className='wbs-task-branch-controls';
    if(children.length){
      const arrow=documentRef.createElement('button');
      arrow.type='button';arrow.className='wbs-chev';arrow.textContent=expanded?'▾':'◂';
      arrow.setAttribute('aria-label',expanded?'بستن زیرکارها':'باز کردن زیرکارها');
      arrow.setAttribute('aria-expanded',String(expanded));
      arrow.onclick=()=>{toggleExpanded(projectId,task.id);onChanged?.();};
      controls.append(arrow);
    }
    if(treeLayout && !children.length)controls.innerHTML='<span class="wbs-chev-spacer" aria-hidden="true"></span>';
    if(controls.childElementCount)branch.append(controls);
    branch.append(row);target.append(branch);
    if(expanded && children.length){
      const nested=documentRef.createElement('div');
      nested.className='wbs-work-tasks wbs-subwork-list';
      for(const child of children)renderTask(child,nested,depth+1);
      branch.append(nested);
    }
    if(!readOnly)bindTaskReorder(target,row,{projectId,workId:work.id,taskId:task.id,onChanged,documentRef});
  };
  tasks.filter(task=>!task.parentTaskId).forEach(task=>renderTask(task,group,treeDepth));
  return group;
}
