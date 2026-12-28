import {isOnAccountPayment} from '../../domain/contractStatements.js';
import {openWbsSheet} from '../wbs/wbsSheet.js';
const labels={edit_document:'سند توسط مالک ویرایش شد',finance_review_skipped:'نیازی به تأیید مالی نبود',edit_payment:'ویرایش واریزی',close_contract:'قرارداد خاتمه یافت',reopen_contract:'قرارداد از بایگانی خارج شد',request_statement_correction:'درخواست اصلاح صورت‌وضعیت ثبت شد',approve_statement_correction:'اصلاح صورت‌وضعیت تأیید شد',reject_statement_correction:'درخواست اصلاح رد شد',void_statement_payment:'ثبت پرداخت ابطال شد',edit_advance:'پیش‌پرداخت ویرایش شد',record_payment:'پرداخت ثبت شد',complete_submit:'اعلام تکمیل شد و برای تأیید ارسال شد',edit_contract:'قرارداد ویرایش شد',edit_review:'مسئول تأیید قرارداد را ویرایش کرد',reopen_signed_contract:'قرارداد برای ویرایش به پیش‌نویس برگشت',confirm_signed:'نسخه امضاشده تأیید شد',approve_finance:'توسط بخش مالی تأیید شد',reject_finance:'توسط بخش مالی رد شد',revoke_finance:'تأیید مالی پس گرفته شد',add_signed:'نسخه امضاشده افزوده شد',remove_signed:'پیوست امضاشده حذف شد',replace_signed:'پیوست امضاشده جایگزین شد',send_finance:'به واحد مالی ارسال شد',withdraw_finance:'از واحد مالی پس گرفته شد',complete:'تکمیل قرارداد اعلام شد',cancel_completion:'اعلام تکمیل لغو شد',withdraw_submission:'از تأیید پس گرفته شد',create:'ایجاد شد',submit:'برای تأیید ارسال شد',approve:'تأیید شد',reject:'برای اصلاح برگشت داده شد',revoke:'تأیید لغو شد'};
const historyDate=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{timeZone:'Asia/Tehran',year:'numeric',month:'long',day:'numeric'});
const historyTime=new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const moment=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{timeZone:'Asia/Tehran',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export function renderContractHistory(documentRef,contract,{finance=false,compact=false,actions,payment,showPaymentAmount=true,eventLabels={}}={}){
  const details=documentRef.createElement('details');details.className='contract-history';
  const summary=documentRef.createElement('summary');summary.textContent='تاریخچه';details.appendChild(summary);
  details.onclick=event=>event.stopPropagation();
  const financialActions=['send_finance','withdraw_finance','approve_finance','reject_finance','revoke_finance'];
  const history=contract.approvalHistory||[];
  const isAddendum=!!contract.parentContractId;
  const isAdvance=contract.statementType==='advance';
  const creation=contract.creationEvent || (!history.some(entry=>entry.action==='create') && contract.createdAt
    ? {action:'create',at:contract.createdAt,actor:contract.createdBy || (isAdvance?contract.submittedBy:undefined)} : null);
  const completion=isAddendum && contract.completedAt && !history.some(e=>e.action==='complete' && e.at===contract.completedAt)
    ? {action:'complete',at:contract.completedAt,actor:contract.completedBy} : null;
  const fullHistory=finance && !isAdvance?(contract.financeHistory || history.filter(e=>financialActions.includes(e.action)))
    : [creation,completion,...history].filter(Boolean);
  const events=payment
    ? [{action:'record_payment',at:payment.at,actor:payment.actor,amount:payment.amount}]
    : actions?fullHistory.filter(entry=>actions.includes(entry.action)):fullHistory;
  const entries=[];
  const actorsMatch=(a,b)=>a.at===b.at && (a.actor?.id || a.actor?.name)===(b.actor?.id || b.actor?.name);
  for(const entry of events){
    const last=entries.at(-1);
    if(last && ['complete','submit'].includes(entry.action) && ['complete','submit'].includes(last.action) && entry.action!==last.action && actorsMatch(entry,last)){
      entries[entries.length-1]={...last,...entry,manualFields:last.manualFields || entry.manualFields,action:'complete_submit'};
    }else entries.push(entry);
  }
  if(isAddendum)entries.reverse();
  entries.sort((a,b)=>Number(b.at)-Number(a.at));
  if(!entries.length){
    const empty=documentRef.createElement('div');empty.className='contract-history-empty';empty.textContent='هنوز رویدادی ثبت نشده است.';details.appendChild(empty);
  }
  entries.forEach(entry=>{
    const row=documentRef.createElement('div');row.className='contract-history-entry';
    if(['reject','reject_finance','revoke_finance'].includes(entry.action))row.className+=' is-rejected';
    const date=new Date(entry.at);
    const creationLabel=isAdvance ? (isOnAccountPayment(contract)?'درخواست علی‌الحساب ثبت شد':'درخواست پیش‌پرداخت ثبت شد') : contract.statementType?'صورت‌وضعیت ایجاد شد':isAddendum?'الحاقیه ایجاد شد':'قرارداد ایجاد شد';
    const label=entry.action==='correct_paid_contract'?'عنوان قرارداد پرداخت‌شده اصلاح شد':entry.action==='create' ? creationLabel : isAddendum && entry.action==='complete' ? 'تکمیل الحاقیه اعلام شد' : eventLabels[entry.action] || labels[entry.action];
    const actor=entry.actor?.name || (isAddendum?'نام ثبت نشده':'کاربر');
    const validTime=entry.at && Number.isFinite(date.getTime());
    if(compact){
      const heading=stageHeading(documentRef,label || 'تغییر وضعیت',actor);
      const stamp=documentRef.createElement('div');stamp.className='contract-history-stamp';
      const day=documentRef.createElement('span');day.textContent=validTime?historyDate.format(date):'زمان نامشخص';
      const time=documentRef.createElement('bdi');time.dir='ltr';time.textContent=validTime?historyTime.format(date):'';
      stamp.appendChild(day);stamp.appendChild(time);
      heading.appendChild(stamp);
      row.appendChild(heading);
    }else{
      const heading=documentRef.createElement('div');
      heading.textContent=[label || 'تغییر وضعیت',actor,validTime?moment.format(date):'زمان نامشخص'].join(' · ');
      row.appendChild(heading);
    }
    if(entry.action==='edit_document'){
      const describe=r=>[r.date||r.contractDate,Number(r.netAmount??r.amount??0).toLocaleString('fa-IR')+' تومان',
        r.paymentDestination?.bankName, (r.paymentDestination?.card||r.paymentDestination?.account||r.paymentDestination?.iban||'').slice(-4),r.note].filter(Boolean).join(' · ');
      for(const [label,value] of [['قبل',entry.before],['بعد',entry.after]]){
        const line=documentRef.createElement('p');line.textContent=label+' · '+describe(value);row.appendChild(line);
      }
    }
    if(entry.manualFields?.length){const note=documentRef.createElement('p');const names={contractDate:'تاریخ تنظیم',employerId:'کارفرما',startDate:'تاریخ شروع',endDate:'تاریخ پایان',retentionDuration:'مدت نگهداری'};note.textContent='تکمیل دستی پس از چاپ: '+entry.manualFields.map(key=>names[key]||key).join('، ');row.appendChild(note);}
    if(entry.files?.length){const files=documentRef.createElement('p');files.textContent=entry.files.join('، ');row.appendChild(files);}
    if(showPaymentAmount && ['record_payment','void_statement_payment'].includes(entry.action) && entry.amount>0){
      const value=documentRef.createElement('p');value.textContent=new Intl.NumberFormat('fa-IR').format(entry.amount)+' تومان';row.appendChild(value);
    }
    if(entry.action==='edit_payment'){
      const change=documentRef.createElement('p');
      const info=['واریزی شماره '+(entry.paymentIndex+1).toLocaleString('fa-IR')];
      if(entry.paymentDate && entry.previousDate!==entry.paymentDate)info.push('تاریخ واریز از '+(entry.previousDate||'نامشخص')+' به '+entry.paymentDate);
      if(entry.previousAmount!==entry.amount)info.push('مبلغ از '+entry.previousAmount.toLocaleString('fa-IR')+' به '+entry.amount.toLocaleString('fa-IR')+' تومان تغییر کرد');
      if(entry.previousReceipts.join()!==entry.receiptIds.join())info.push(!entry.receiptIds.length?'فیش حذف شد':entry.previousReceipts.length?'فیش جایگزین شد':'فیش اضافه شد');
      change.textContent=info.join(' · ');row.appendChild(change);
    }
    if(entry.action==='correct_paid_contract'){
      const change=documentRef.createElement('p');change.textContent=[entry.previousTitle,entry.title].filter(Boolean).join(' ← ');row.appendChild(change);
    }
    if(entry.reason){
      const reason=documentRef.createElement('p');reason.textContent=entry.reason;row.appendChild(reason);
    }
    details.appendChild(row);
  });
  return details;
}

function stageHeading(documentRef,status,person){
  const heading=documentRef.createElement('div');heading.className='contract-history-entry-heading';
  const title=documentRef.createElement('div');title.className='contract-history-event';title.textContent=status;
  heading.appendChild(title);
  if(person){
    const actor=documentRef.createElement('div');actor.className='contract-history-actor';actor.textContent=person;
    heading.appendChild(actor);
  }
  return heading;
}

export function appendDocumentStageStatus(root,status,person){
  const documentRef=root.ownerDocument ?? document;
  const row=documentRef.createElement('div');row.className='contract-history-entry';
  row.appendChild(stageHeading(documentRef,status,person));
  root.append(row);
}

export function appendDocumentStageHistory(root,record,{showTitle=false,...options}={}){
  const details=renderContractHistory(root.ownerDocument ?? document,record,{compact:true,...options});
  details.open=true;
  if(showTitle)details.className+=' contract-history--titled';
  details.children[0].hidden=!showTitle;
  const entry=Array.from(details.children).find(item=>item.className?.split(' ').includes('contract-history-entry'));
  if(entry)root.append(details);
  return entry;
}

export function openContractHistory(record,{finance=false,documentRef=globalThis.document,openSheet=openWbsSheet}={}){
  return openSheet({title:'تاریخچه',showSave:false,reuseHistoryOnReplace:true,historyKey:'contract-history:'+record.id,
    body(root){
      root.className+=' contract-history-sheet';
      const history=renderContractHistory(documentRef,record,{finance,compact:true});
      history.open=true;
      root.append(history);
    },
  });
}
