import {requestState} from './purchaseRequest.js';
import {requestReviewNeeded,needsQuoteReview} from './purchasePolicy.js';
import {pendingPurchaseQuoteApprovers} from './purchaseOrder.js';

export function purchaseSteps(entity,rules,pending){
  const record=entity.purchaseRecord||{},steps=[];
  const add=(name,done,waiting)=>steps.push({name,done:!!done,waiting});
  add('ثبت درخواست',entity.purchaseItems?.some(line=>line?.name) || entity.purchaseQuote || entity.purchaseOrder || record.total || record.delivered,'تنظیم لیست خرید');
  if(requestReviewNeeded(entity,rules)){
    const state=requestState(entity,rules);
    add('ارسال درخواست',state.complete || state.pending.length,state.reason?'درخواست رد شد':'آماده ارسال درخواست');
    add('تأیید درخواست',state.complete,'در انتظار تأیید درخواست');
  }
  if(entity.purchaseQuote || rules.quote==='required' || rules.quote!=='off' && entity.hasPreInvoice){
    add('دریافت پیش‌فاکتور',entity.purchaseQuote,'در انتظار پیش‌فاکتور');
    if(entity.hasPreInvoice && entity.purchaseQuote && needsQuoteReview(entity,rules))add('تأیید پیش‌فاکتور',!pendingPurchaseQuoteApprovers(entity).length,'در انتظار تأیید پیش‌فاکتور');
  }
  if(entity.purchaseOrder || !record.total && !record.delivered)add('ثبت سفارش',entity.purchaseOrder,'در انتظار سفارش');
  if(rules.invoice==='required' || rules.invoice!=='off' && entity.hasInvoice || record.total)add('ثبت فاکتور',record.total,'در انتظار فاکتور');
  if(rules.delivery==='required' || rules.delivery!=='off' && entity.purchaseOrder || record.delivered)add('تحویل کالا',record.delivered,'در انتظار تحویل');
  const next=steps.find(step=>!step.done);
  const closed=!pending && (entity.completed || entity.completionState==='approved');
  const label=closed?'خرید تأیید شده':pending?'در انتظار تأیید خرید':
    next?.waiting || (record.delivered?'تحویل شده':record.total?'فاکتور ثبت شد':'سفارش ثبت شد');
  return {steps,label,next:closed || pending?null:next};
}
