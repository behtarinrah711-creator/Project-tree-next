import {validReceipt} from './purchaseIdentity.js';
import {validPurchaseReasons} from './purchaseHold.js';
import {needsQuoteReview,pendingPurchaseQuoteApprovers} from './purchaseOrder.js';
export const stages={
  request:'تأیید درخواست خرید',quote:'پیش‌فاکتور',quoteReview:'تأیید پیش‌فاکتور',invoice:'فاکتور نهایی',
  review:'تأیید خرید',finance:'تأیید مالی',delivery:'رسید تحویل'
};
export const modes={off:'غیرفعال',optional:'اختیاری',required:'الزامی'};
export const roles={buyer:'مسئول خرید',reviewer:'مسئول تأیید خرید و پیش‌فاکتور',financeReviewer:'مسئول مالی'};
export function policyOf(settings={}){
  const rules={request:'off',quote:'optional',quoteReview:'required',invoice:'optional',review:'optional',
    finance:'optional',delivery:'optional',...settings.purchaseRules};
  if(settings.purchaseFinanceApproval==='locked')rules.finance='required';
  if(rules.quote==='off')rules.quoteReview='off';
  return rules;
}
export function validRules(value,contacts=[]){
  return value && (value.holdReasons===undefined || validPurchaseReasons(value.holdReasons)) && Object.keys(stages).every(key=>Object.hasOwn(modes,value[key])) &&
    Object.keys(roles).every(key=>!value[key] || contacts.some(c=>!c.trashed && String(c.id)===value[key]));
}
export {needsQuoteReview};
export function purchaseIssue(task,rules,final=false,projectId){
  if(task?.type!=='خرید')return '';
  const record=task.purchaseRecord||{};
  const reviewers=Array.isArray(task.executionApproverContactIds)?task.executionApproverContactIds.length:task.approvalContactId;
  for(const key of ['invoice','receipt','paymentFiles']){
    const files=record[key]??[];
    if(!Array.isArray(files) || files.some(file=>!file?.id || (projectId && (
      file.category!=='purchase-documents' || file.projectId!==projectId || file.recordId!==task.id ||
      !['application/pdf','image/jpeg'].includes(file.mime)))))return 'پیوست خرید معتبر نیست';
  }
  if(rules.review==='required' && record.review===false)return 'تأیید خرید الزامی است';
  if(rules.quoteReview==='required' && task.purchaseQuote && !task.hasPreInvoice)return 'پیش‌فاکتور نیاز به بررسی دارد';
  if(requestReviewNeeded(task,rules)){
    if(!reviewers)return 'مسئول تأیید درخواست خرید را انتخاب کنید';
    if((final || task.purchaseOrder) && pendingRequestReviewers({...task,completed:false},rules).length)
      return 'درخواست خرید را ابتدا ذخیره و تأیید کنید';
  }
  if(rules.quote==='required' && (final || task.purchaseOrder) && !task.purchaseQuote)
    return 'پیش‌فاکتور الزامی است';
  if(final && task.purchaseQuote && needsQuoteReview(task,rules) && pendingPurchaseQuoteApprovers(task).length)
    return 'پیش‌فاکتور در انتظار تأیید است';
  if(task.purchaseQuote && needsQuoteReview(task,rules) && !reviewers)
    return 'مسئول تأیید پیش‌فاکتور را انتخاب کنید';
  if((rules.review==='required' || (rules.review==='optional' && record.review)) && !reviewers)return 'مسئول تأیید خرید را انتخاب کنید';
  if(rules.finance==='required' && task.purchaseFinanceApproval==='not_required')
    return 'تأیید مالی الزامی است';
  if(record.total && (!Number.isSafeInteger(record.total) || record.total<0))return 'مبلغ فاکتور معتبر نیست';
  if(record.paid && record.total && record.paidAmount>record.total)return 'مبلغ پرداخت بیشتر از فاکتور است';
  if(record.paid && (!Number.isSafeInteger(record.paidAmount) || record.paidAmount<=0 ||
    !record.payer || !record.paidDate))return 'پرداخت‌کننده، تاریخ و مبلغ پرداخت را مشخص کنید';
  if(record.delivered && !validReceipt(task))return 'مقدار تحویل هر کالا باید مثبت و حداکثر برابر مقدار سفارش باشد';
  if(record.delivered && (!record.receiver || (!record.received && (!(record.quantity>0) || !record.unit?.trim())) ||
    !record.deliveryDate || !record.receipt?.length))return 'مقدار، واحد، تاریخ، تحویل‌گیرنده و رسید تحویل را وارد کنید';
  if(final && rules.invoice==='required' && (!record.invoice?.length || !(record.total>0) || !record.date))
    return 'فاکتور نهایی، تاریخ و مبلغ آن الزامی است';
  if(final && rules.delivery==='required' && !record.delivered)return 'رسید تحویل الزامی است';
  return '';
}

export function requestReviewNeeded(task,rules){
  return task.type==='خرید' && (rules.request==='required' ||
    (rules.request==='optional' && task.purchaseRecord?.request===true));
}

function requestKey(task){
  return JSON.stringify([task.title||task.text,task.purchaseItems||[],task.counterpartyContactId,
    task.purchaseQuote?.amount,task.linkedWbsId,task.executionApproverContactIds||[task.approvalContactId]]);
}

export function pendingRequestReviewers(task,rules){
  if(!requestReviewNeeded(task,rules) || task.completed)return [];
  const votes=task.purchaseRequestApproval?.key===requestKey(task)?task.purchaseRequestApproval.votes:[];
  return (task.executionApproverContactIds||[task.approvalContactId]).filter(id=>id && !votes.some(v=>v.contactId===id));
}

export function approveRequest(task,rules,actor,at){
  if(!pendingRequestReviewers(task,rules).includes(actor.contactId))return null;
  const key=requestKey(task);
  const votes=task.purchaseRequestApproval?.key===key?task.purchaseRequestApproval.votes:[];
  return {...task,purchaseRequestApproval:{key,votes:[...votes,{contactId:actor.contactId,at}]},updatedAt:at};
}
