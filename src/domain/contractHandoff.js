import {hasPaidContractDocument} from './contractRevision.js';
import {canEditAdvanceRequest,contractRevisionContent,hasAdvanceSubmission} from './contractApproval.js';

export const HANDOFF_FIELDS=['closedAt','closedBy','signedFiles','signedFilesUpdatedAt','signedAt','signedBy','handoffVersion','accountingStatus','sentToAccountingAt','sentToAccountingBy','accountingPackage','accountingWithdrawal','accountingDecision','financeRejection','financeHistory'];
export const FINANCE_REASON_MIN_LENGTH=5;
export const requiresSignedContractUpload=c=>!!c && !c.parentContractId && !c.statementType;
export const isContractSigned=c=>!!c?.signedAt && Array.isArray(c.signedFiles) && c.signedFiles.length>0;
export const isContractInFinance=c=>['sent','accepted'].includes(c?.accountingStatus) && !!c.sentToAccountingAt && !!c.accountingPackage;
export const canAttachSignedContract=c=>!c?.trashed && c?.status==='final' && !c.isDraft && c.approvalStatus==='approved';
export const canReviseReturnedSignedContract=c=>!c?.trashed && c?.accountingStatus==='rejected' && (c.status==='draft' || c.isDraft) && !!c.accountingPackage;
export function signedContractFiles(contract){
  if(Array.isArray(contract?.signedFiles) && (contract.signedFiles.length || contract.signedFilesUpdatedAt || contract.accountingStatus!=='rejected'))return contract.signedFiles;
  return contract?.accountingStatus==='rejected'?(contract.accountingPackage?.signedFiles||[]):[];
}
export function isAddendumVisibleInFinance(addendum){
  return !!addendum?.parentContractId && !addendum.trashed && (isContractInFinance(addendum)
    || (addendum.accountingStatus==='rejected' && !!addendum.accountingPackage?.contract));
}

export function canReuseReturnedSignature(contract){
  if(contract?.accountingStatus!=='rejected' || !canAttachSignedContract(contract))return false;
  const previous=contract.accountingPackage?.contract;
  const previousFiles=contract.accountingPackage?.signedFiles || [];
  const files=signedContractFiles(contract);
  if(!previous?.signedAt || !files.length || files.length!==previousFiles.length
    || files.some((file,index)=>file.id!==previousFiles[index].id))return false;

  if(!contract.parentContractId){
    const terms=['contractNo','paymentMethod','paymentStageCount'];
    const stages=record=>(record.paymentStages||[]).map(({progress,paymentPercent,description})=>[progress,paymentPercent,description]);
    return terms.every(key=>String(contract[key]??'')===String(previous[key]??''))
      && contractRevisionContent(contract)===contractRevisionContent(previous)
      && JSON.stringify(stages(contract))===JSON.stringify(stages(previous));
  }

  const fields=['type','title','parentContractId','parentContractNo','contractNo','contractDate','note','previousEndDate','endDate','amount'];
  const operationFields=['description','pricingMode','unit','quantity','unitPrice','amount'];
  const operationValues=record=>(record.rows||[]).map(row=>operationFields.map(key=>row[key]));
  return fields.every(key=>contract[key]===previous[key])
    && JSON.stringify(operationValues(contract))===JSON.stringify(operationValues(previous));
}

export function canDeleteContractDocument(document,{owner=false}={}){
  if(document?.payments?.some(p=>p && !p.trashed && Number(p.amount)>0))return false;
  if(owner && (document?.statementType || document?.parentContractId) && !document.trashed &&
    !document.signedAt && document.signatureStatus!=='signed' && !document.pendingStatementCorrection &&
    !(Number(document.paidAmount)>0))return true;
  const unsentAdvance=document?.statementType==='advance' && document.approvalStatus==='pending'
    && canEditAdvanceRequest(document) && !hasAdvanceSubmission(document);
  return !!document && !document.trashed && !document.signedAt && document.signatureStatus!=='signed'
    && !document.sentToAccountingAt && !['sent','accepted'].includes(document.accountingStatus)
    && !(Number(document.paidAmount)>0) && (unsentAdvance || !['pending','approved'].includes(document.approvalStatus))
    && (!document.accountingPackage || (document.accountingStatus==='rejected' && document.status==='draft' && document.isDraft));
}

export function canReturnFromFinance(record){
  return ['sent','accepted'].includes(record?.accountingStatus) &&
    !(Number(record.paidAmount)>0) && !record.payments?.some(payment=>Number(payment.amount)>0);
}

export function canReopenSignedContract(contract){
  return !(Number(contract?.paidAmount)>0) && canAttachSignedContract(contract)
    && !isContractInFinance(contract) && (isContractSigned(contract) || canReuseReturnedSignature(contract));
}

const financialActions=['send_finance','withdraw_finance','approve_finance','reject_finance','revoke_finance'];
export const previousFinanceHistory=contract=>contract.financeHistory || (contract.approvalHistory||[]).filter(e=>financialActions.includes(e.action));

export function financeSnapshot(contract,actor,at,projectName,activityName){
  const next={...contract};
  const reuseSignature=!isContractSigned(contract) && canReuseReturnedSignature(contract);
  if(requiresSignedContractUpload(contract) && !isContractSigned(contract) && !reuseSignature)return null;
  if(reuseSignature){
    const previous=contract.accountingPackage.contract;
    next.signedAt=previous.signedAt;
    next.signedBy=previous.signedBy;
    next.signedFiles=signedContractFiles(contract);
  }
  const snapshot=JSON.parse(JSON.stringify(next));
  snapshot.projectName=projectName ?? snapshot.projectName ?? '';
  snapshot.documentActivityName=activityName ?? snapshot.documentActivityName ?? '';
  for(const key of ['accountingPackage','accountingWithdrawal','financeHistory'])delete snapshot[key];
  next.accountingDecision=null;next.financeRejection=null;next.accountingStatus='sent';next.sentToAccountingAt=at;next.sentToAccountingBy={...actor};
  next.accountingPackage={contract:snapshot,signedFiles:JSON.parse(JSON.stringify(next.signedFiles||[])),sentAt:at,sentBy:{...actor}};
  return next;
}

export function transitionContractHandoff(contract,action,actor,{files=[],reason='',at=Date.now(),projectName,activityName,allowFinanceReviewerReturn=false}={}){
  const fail=message=>({ok:false,message});
  if(!actor?.id || actor.id==='guest')return fail('ابتدا وارد حساب کاربری شوید');
  if(action==='save_signed' && !requiresSignedContractUpload(contract))return fail('بارگذاری نسخه امضاشده فقط برای قرارداد اصلی است');
  if(!canAttachSignedContract(contract) && !(action==='save_signed' && canReviseReturnedSignedContract(contract)))return fail('ابتدا قرارداد باید تکمیل و تأیید شود');
  const next={...contract},events=[];
  if(action==='reopen_signed_contract'){
    if(!canReopenSignedContract(contract))return fail('قرارداد در این مرحله قابل بازگشت برای ویرایش نیست');
    const text=String(reason).trim();
    if(text.length<FINANCE_REASON_MIN_LENGTH)return fail('دلیل بازگشت حداقل ۵ حرف باشد');
    const previousFiles=signedContractFiles(contract).map(file=>({...file}));
    Object.assign(next,{status:'draft',isDraft:true,approvalStatus:null,approvedContactIds:[],approvalContactIds:[],approvalContactId:'',submittedAt:null,submittedBy:null,reviewedAt:null,reviewedBy:null,revisionBaseline:null,completedAt:null,completedBy:null,completionDeclarationId:null,manualCompletionFields:[],signedAt:null,signedBy:null,signatureStatus:null,signedFiles:[],signedFilesUpdatedAt:at,accountingStatus:null});
    events.push({action,reason:text,files:previousFiles.map(file=>file.name),previousSignedFiles:previousFiles});
  }else if(['approve_finance','reject_finance','revoke_finance'].includes(action)){
    if(!isContractInFinance(contract))return fail('قرارداد در واحد مالی نیست');
    if(action==='revoke_finance'){
      if(contract.accountingStatus!=='accepted' || !canReturnFromFinance(contract))return fail('سند پرداخت‌شده قابل برگشت از مالی نیست');
      if(!allowFinanceReviewerReturn && contract.accountingDecision?.actor?.id!==actor.id)return fail('فقط می‌توانید تأیید مالی خودتان را پس بگیرید');
      if(String(reason).trim().length<FINANCE_REASON_MIN_LENGTH)return fail('توضیح پس‌گرفتن تأیید مالی حداقل ۵ حرف باشد');
      next.accountingStatus='rejected';next.accountingDecision=null;
    }else{
      if(contract.accountingStatus!=='sent')return fail('ابتدا تأیید مالی را پس بگیرید');
      const text=String(reason).trim();
      if(action==='reject_finance' && text.length<FINANCE_REASON_MIN_LENGTH)return fail('دلیل رد قرارداد حداقل ۵ حرف باشد');
      next.accountingDecision={status:action==='approve_finance'?'accepted':'rejected',at,actor:{...actor},reason:text};
      next.accountingStatus=next.accountingDecision.status;
    }
    if(['reject_finance','revoke_finance'].includes(action)){
        const text=String(reason).trim();
        Object.assign(next,{status:'draft',isDraft:true,approvalStatus:null,approvedContactIds:[],approvalContactIds:[],approvalContactId:'',submittedAt:null,submittedBy:null,reviewedAt:null,reviewedBy:null,revisionBaseline:null,completedAt:null,completedBy:null,completionDeclarationId:null,manualCompletionFields:[],signedAt:null,signedBy:null,signedFiles:signedContractFiles(contract).map(file=>({...file})),sentToAccountingAt:null,sentToAccountingBy:null});
        next.financeRejection={at,actor:{...actor},reason:text};
    }
    events.push({action,...(['reject_finance','revoke_finance'].includes(action)?{reason:String(reason).trim()}:{})});
  }else if(action==='withdraw_finance'){
    if(!canReturnFromFinance(contract))return fail('سند در مالی نیست یا پرداخت آن ثبت شده است');
    const text=typeof reason==='string'?reason.trim():'';
    if(text.length<FINANCE_REASON_MIN_LENGTH)return fail('دلیل پس‌گرفتن حداقل ۵ حرف باشد');
    next.accountingDecision=null;next.accountingStatus='withdrawn';next.sentToAccountingAt=null;next.sentToAccountingBy=null;
    next.accountingWithdrawal={at,actor:{...actor},reason:text};
    events.push({action,reason:text});
  }else{
    if(isContractInFinance(contract))return fail('برای اصلاح ابتدا قرارداد را از مالی پس بگیرید');
    if(action==='save_signed'){
      if(!Array.isArray(files) || files.length>30 || new Set(files.map(f=>f?.id)).size!==files.length || files.some(f=>!f?.id || f.category!=='contracts' || String(f.recordId)!==String(contract.id) || !['image/jpeg','application/pdf'].includes(f.mime)))return fail('فقط عکس یا PDF معتبر این قرارداد را انتخاب کنید');
      const old=signedContractFiles(contract),added=files.filter(f=>!old.some(o=>o.id===f.id)),removed=old.filter(f=>!files.some(o=>o.id===f.id));
      if(!added.length && !removed.length && (!canAttachSignedContract(contract) || isContractSigned(contract) || !files.length))return {ok:true,contract};
      const changedVersion=!contract.parentContractId && !contract.statementType && old.length && (added.length || removed.length);
      if(changedVersion && (typeof reason!=='string' || reason.trim().length<5))return fail('دلیل تغییر نسخه امضاشده را وارد کنید');
      next.signedFiles=files.map(f=>({...f}));next.signedFilesUpdatedAt=at;next.signedAt=canAttachSignedContract(contract) && files.length?at:null;next.signedBy=next.signedAt?{...actor}:null;
      if(!added.length && !removed.length)events.push({action:'confirm_signed',files:files.map(file=>file.name)});
      if(added.length===1 && removed.length===1)events.push({action:'replace_signed',files:added.map(f=>f.name),removed:removed.map(f=>f.name)});
      else{
        if(added.length)events.push({action:'add_signed',files:added.map(f=>f.name)});
        if(removed.length)events.push({action:'remove_signed',files:removed.map(f=>f.name)});
      }
      if(changedVersion)for(const event of events){event.reason=reason.trim();event.previousSignedFiles=old.map(file=>({...file}));}
    }else if(action==='send_finance'){
      if(isContractInFinance(contract))return fail('سند قبلاً به مالی ارسال شده است');
      const snapshot=financeSnapshot(contract,actor,at,projectName,activityName);
      if(!snapshot)return fail('ابتدا نسخه امضاشده قرارداد را ذخیره کنید');
      Object.assign(next,snapshot);
      events.push({action});
    }else return fail('عملیات نامعتبر است');
  }
  next.updatedAt=at;next.handoffVersion=Number(contract.handoffVersion||0)+1;
  const previousFinance=previousFinanceHistory(contract);
  next.financeHistory=[...previousFinance,...events.filter(e=>financialActions.includes(e.action)).map(event=>({...event,at,actor:{...actor}}))];
  next.approvalHistory=[...(contract.approvalHistory||[]),...events.map(event=>({...event,at,actor:{...actor}}))];
  return {ok:true,contract:next};
}

// Workspace snapshots cannot forge handoff state or roll back an executed contract.
export function preserveContractHandoff(project,previous){
  const old=new Map((previous?.contracts||[]).map(c=>[String(c.id),c]));
  project.contracts=(project.contracts||[]).map(candidate=>{
    const current=old.get(String(candidate.id));
    if(current?.handoffVersion && Number(candidate.handoffVersion||0)!==Number(current.handoffVersion))return JSON.parse(JSON.stringify(current));
    if(current && (current.signedAt || isContractInFinance(current) || hasPaidContractDocument(previous,current)))return JSON.parse(JSON.stringify(current));
    const record={...candidate};
    for(const key of HANDOFF_FIELDS){if(current && Object.hasOwn(current,key))record[key]=current[key];else delete record[key];}
    // Keep authenticated handoff events when an old workspace snapshot is saved.
    const actions=new Set(['close_contract','reopen_contract','edit_contract','confirm_signed','add_signed','remove_signed','replace_signed','send_finance','withdraw_finance','approve_finance','reject_finance','revoke_finance']);
    record.approvalHistory=[...(record.approvalHistory||[]).filter(e=>!actions.has(e.action)),...(current?.approvalHistory||[]).filter(e=>actions.has(e.action))];
    return record;
  });
  for(const current of old.values())if((current.signedAt || isContractInFinance(current)) && !project.contracts.some(c=>String(c.id)===String(current.id)))project.contracts.push(JSON.parse(JSON.stringify(current)));
  return project;
}

export function requiresFinanceReview(project,record){
  const key=record.statementType||record.parentContractId?'documents':'contracts';
  return project?.settings?.contractFinanceReview?.[key]===true;
}
