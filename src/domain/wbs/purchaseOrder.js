import { executionApproverIds } from './workTaskModel.js';
import {validPricing} from './quotePricing.js';
import { scheduleDate } from './scheduling.js';

export function needsQuoteReview(task,rules){
  const mode=rules?.quoteReview||'required';
  return mode==='required' || (mode==='optional' && task.purchaseRecord?.quoteReview!==false);
}
export function validatePurchaseOrder(task, projectId, taskId){
  const quote=task.purchaseQuote;
  const order=task.purchaseOrder;
  const supplierId=String(task.counterpartyContactId || '');
  if(quote){
    if(!validPricing(quote,task.purchaseItems))return 'purchase_quote';
    if(!supplierId || quote.supplierId!==supplierId || typeof quote.number!=='string' || !quote.number.trim()
      || !scheduleDate(quote.date) || !Number.isFinite(quote.amount) || quote.amount<=0
      || (quote.deliveryDate && !scheduleDate(quote.deliveryDate))
      || !Array.isArray(quote.files) || !quote.files.length || quote.files.some(file=>
        file?.category!=='purchase-quotes' || String(file.projectId)!==String(projectId)
        || String(file.recordId)!==String(taskId) || typeof file.id!=='string' || !file.id
        || !['application/pdf','image/jpeg'].includes(file.mime)))return 'purchase_quote';
  }
  if(!order)return '';
  if(task.hasPreInvoice && !quote)return 'purchase_quote_required';
  if(!supplierId || order.supplierId!==supplierId || !scheduleDate(order.deliveryDate)
    || !Array.isArray(order.lines) || !order.lines.length)return 'purchase_order';
  const items=new Map((task.purchaseItems||[]).map(item=>[item.id,item]));
  const ids=new Set();
  for(const line of order.lines){
    const item=items.get(line?.itemId);
    if(!item || ids.has(line.itemId) || !Number.isFinite(line.quantity) || line.quantity<=0
      || (line.unitPrice!=null && (!Number.isFinite(line.unitPrice) || line.unitPrice<0)))return 'purchase_order';
    ids.add(line.itemId);
  }
  return '';
}

export function purchaseQuoteKey(task){
  const quote=task?.purchaseQuote;
  if(task?.type!=='خرید' || !task.hasPreInvoice || !quote)return '';
  return JSON.stringify([quote.supplierId,quote.number,quote.date,quote.amount,quote.deliveryDate,
    (Array.isArray(quote.files)?quote.files:[]).map(file=>file?.id).sort(),executionApproverIds(task).sort(),
    ...(quote.lines ? [quote.tax,quote.lines.map(line=>{
      const item=task.purchaseItems?.find(row=>row.id===line.itemId);
      return [line.itemId,line.quantity,line.unitPrice,item?.kind,item?.name,item?.unit,item?.specification];
    })] : [])]);
}

export function pendingPurchaseQuoteApprovers(task){
  const key=purchaseQuoteKey(task);
  if(!key)return [];
  const votes=task.purchaseQuoteApproval?.key===key?task.purchaseQuoteApproval.votes||[]:[];
  return executionApproverIds(task).filter(id=>!votes.some(vote=>vote.contactId===id));
}

export function approvePurchaseQuote(task,actor,at){
  if(!pendingPurchaseQuoteApprovers(task).includes(actor?.contactId))return null;
  const key=purchaseQuoteKey(task);
  const votes=task.purchaseQuoteApproval?.key===key?task.purchaseQuoteApproval.votes:[];
  return {...task,purchaseQuoteApproval:{key,votes:[...votes,{contactId:actor.contactId,at}]},updatedAt:at};
}

export function purchaseOrderApprovalRequired(task,previous,rules){
  if(!needsQuoteReview(task,rules))return false;
  if(task?.type!=='خرید' || !task.hasPreInvoice || !task.purchaseOrder)return false;
  const orderKey=({supplierId,deliveryDate,lines=[]})=>JSON.stringify([
    supplierId,deliveryDate,(Array.isArray(lines)?lines:[]).map(line=>[line?.itemId,line?.quantity,line?.unitPrice??null]),
  ]);
  if(previous?.purchaseOrder && purchaseQuoteKey(task)===purchaseQuoteKey(previous)
    && orderKey(task.purchaseOrder)===orderKey(previous.purchaseOrder))return false;
  return !purchaseQuoteKey(task) || !executionApproverIds(task).length || pendingPurchaseQuoteApprovers(task).length>0;
}
