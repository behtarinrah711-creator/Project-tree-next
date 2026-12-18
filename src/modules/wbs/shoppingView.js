import {needsQuoteReview,policyOf} from '../../domain/wbs/purchasePolicy.js';
import {executionApproverIds} from '../../domain/wbs/workTaskModel.js';
import {pendingPurchaseQuoteApprovers,purchaseQuoteKey} from '../../domain/wbs/purchaseOrder.js';
import {openFileViewer} from '../files/fileViewer.js';
import {renderTodayView} from './todayView.js';
import { canManageExecutionReports, canWriteProjectModule } from '../roleManagement/permissionState.js';
import { todayApi, COMMENT_MIN_LENGTH, REJECTION_MIN_LENGTH } from '../../domain/wbs/todayApi.js';
import { executionReportDay, contractorForItem, remainingLabel, tehranTodayJalali, timeState } from '../../domain/wbs/todayDomain.js';
import { collectShoppingItems, shoppingStatusLabel } from '../../domain/wbs/shoppingDomain.js';
import { fieldRow, openWbsSheet, closeWbsSheet } from './wbsSheet.js';
import { toPersianDigits } from '../../ui/digits.js';
import { currentExecutionActor, isExecutionApprover, isExecutionAssignee } from './executionActor.js';
import { appendReportPhotos, openDailyExecutionReport } from './dailyExecutionReport.js';

export const SHOPPING_ICON = 'M221-120q-27 0-48-16.5T144-179L42-549q-5-19 6.5-35T80-600h190l176-262q5-8 14-13t19-5q10 0 19 5t14 13l176 262h192q20 0 31.5 16t6.5 35L816-179q-8 26-29 42.5T739-120H221Zm-1-80h520l88-320H132l88 320Zm316.5-103.5Q560-327 560-360t-23.5-56.5Q513-440 480-440t-56.5 23.5Q400-393 400-360t23.5 56.5Q447-280 480-280t56.5-23.5ZM367-600h225L479-768 367-600Zm113 240Z';

const PRIORITIES=Object.freeze({low:'بحرانی',normal:'عادی',high:'مهم'});
let activeMode='today';let activeProjectId=null;let activeProject=null;

function actor(){return currentExecutionActor(activeProject);}
function esc(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
function refOf(item){return{kind:item.kind,id:item.id,workId:item.workId};}
function contactName(contact){return[contact?.type,contact?.firstName,contact?.lastName].filter(Boolean).join(' ').trim()||contact?.name||'';}
function formatDate(value){const parts=String(value||'').split('/');if(parts.length!==3)return toPersianDigits(String(value||''));return`${toPersianDigits(Number(parts[1]))}/${toPersianDigits(Number(parts[2]))}`;}
function formatMoment(value){return value?new Intl.DateTimeFormat('fa-IR-u-ca-persian',{timeZone:'Asia/Tehran',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'';}
function formatMoney(value){return`${new Intl.NumberFormat('fa-IR').format(Math.max(0,Number(value)||0))} تومان`;}
function reportsOf(entity){return(entity.executionReports||[]).filter(report=>report&&!report.trashed).slice().reverse();}
function commentsOf(entity){return(entity.executionComments||[]).filter(comment=>comment&&!comment.trashed).slice().sort((a,b)=>Number(b.createdAt)-Number(a.createdAt));}
function textArea(documentRef,value,name){const field=documentRef.createElement('textarea');field.className='wbs-input today-textarea';field.name=name;field.value=value||'';return field;}
function openReject(item,onChanged){openWbsSheet({title:'رد تأیید خرید',saveLabel:'ثبت رد',body(root){root.appendChild(fieldRow('علت رد',textArea(document,'','rejectionReason')));},onSave(root){const result=todayApi.reject(activeProjectId,refOf(item),root.querySelector('[name="rejectionReason"]').value,actor());if(!result.ok){window.KarhaUI?.showToast?.(`علت رد حداقل ${toPersianDigits(REJECTION_MIN_LENGTH)} حرف باشد`);return false;}activeMode=timeState(result.entity, tehranTodayJalali());onChanged?.();return true;}});}
function renderReports(documentRef,entity,edit){const host=documentRef.createElement('div');host.className='today-reports';reportsOf(entity).forEach(report=>{const row=documentRef.createElement('article');row.className='today-report';row.innerHTML=`<p>${esc(report.description)}</p><div>${esc(report.createdBy?.name||'کاربر')} · ${esc(formatMoment(report.createdAt))}${report.updatedAt?` · <b>ویرایش‌شده ${esc(formatMoment(report.updatedAt))}</b>`:''}</div>`;appendReportPhotos(row,report.photos);
  if(edit){
    const button=documentRef.createElement("button");
    button.type="button";button.textContent="ویرایش گزارش";
    button.onclick=()=>edit(executionReportDay(report));
    row.append(button);
  }
  host.appendChild(row);});return host;}
function renderComments(documentRef,item,onChanged,writable){
  const host=documentRef.createElement('div');host.className='today-comments';const comments=commentsOf(item.entity);let expanded=false;const list=documentRef.createElement('div');
  const paint=()=>{list.replaceChildren();(expanded?comments:comments.slice(0,2)).forEach(comment=>{const row=documentRef.createElement('div');row.className='today-comment'+(comment.type==='approval_rejected'?' is-rejection':'');row.innerHTML=`<p>${esc(comment.text)}</p><span>${esc(comment.createdBy?.name||'کاربر')} · ${esc(formatMoment(comment.createdAt))}</span>`;list.appendChild(row);});};paint();host.appendChild(list);
  if(comments.length>2){const more=documentRef.createElement('button');more.type='button';more.className='today-show-comments';more.textContent=`مشاهده ${toPersianDigits(comments.length-2)} نظر قبلی`;more.addEventListener('click',()=>{expanded=true;paint();more.remove();});host.appendChild(more);}
  if(!writable)return host;
  const form=documentRef.createElement('form');form.className='today-comment-form';form.innerHTML=`<input class="wbs-input" name="comment" minlength="${COMMENT_MIN_LENGTH}" placeholder="افزودن نظر"><button type="submit">ثبت</button>`;form.addEventListener('submit',event=>{event.preventDefault();const result=todayApi.addComment(activeProjectId,refOf(item),form.elements.comment.value,actor());if(!result.ok){window.KarhaUI?.showToast?.(`نظر حداقل ${toPersianDigits(COMMENT_MIN_LENGTH)} حرف باشد`);return;}onChanged?.();});host.appendChild(form);return host;
}

function appendPurchaseDocuments(card,documentRef,project,entity){
  const items=Array.isArray(entity.purchaseItems)?entity.purchaseItems.filter(item=>item?.name):[];
  if(items.length){
    const details=documentRef.createElement('details');
    const summary=documentRef.createElement('summary');
    summary.textContent=`اقلام خرید · ${toPersianDigits(items.length)} قلم`;
    const list=documentRef.createElement('ul');
    const quantities=new Intl.NumberFormat('fa-IR',{maximumSignificantDigits:15});
    for(const item of items){
      const line=documentRef.createElement('li');
      line.textContent=[item.name,item.specification,quantities.format(item.quantity)+' '+item.unit].filter(Boolean).join(' · ');
      list.append(line);
    }
    details.append(summary,list);
    card.append(details);
  }
  const record=entity.purchaseRecord;
  if(record && (record.total || record.paid || record.delivered || record.invoice?.length)){
    const info=documentRef.createElement('details');
    const summary=documentRef.createElement('summary');
    summary.textContent='فاکتور، پرداخت و تحویل';
    info.append(summary);
    const person=id=>contactName(project.contacts?.find(c=>String(c.id)===id));
    const line=value=>{const row=documentRef.createElement('p');row.textContent=value;info.append(row);};
    if(record.total)line('فاکتور · '+formatDate(record.date)+' · '+formatMoney(record.total));
    if(record.paid)line('پرداخت · '+person(record.payer)+' · '+formatDate(record.paidDate)+' · '+formatMoney(record.paidAmount));
    if(record.delivered)line('تحویل · '+person(record.receiver)+' · '+formatDate(record.deliveryDate)+' · '+toPersianDigits(record.quantity)+' '+record.unit);
    for(const [key,label] of [['invoice','فاکتور'],['paymentFiles','رسید پرداخت'],['receipt','رسید تحویل']]){
      for(const file of record[key]||[]){
        const open=documentRef.createElement('button');
        open.type='button';
        open.textContent=label+' · '+file.name;
        open.onclick=()=>openFileViewer(file,{onError:message=>window.KarhaUI?.showToast?.(message)});
        info.append(open);
      }
    }
    card.append(info);
  }
  if(entity.purchaseQuote || entity.purchaseOrder){
    const details=documentRef.createElement('details');
    const summary=documentRef.createElement('summary');
    summary.textContent='پیش‌فاکتور و سفارش';
    details.append(summary);
    const quote=entity.purchaseQuote;
    const supplier=(project.contacts||[]).find(contact=>!contact.trashed &&
      String(contact.id)===String(entity.purchaseOrder?.supplierId || quote?.supplierId));
    if(supplier){
      const seller=documentRef.createElement('p');
      seller.textContent='فروشنده: '+contactName(supplier);
      details.append(seller);
    }
    if(quote){
      const row=documentRef.createElement('p');
      row.textContent=['پیش‌فاکتور '+quote.number,formatDate(quote.date),formatMoney(quote.amount),
        quote.deliveryDate && 'موعد پیشنهادی '+formatDate(quote.deliveryDate)].filter(Boolean).join(' · ');
      details.append(row);
      if(purchaseQuoteKey(entity) && needsQuoteReview(entity,policyOf(project.settings))){
        const state=documentRef.createElement('p');
        state.textContent=!executionApproverIds(entity).length?'مسئول تأیید پیش‌فاکتور مشخص نشده':pendingPurchaseQuoteApprovers(entity).length?'پیش‌فاکتور در انتظار تأیید':'پیش‌فاکتور تأیید شده';
        details.append(state);
      }
      for(const file of quote.files||[]){
        const open=documentRef.createElement('button');
        open.type='button';
        open.textContent=file.name || 'مشاهدهٔ پیش‌فاکتور';
        open.onclick=()=>openFileViewer(file,{onError:message=>window.KarhaUI?.showToast?.(message)});
        details.append(open);
      }
    }
    if(entity.purchaseOrder){
      const row=documentRef.createElement('p');
      row.textContent='سفارش ثبت‌شده · موعد تحویل '+formatDate(entity.purchaseOrder.deliveryDate);
      details.append(row);
      const list=documentRef.createElement('ul');
      const quantitiesForOrder=new Intl.NumberFormat('fa-IR',{maximumSignificantDigits:15});
      for(const line of entity.purchaseOrder.lines||[]){
        const item=items.find(value=>value.id===line.itemId);
        if(!item)continue;
        const entry=documentRef.createElement('li');
        entry.textContent=[item.name,quantitiesForOrder.format(line.quantity)+' '+item.unit,
          line.unitPrice!=null && formatMoney(line.unitPrice)+' / '+item.unit].filter(Boolean).join(' · ');
        list.append(entry);
      }
      details.append(list);
    }
    card.append(details);
  }
}

function appendPurchaseHistory(card,documentRef,entity){
  const history=[...(entity.executionHistory||[]),...(entity.formHistory||[])].sort((a,b)=>Number(b.at)-Number(a.at));
  if(history.length){ const details=documentRef.createElement('details'); details.className='today-history'; details.innerHTML='<summary>تاریخچه</summary>'; history.forEach(entry=>{ const row=documentRef.createElement('div'); row.textContent=`${({work_form_saved:'ویرایش خرید',odd_job_created:'ثبت خرید',odd_job_edited:'ویرایش خرید',started:'شروع شد',start_cancelled:'شروع لغو شد',report_created:'گزارش ثبت شد',report_edited:'گزارش ویرایش شد',comment_added:'نظر ثبت شد',marked_complete:'انجام‌شده اعلام شد',completed_without_approval:'بدون نیاز به تأیید تکمیل شد',sent_for_approval:'برای تأیید ارسال شد',approval_rejected:'تأیید رد شد',returned_to_active:'به فهرست فعال برگشت',completion_withdrawn:'تیک انجام‌شدن برداشته شد',returned_to_previous:'به تب قبلی برگشت',approved:'تأیید نهایی شد'})[entry.type||entry.action]||entry.type||entry.action} · ${entry.actor?.name||'کاربر'} · ${formatMoment(entry.at)}`;
    if(entry.reason)row.append(' · '+entry.reason);
    if(entry.previousDescription!=null)row.append(' · متن قبلی: '+entry.previousDescription);
    if(entry.description!=null)row.append(' · متن ثبت‌شده: '+entry.description);
    if(entry.previousProgress!=null && entry.progress!==entry.previousProgress)row.append(' · پیشرفت از '+toPersianDigits(entry.previousProgress)+' به '+toPersianDigits(entry.progress)+' درصد');
    details.appendChild(row); }); card.appendChild(details); }
}

export function renderShoppingCard(documentRef,project,item,today,onChanged,approval){
  const entity=item.entity;const assignee=(project.contacts||[]).find(contact=>String(contact.id)===String(entity.assigneeContactId||''));const contractor=contractorForItem(project,item).contact;const priority=PRIORITIES[entity.priority]||PRIORITIES.normal;
  const dateText=entity.scheduleStart&&entity.scheduleEnd?(entity.scheduleStart===entity.scheduleEnd?formatDate(entity.scheduleStart):`${formatDate(entity.scheduleStart)} ← ${formatDate(entity.scheduleEnd)}`):'بدون تاریخ';
  const card=documentRef.createElement('article');card.className='today-task-card shopping-item-card';card.dataset.entityId=item.id;card.dataset.entityKind=item.kind;
  const pending=item.mode==='pending';
  const writable=!approval && canWriteProjectModule(project.id,'execution:shopping');
  const currentActor=currentExecutionActor(project);const assigned=writable && isExecutionAssignee(entity,currentActor);
  const manager=writable && canManageExecutionReports(project.id,'execution:shopping');
  const statusText=pending || !assigned
    ? `<span class="today-status-slot">وضعیت: ${esc(shoppingStatusLabel(entity))}</span>`
    : (entity.actualStart
      ? `<span class="today-status-slot">وضعیت: ${esc(shoppingStatusLabel(entity))} <button type="button" class="today-cancel-start today-status-action" aria-label="لغو شروع">لغو شروع</button></span>`
      : '<span class="today-status-slot">وضعیت: <button type="button" class="today-start today-status-action" aria-label="شروع">شروع</button></span>');
  const approver=(project.contacts||[]).find(contact=>String(contact.id)===String(entity.approvalContactId||''));
  const title=entity.title||entity.text||'خرید';
  const progress=Math.min(100,Math.max(0,Number(entity.progress)||0));
  const latest=reportsOf(entity)[0];
  const status=assigned && !pending && !entity.actualStart && !progress?'آماده شروع':shoppingStatusLabel(entity);
  const overview=`
    <span class="purchase-line"><strong>${esc(title)}</strong><b dir="ltr">٪${toPersianDigits(progress)}</b></span>
    <small>${esc(item.path.join(' ← '))}</small>
    <span class="purchase-track"><span style="width:${progress}%"></span></span>
    <span class="purchase-line"><span>${esc(status)}</span><span>${esc(remainingLabel(entity,today))}</span></span>
    <span class="purchase-line"><span>${assignee?'مسئول پیگیری: '+esc(contactName(assignee)):'بدون مسئول پیگیری'}</span>
      <span>${entity.purchaseRecord?.total?'فاکتور: '+formatMoney(entity.purchaseRecord.total):entity.purchaseQuote?.amount!=null?'پیش‌فاکتور: '+formatMoney(entity.purchaseQuote.amount):'برآورد: '+formatMoney(item.amount)}</span></span>`;
  card.innerHTML=`
    ${approval?'<div class="purchase-summary">'+overview+'</div>':
      '<button class="purchase-overview" type="button" aria-haspopup="dialog">'+overview+
      (latest?.description?'<small>'+esc(latest.description)+'</small>':'')+'</button>'}
    <div class="purchase-panels">
      ${approval?'':'<details class="purchase-operations"><summary>عملیات و نظر</summary>'+statusText+'</details>'}
      <details class="purchase-info" ${approval?'open':''}><summary>جزئیات</summary>
        <div>زمان‌بندی: ${esc(dateText)} · اهمیت: ${esc(priority)}</div>
        <div>برآورد: ${formatMoney(item.amount)}</div>
        ${contractor?'<div>پیمانکار: '+esc(contactName(contractor))+'</div>':''}
        ${approver?'<div>مسئول تأیید: '+esc(contactName(approver))+'</div>':''}
      </details>
    </div>`;
  appendPurchaseDocuments(card.querySelector('.purchase-info'),documentRef,project,entity);
  const actions=documentRef.createElement('div');actions.className='today-task-actions';
  if(approval){
    if(approval.action){
      actions.appendChild(approval.action);
      card.appendChild(actions);
    }
    card.appendChild(renderReports(documentRef,entity));
    return card;
  }
  const panels=card.querySelectorAll('.purchase-panels > details');
  for(const panel of panels) panel.ontoggle=()=>{
    if(panel.open) for(const other of panels) if(other!==panel) other.open=false;
  };
  const log=(day=today)=>openDailyExecutionReport({projectId:project.id,item,actor:currentActor,day,onChanged,
    onSubmitted(updated){activeMode=timeState(updated,tehranTodayJalali());},subject:'خرید'});
  const complete=documentRef.createElement('button');
  complete.type='button';
  complete.textContent=pending?'پس گرفتن درخواست تأیید':'ثبت گزارش';
  complete.onclick=()=>{
    if(pending){
      const result=todayApi.withdrawCompletion(activeProjectId,refOf(item),actor());
      if(!result.ok){window.KarhaUI?.showToast?.('لغو ارسال ممکن نیست');return;}
      activeMode=timeState(result.entity,tehranTodayJalali());onChanged?.();return;
    }
    log();
  };
  const mayApprove=writable && isExecutionApprover(entity,currentActor);
  if(pending){
    if(mayApprove){const approve=documentRef.createElement('button');approve.type='button';approve.textContent='تأیید خرید';approve.addEventListener('click',()=>{todayApi.approve(activeProjectId,refOf(item),actor());onChanged?.();});const reject=documentRef.createElement('button');reject.type='button';reject.className='is-danger';reject.textContent='رد';reject.addEventListener('click',()=>openReject(item,onChanged));actions.append(approve,reject);}
  } else {
    card.querySelector('.today-start')?.addEventListener('click',()=>{todayApi.start(activeProjectId,refOf(item),actor());onChanged?.();});
    card.querySelector('.today-cancel-start')?.addEventListener('click',()=>{todayApi.cancelStart(activeProjectId,refOf(item),actor());onChanged?.();});
  }
  const operations=card.querySelector('.purchase-operations');
  if(assigned || manager && !pending) actions.prepend(complete);
  if(manager && pending){
    const report=documentRef.createElement('button');
    report.type='button';report.textContent='ثبت گزارش';
    report.onclick=()=>log();
    actions.prepend(report);
  }
  operations.append(actions,renderComments(documentRef,item,onChanged,writable));
  if(!writable && !commentsOf(entity).length) operations.remove();
  card.querySelector('.purchase-overview').onclick=()=>openWbsSheet({
    title,showSave:false,autoFocus:false,
    body(root){
      const summary=documentRef.createElement('div');
      summary.className='purchase-summary';
      summary.innerHTML=overview;
      root.append(summary,renderReports(documentRef,entity,manager?log:null));
      root.append(renderComments(documentRef,item,()=>{closeWbsSheet();onChanged?.();},writable));
      appendPurchaseDocuments(root,documentRef,project,entity);
      appendPurchaseHistory(root,documentRef,entity);
    }
  });
  return card;
}

export function renderShoppingView(project,documentRef=document,onChanged){
  activeProject=project;
  if(activeProjectId!==String(project?.id||'')){activeProjectId=String(project?.id||'');activeMode='today';}
  return renderTodayView(project,documentRef,onChanged,{shopping:{
    mode:activeMode,setMode:mode=>{activeMode=mode;},collect:collectShoppingItems,renderCard:renderShoppingCard,
  }});
}
