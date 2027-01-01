import {renderStageBoxes} from '../contracts/contractProgressView.js';
import {registeredRows,requestReviewNeeded,requestState} from '../../domain/wbs/purchaseRequest.js';
import {purchasePlan,purchaseTiming} from './purchaseTiming.js';
import {openPurchaseStop,showPurchaseStops,holdDuration} from './purchaseStopSheet.js';
import {itemTable,purchaseLines,purchaseNotes,exportPurchases} from './purchaseList.js';
import {purchaseSteps} from '../../domain/wbs/purchaseSteps.js';
import {needsQuoteReview,policyOf} from '../../domain/wbs/purchasePolicy.js';
import {executionApproverIds} from '../../domain/wbs/workTaskModel.js';
import {pendingPurchaseQuoteApprovers,purchaseQuoteKey} from '../../domain/wbs/purchaseOrder.js';
import {openFileViewer} from '../files/fileViewer.js';
import {renderTodayView} from './todayView.js';
import { canManageExecutionReports, canWriteProjectModule } from '../roleManagement/permissionState.js';
import { todayApi, COMMENT_MIN_LENGTH, REJECTION_MIN_LENGTH } from '../../domain/wbs/todayApi.js';
import { executionInterruption,executionReportDay, contractorForItem, remainingLabel, tehranTodayJalali, timeState } from '../../domain/wbs/todayDomain.js';
import { matchesPurchaseMode, collectShoppingItems } from '../../domain/wbs/shoppingDomain.js';
import { appendSheetPath, fieldRow, openWbsSheet, closeWbsSheet } from './wbsSheet.js';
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
    const quantitiesForOrder=new Intl.NumberFormat('fa-IR',{maximumSignificantDigits:15});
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
      for(const line of quote.lines||[]){
        const item=items.find(row=>row.id===line.itemId);
        if(!item)continue;
        const entry=documentRef.createElement('p');
        entry.textContent=[item.name,quantitiesForOrder.format(line.quantity)+' '+item.unit,formatMoney(line.unitPrice)+' / '+item.unit].join(' · ');
        details.append(entry);
      }
      if(quote.tax)row.append(' · مالیات '+formatMoney(quote.tax));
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
  const title=entity.title||entity.text||'خرید';
  const policy=policyOf(project.settings);
  const needsReview=requestReviewNeeded(entity,policy);
  const review=requestState(entity,policy);
  const lines=item.requestReview?review.rows:purchaseLines(entity);
  const stop=!pending && executionInterruption(entity,tehranTodayJalali());
  const {steps,label,next}=purchaseSteps(entity,policyOf(project.settings),pending);
  const quantity=toPersianDigits(String(lines.length));
  const overview=approval?.warehouse?
    '<strong>'+esc(title)+'</strong><small>'+esc(item.path.join(' ← '))+'</small>':
    `
    <strong>${esc(title)}</strong>
    <small>${esc(item.path.join(' ← '))}</small>
    <span class="purchase-line"><span class="buy-state ${next?'waiting':''}">${stop?esc('متوقف · '+stop.reason+' · '+holdDuration(stop)):label}</span><span class="${item.mode==='overdue'?'is-danger':''}">${esc(toPersianDigits(remainingLabel(entity,today)))}</span></span>
    <span class="purchase-line"><span>${assignee?'مسئول پیگیری: '+esc(contactName(assignee)):'بدون مسئول پیگیری'}</span>
      <span>${entity.purchaseRecord?.total?'فاکتور: '+formatMoney(entity.purchaseRecord.total):entity.purchaseQuote?.amount!=null?'پیش‌فاکتور: '+formatMoney(entity.purchaseQuote.amount):'برآورد: '+formatMoney(item.amount)}</span></span>`;
  card.innerHTML=approval?'<div class="purchase-summary">'+overview+'</div>':
    '<button class="purchase-overview" type="button" aria-haspopup="dialog">'+overview+'</button>';
  const panelHost=documentRef.createElement('div');
  panelHost.className='purchase-panels';
  function appendText(host,text){
    const row=documentRef.createElement('div');
    row.textContent=text;
    host.append(row);
  }
  function block(host,name,open=false){
    const details=documentRef.createElement('details');
    details.open=open;
    const caption=documentRef.createElement('summary');
    caption.textContent=name;
    details.append(caption);host.append(details);return details;
  }
  function link(host,name,handler){
    const btn=documentRef.createElement('button');
    btn.type='button';btn.textContent=name;btn.onclick=handler;host.append(btn);
    return btn;
  }
  function requestPanel(){
    const saved=registeredRows(entity,policy);
    const waiting=review.pending.length>0;
    const complete=review.complete;
    const rejected=needsReview && !!review.reason;
    const filed=waiting || complete || (!needsReview && saved.length>0);
    const rows=waiting?review.rows:complete?lines:saved;
    const stages=[{id:'items',label:'درخواست',done:filed || rejected}];
    if(needsReview)stages.push({id:'review',label:'تأیید درخواست',done:complete,rejected});
    const names=review.reviewers.map(id=>project.contacts?.find(c=>!c.trashed && String(c.id)===id));
    const ready=names.length && names.every(Boolean);
    const canAct=writable && !stop && !pending && !entity.completed;
    function openStage(event,step){
      const edit=canAct && step.id==='items' && !filed && !!review.remaining.length;
      const withdraw=canAct && step.id==='items' && (waiting || (!needsReview && saved.length>0));
      const selected=new Set((saved.length?saved:review.remaining).map(row=>row.id));
      const toast=message=>window.KarhaUI?.showToast?.(message);
      const stale='درخواست یا دسترسی تغییر کرده است. خرید را دوباره باز کنید.';
      function recall(){
        const reason=textArea(documentRef,'','reason');
        openWbsSheet({title:'پس گرفتن درخواست',saveLabel:'ثبت',keepParent:true,
          body(root){root.append(fieldRow('دلیل پس گرفتن',reason));},
          onSave(){
            if(!reason.value.trim()){toast('دلیل پس گرفتن را وارد کنید');return false;}
            const result=todayApi.withdrawPurchaseRequest(project.id,refOf(item),entity.updatedAt,currentActor,reason.value);
            if(!result.ok){toast(stale);return false;}
            closeWbsSheet();
            onChanged?.();
            toast('درخواست خرید پس گرفته شد');
            return true;
          }
        });
      }
      openWbsSheet({title:edit?'ثبت درخواست خرید':step.label,autoFocus:false,showSave:edit,saveLabel:'ثبت',
        body(root){
          root.classList.add('buy-detail','purchase-request-body');
          appendSheetPath(root.parentElement,title);
          if(needsReview)appendText(root,ready?'مسئول تأیید: '+names.map(c=>contactName(c)).join('، '):'مسئول تأیید را در ویرایش خرید یا تنظیمات خرید مشخص کنید.');
          if(rejected)appendText(root,'علت رد: '+review.reason);
          else if(waiting)appendText(root,'در انتظار تأیید');
          else if(complete)appendText(root,'درخواست تأیید شده است.');
          if(edit)root.append(itemTable(review.remaining,null,{selected}));
          else if(rows.length)root.append(itemTable(rows,null,{}));
          else appendText(root,'هنوز درخواستی ثبت نشده است.');
          const bottom=documentRef.createElement('div');
          bottom.className='request-bottom contract-history-sheet';
          if(withdraw)link(bottom,'پس گرفتن درخواست',recall).className='request-withdraw';
          const history=block(bottom,'تاریخچه');
          history.className='contract-history contract-history--titled';
          const events=entity.requestHistory||[];
          if(!events.length)appendText(history,'هنوز رویدادی ثبت نشده است.');
          for(const entry of [...events].reverse()){
            const row=documentRef.createElement('div');
            row.className='contract-history-entry';
            const part=(tag,cls,value)=>{
              const el=documentRef.createElement(tag);el.className=cls;el.textContent=value;row.append(el);return el;
            };
            part('div','contract-history-event',entry.event);
            const person=project.contacts?.find(c=>String(c.id)===entry.contactId);
            part('div','contract-history-actor',person?contactName(person):entry.name);
            if(entry.reason)part('p','',entry.reason);
            const date=new Date(entry.at);
            const stamp=part('div','contract-history-stamp',date.toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran',month:'long',year:'numeric',day:'numeric'}));
            const time=documentRef.createElement('span');
            time.textContent=date.toLocaleTimeString('fa-IR',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit'});
            stamp.append(time);history.append(row);
          }
          root.append(bottom);
        },
        onSave(){
          if(!edit)return false;
          if(!selected.size){toast('حداقل یک قلم انتخاب کنید');return false;}
          if(needsReview && !ready){toast('مسئول تأیید درخواست خرید را انتخاب کنید');return false;}
          const result=todayApi.registerPurchaseRequest(project.id,refOf(item),[...selected],entity.updatedAt,currentActor);
          if(!result.ok){toast(stale);return false;}
          onChanged?.();
          toast(needsReview?'درخواست خرید ثبت و ارسال گردید':'درخواست خرید ثبت گردید');
          return true;
        }
      });
    }
    const panel=documentRef.createElement('section');
    panel.className='contract-workflow-panel'+(rejected?' is-rejected':'');
    const body=documentRef.createElement('div');
    body.className='contract-workflow-body';
    body.append(renderStageBoxes(documentRef,stages,'مراحل درخواست خرید',{horizontal:true},openStage,true));
    panel.append(body);
    return panel;
  }
  if(lines.length && (!approval || item.requestReview))card.append(requestPanel());
  card.append(panelHost);
  function showItems(host,edit){
    if(lines.length)host.append(itemTable(lines,edit));
    else appendText(host,'هنوز قلمی ثبت نشده است.');
    if(purchaseNotes(entity))appendText(block(host,'توضیحات تکمیلی'),purchaseNotes(entity));
    if(approval)return;
    const bar=documentRef.createElement('div');bar.className='buy-links';host.append(bar);
    if(edit){
      link(bar,'+ افزودن کالا',()=>edit());
      link(bar,'+ افزودن خدمات',()=>edit(undefined,'service'));
    }
    if(lines.length)link(bar,'خروجی لیست',()=>exportPurchases(project,[item]));
  }
  const info=block(panelHost,'اقلام خرید ('+quantity+')',!!approval);
  info.className='purchase-info';
  showItems(info);
  if(approval?.warehouse)return card;
  const approver=project.contacts?.find(c=>String(c.id)===String(entity.approvalContactId));
  const meta=(approver?'مسئول تأیید: '+contactName(approver)+' · ':'')+'زمان‌بندی: '+dateText+' · اهمیت: '+priority+(contractor?' · پیمانکار: '+contactName(contractor):'');
  const actions=documentRef.createElement('div');actions.className='today-task-actions';
  if(approval){
    if(item.requestReview)appendText(info,'اقلام ارسال‌شده برای تأیید درخواست خرید');
    appendText(info,meta);
    appendPurchaseDocuments(info,documentRef,project,entity);
    if(approval.action){
      actions.appendChild(approval.action);
      if(approval.rejectAction)actions.appendChild(approval.rejectAction);
      card.appendChild(actions);
    }
    card.appendChild(renderReports(documentRef,entity));
    return card;
  }
  const operations=block(panelHost,'عملیات');
  operations.className='purchase-operations';
  const panels=[info,operations];
  for(const panel of panels) panel.ontoggle=()=>{
    if(panel.open) for(const other of panels) if(other!==panel) other.open=false;
  };
  const log=(day=today)=>openDailyExecutionReport({projectId:project.id,item,actor:currentActor,day,onChanged,
    onSubmitted(updated){activeMode=timeState(updated,tehranTodayJalali());},subject:'خرید',purchaseNote:true});
  const complete=documentRef.createElement('button');
  complete.type='button';
  complete.textContent=pending?'پس گرفتن درخواست تأیید':'اعلام اتمام خرید';
  complete.onclick=()=>{
    if(pending){
      const result=todayApi.withdrawCompletion(activeProjectId,refOf(item),actor());
      if(!result.ok){window.KarhaUI?.showToast?.('لغو ارسال ممکن نیست');return;}
      activeMode=timeState(result.entity,tehranTodayJalali());onChanged?.();return;
    }
    openWbsSheet({title:'اعلام اتمام خرید',saveLabel:'تأیید',autoFocus:false,
      body(root){root.textContent='خرید «'+title+'» انجام شده است؟';},
      onSave(){
        const result=todayApi.finishPurchase(project.id,refOf(item),currentActor);
        if(!result.ok){
          window.KarhaUI?.showToast?.(result.message || 'وضعیت یا دسترسی خرید را بررسی کنید');
          return false;
        }
        activeMode='pending';onChanged?.();return true;
      }
    });
  };
  const mayApprove=writable && isExecutionApprover(entity,currentActor);
  if(pending){
    if(mayApprove){const approve=documentRef.createElement('button');approve.type='button';approve.textContent='تأیید خرید';approve.addEventListener('click',()=>{todayApi.approve(activeProjectId,refOf(item),actor());onChanged?.();});const reject=documentRef.createElement('button');reject.type='button';reject.className='is-danger';reject.textContent='رد';reject.addEventListener('click',()=>openReject(item,onChanged));actions.append(approve,reject);}
  }
  if(!stop && (assigned && !entity.completed || manager && !pending))actions.prepend(complete);
  if(!pending && assigned && currentActor.contactId && String(entity.assigneeContactId)===String(currentActor.contactId)){
    if(stop){
      link(actions,'مشاهده توقف',()=>openDetail('holds'));
      link(actions,'ازسرگیری خرید',()=>{
        const result=todayApi.saveInterruption(project.id,refOf(item),{id:stop.id,resume:true},currentActor);
        if(!result.ok)return window.KarhaUI?.showToast?.(result.resumeOn?'تاریخ مجاز ازسرگیری '+formatDate(result.resumeOn):'شرایط شروع مجدد را بررسی کنید');
        activeMode=timeState(result.entity,tehranTodayJalali());onChanged?.();
      });
    }else link(actions,'ثبت توقف',()=>openPurchaseStop(project,item,currentActor,onChanged));
  }
  actions.classList.add('buy-links');
  operations.append(actions);
  if(!pending && assigned && !stop){
    const slot=documentRef.createElement('span');slot.className='today-status-slot';
    const start=link(slot,entity.actualStart?'لغو شروع':'شروع',()=>{
      const result=entity.actualStart?todayApi.cancelStart(project.id,refOf(item),currentActor):todayApi.start(project.id,refOf(item),currentActor);
      if(result.ok)onChanged?.();
    });
    start.className=entity.actualStart?'today-cancel-start':'today-start';
    actions.append(slot);
  }
  const openDetail=(section='')=>{
    const overlay=openWbsSheet({title,showSave:false,autoFocus:false,reuseHistoryOnReplace:true,historyKey:'shopping:'+project.id+':'+item.kind+':'+item.id,
      body(root){
        root.classList.add('buy-detail');
        const path=documentRef.createElement('small');path.textContent=item.path.join(' ← ');root.append(path);
        showItems(block(root,'اقلام خرید ('+quantity+')',true),editItems);
        const timeline=block(root,'مراحل خرید',true);
        for(const step of steps){
          const row=documentRef.createElement('div');
          row.className='buy-step '+(step.done?'done':step===next?'waiting':'');
          row.textContent=step===next?step.waiting:step.name;timeline.append(row);
        }
        if(stop)appendText(timeline,[stop.reason,stop.description,formatDate(stop.day)].filter(Boolean).join(' · '));
        else if(pending || entity.completed)timeline.append(label);
        const holds=(entity.executionHistory||[]).filter(entry=>entry.type==='execution_obstacle').reverse();
        if(holds.length)showPurchaseStops(block(root,'توقف‌های خرید',section==='holds'||!!stop),holds,project,item,currentActor,manager,onChanged);
        const planned=item.kind==='standalone'?entity:purchasePlan(project).get(String(item.id))||entity;
        for(const line of purchaseTiming(planned))appendText(timeline,line);
        const docs=block(root,'اسناد خرید');
        appendPurchaseDocuments(docs,documentRef,project,entity);
        if(!docs.querySelector('details'))docs.append('سندی ثبت نشده است.');
        const reports=block(root,'گزارش‌ها و نظرات',section==='reports');
        if((manager || assigned && !pending) && !stop){
          link(reports,'ثبت یادداشت',()=>log());
        }
        reports.append(renderReports(documentRef,entity,manager?log:null),renderComments(documentRef,item,()=>{closeWbsSheet();onChanged?.();},writable));
        block(root,'مشخصات خرید').append(meta+' · برآورد: '+formatMoney(item.amount)+' · '+(assignee?contactName(assignee):'بدون مسئول'));
        appendPurchaseHistory(root,documentRef,entity);
        if(section==='history')root.querySelector('.today-history')?.setAttribute('open','');
      }
    });
    overlay.classList.add('today-detail-overlay','buy-overlay');
    if(section && section!=='holds')overlay.querySelector(section==='reports'?'.today-comments':'.today-history')?.scrollIntoView?.({block:'center'});
  };
  let editItems;
  const menu=block(card,'•••');
  menu.className='buy-menu';
  menu.querySelector('summary').setAttribute('aria-label','گزینه‌های خرید');
  const links=documentRef.createElement('div');menu.append(links);
  menu.addEventListener('click',e=>{if(e.target.closest('button'))menu.open=false;});
  menu.onfocusout=e=>{if(e.relatedTarget && !menu.contains(e.relatedTarget))menu.open=false;};
  link(links,'گزارش‌ها و نظرات',()=>openDetail('reports'));
  if(lines.length)link(links,'اشتراک‌گذاری',()=>exportPurchases(project,[item]));
  if(entity.formHistory?.length || entity.executionHistory?.length)link(links,'تاریخچه',()=>openDetail('history'));
  card.bindPurchaseEdit=(edit,remove)=>{
    link(links,'ویرایش خرید',()=>edit());
    if(remove)link(links,'حذف خرید',remove);
    editItems=(id,kind)=>edit('items',id,kind);
    info.replaceChildren(info.querySelector('summary'));
    showItems(info,editItems);
    if(item.kind!=='work' && !pending && !entity.completed && !stop){
      const rules=policyOf(project.settings);
      const operations=[
        ['quote','پیش‌فاکتور',rules.quote!=='off'],
        ['order','سفارش',true],
        ['invoice','فاکتور',rules.invoice!=='off'],
        ['payment','پرداخت',true],
        ['delivery','تحویل',rules.delivery!=='off'],
      ].filter(([, ,enabled])=>enabled);
      const more=block(actions,'اسناد و پرداخت');
      for(const [section,name] of operations){
        const current=label==='در انتظار '+name;
        link(current?actions:more,'ثبت '+name,()=>edit(section));
      }
    }
  };
  if(!actions.childElementCount)link(actions,'مشاهده گزارش‌ها',()=>openDetail('reports'));
  card.querySelector('.purchase-overview').onclick=()=>openDetail();
  return card;
}

export function renderShoppingView(project,documentRef=document,onChanged){
  activeProject=project;
  if(activeProjectId!==String(project?.id||'')){activeProjectId=String(project?.id||'');activeMode='today';}
  return renderTodayView(project,documentRef,onChanged,{shopping:{
    mode:activeMode,setMode:mode=>{activeMode=mode;},exportPurchases,matchesPurchaseMode,collect:collectShoppingItems,renderCard:renderShoppingCard,
  }});
}
