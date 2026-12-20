import { renderContractHistory } from '../contracts/contractHistoryView.js';

const labels = {
  work_form_saved:'فرم کار ذخیره شد',
  converted_to_purchase:'کار به خرید تبدیل شد',
  converted_from_purchase:'خرید به کار تبدیل شد',
  work_form_deleted:'کار حذف شد',
};

export function renderWorkFormHistory(documentRef, work){
  const events = (work.formHistory || []).map(event=>{
    if(event.typeChange?.to==='خرید')return {...event,action:'converted_to_purchase'};
    if(event.typeChange?.from==='خرید')return {...event,action:'converted_from_purchase'};
    return event;
  });
  if(work.trashed && work.deletedAt && !events.some(event=>event.action==='work_form_deleted' && event.at===work.deletedAt)){
    events.push({action:'work_form_deleted',at:work.deletedAt,actor:work.deletedBy});
  }
  const wrapper = documentRef.createElement('section');
  wrapper.className = 'contract-history-sheet';
  wrapper.append(renderContractHistory(documentRef,{approvalHistory:events},{
    compact:true,eventLabels:labels,
  }));
  return wrapper;
}
