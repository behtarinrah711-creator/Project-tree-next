import {validatePurchaseItems} from './purchaseItems.js';

export function requestReviewNeeded(task,rules){
  return task.type==='خرید' && (rules.request==='required' ||
    (rules.request==='optional' && task.purchaseRecord?.request===true));
}

export function purchaseReviewerIds(task={},rules={}){
  const unique=ids=>[...new Set((Array.isArray(ids)?ids:[]).filter(Boolean).map(String))];
  const assigned=unique(task?.executionApproverContactIds);
  if(assigned.length)return assigned;
  if(task?.clearedResponsibilityRoles?.includes('workApproval'))return [];
  if(task?.approvalContactId)return [String(task.approvalContactId)];
  if(rules.reviewer)return [String(rules.reviewer)];
  if(task?.isSubwork || task?.completionState==='pending_approval')return [];
  return unique(rules.projectWorkApprovers);
}

// Use explicit fields so JSONB key ordering cannot invalidate a decision.
const lineKey=row=>JSON.stringify([row.id,row.kind||'goods',row.catalogId,row.name,row.specification||'',row.quantity,row.unit,row.sku]);
export function requestState(task,rules){
  const reviewers=purchaseReviewerIds(task,rules).sort();
  const lines=Array.isArray(task.purchaseItems)?task.purchaseItems.filter(Boolean):[];
  const decision=task.purchaseRequestApproval;
  const batch=task.purchaseSubmission;
  const scope=JSON.stringify([task.id,task.linkedWbsId,reviewers]);
  const accepted=new Set(decision?.scope===scope?decision.accepted:[]);
  // Keep decisions made before explicit submissions were introduced.
  if(decision?.key && reviewers.length && decision.key===JSON.stringify([task.title||task.text,task.purchaseItems||[],
    task.counterpartyContactId,task.purchaseQuote?.amount,task.linkedWbsId,task.executionApproverContactIds||[task.approvalContactId]])
    && reviewers.every(id=>decision.votes?.some(v=>v.contactId===id))){
    for(const line of lines)accepted.add(lineKey(line));
  }
  const remaining=lines.filter(line=>!accepted.has(lineKey(line)));
  const selected=new Set(Array.isArray(batch?.lines)?batch.lines:[]);
  const rows=remaining.filter(line=>selected.has(lineKey(line)));
  const valid=batch?.scope===scope && rows.length>0 && rows.length===selected.size && validatePurchaseItems(rows).ok;
  const token=valid?JSON.stringify([scope,batch.at,rows.map(lineKey).sort()]):'';
  const last=token && decision?.token===token?decision:null;
  const reason=last?.reason||'';
  const votes=last?.votes||[];
  const pending=token && !reason && !task.completed && !task.trashed && requestReviewNeeded(task,rules)
    ?reviewers.filter(id=>!votes.some(v=>v.contactId===id)):[];
  return {reviewers,scope,rows,accepted,remaining,token,reason,votes,pending,
    complete:lines.length>0 && !remaining.length && reviewers.length>0};
}

export function submitRequest(task,rules,ids,at){
  const state=requestState(task,rules);
  const rows=state.remaining.filter(row=>ids.includes(row.id));
  if(!requestReviewNeeded(task,rules)||task.completed||task.trashed||state.pending.length||
    !state.reviewers.length||!rows.length||rows.length!==ids.length||!validatePurchaseItems(rows).ok)return null;
  return {...task,purchaseSubmission:{at,scope:state.scope,lines:rows.map(lineKey)},updatedAt:at};
}

export const pendingRequestReviewers=(task,rules)=>requestState(task,rules).pending;

export function approveRequest(task,rules,actor,at,reason=''){
  const state=requestState(task,rules);
  if(!state.pending.includes(actor.contactId) || (reason && reason.trim().length<5))return null;
  const votes=reason?[]:[...state.votes,{contactId:actor.contactId,at}];
  if(!reason && state.pending.length===1)for(const row of state.rows)state.accepted.add(lineKey(row));
  return {...task,requestHistory:historyWith(task,actor,at,reason?'رد شد':'تأیید شد',reason),purchaseRequestApproval:{scope:state.scope,token:state.token,accepted:[...state.accepted],
    votes,reason:reason.trim(),by:actor.contactId,at},updatedAt:at};
}

export function registeredRows(task,rules){
  const saved=task.purchaseRegistration?.rows;
  if(!Array.isArray(saved) || !saved.length)return [];
  const keys=new Set(saved.map(lineKey));
  const rows=requestState(task,rules).remaining.filter(row=>keys.has(lineKey(row)));
  return rows.length===saved.length?rows:[];
}

export function registerRequest(task,rules,ids,at){
  const state=requestState(task,rules);
  if(task.type!=='خرید'||task.completed||task.trashed||state.pending.length||!ids?.length)return null;
  const rows=state.remaining.filter(row=>ids.includes(row.id));
  if(rows.length!==ids.length||!validatePurchaseItems(rows).ok)return null;
  return {...task,purchaseRegistration:{at,rows:rows.map(row=>({...row}))},updatedAt:at};
}

export function sendRegisteredRequest(task,rules,at){
  return submitRequest(task,rules,registeredRows(task,rules).map(row=>row.id),at);
}

export function withdrawRequest(task,rules,at){
  const state=requestState(task,rules);
  if(!state.pending.length)return null;
  const purchaseRegistration={at:task.purchaseRegistration?.at || task.purchaseSubmission.at,
    rows:state.rows.map(row=>({...row}))};
  return {...task,purchaseRegistration,purchaseSubmission:null,updatedAt:at};
}

function historyWith(task,actor,at,event,reason=''){
  return [...(task.requestHistory||[]),{at,event,reason:reason.trim(),contactId:actor?.contactId,name:actor?.name}];
}

export function recordAndSend(task,rules,ids,at,actor){
  const saved=registerRequest(task,rules,ids,at);
  if(!saved)return null;
  const review=requestReviewNeeded(task,rules);
  const next=review?sendRegisteredRequest(saved,rules,at):saved;
  if(!next)return null;
  return {...next,requestHistory:historyWith(task,actor,at,review?'ثبت و ارسال شد':'ثبت شد')};
}

export function recallRequest(task,rules,at,actor,reason){
  if(!reason?.trim())return null;
  const review=requestReviewNeeded(task,rules);
  const next=review?withdrawRequest(task,rules,at):
    task.type==='خرید' && !task.completed && !task.trashed && registeredRows(task,rules).length
      ?{...task,purchaseSubmission:null,purchaseRegistration:null,updatedAt:at}:null;
  if(!next)return null;
  return {...next,requestHistory:historyWith(task,actor,at,'پس گرفته شد',reason)};
}
