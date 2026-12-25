import {requiresFinanceReview,canReuseReturnedSignature,isContractSigned,isContractInFinance,requiresSignedContractUpload} from './contractHandoff.js';
import { contractApprovalState, contractApproverIds, hasAdvanceSubmission } from './contractApproval.js';

function linkedTask(project,contract){
  for(const work of project?.tasks || []){
    if(String(work.id)===String(contract.projectItemId)){
      const task=(work.workTasks||[]).find(task=>!task.trashed && String(task.id)===String(contract.workTaskId));
      if(task)return task;
    }
    const nested=linkedTask({tasks:work.subtasks},contract);
    if(nested)return nested;
  }
  return null;
}

export function contractProgressSteps(contract,project){
  if(contract.statementType==='advance'){
    const parent=project?.contracts?.find(item=>item.id===contract.contractId);
    const reviewers=parent?contractApproverIds(parent):contractApproverIds(contract);
    const sent=!!contract.sentToAccountingAt || ['sent','accepted'].includes(contract.accountingStatus);
    const approved=contract.accountingStatus==='accepted';
    const label=contract.paymentPurpose==='on-account'?'علی‌الحساب':'پیش‌پرداخت';
    const steps=[{id:'created',label:'ثبت درخواست '+label,done:!!contract.id}];
    if(reviewers.length){
      const submitted=hasAdvanceSubmission(contract);
      steps.push({id:'advance-submit',label:'ارسال جهت تأیید',done:submitted},
        {id:'approved',label:'تأیید '+label,done:submitted && contract.approvalStatus==='approved'});
    }
    steps.push({id:'finance',label:'ارسال به مالی',done:sent},
      {id:'finance-approved',label:'تأیید مالی',done:approved,rejected:contract.accountingStatus==='rejected'},
      {id:'paid',label:'پرداخت',done:approved && Number(contract.paidAmount||0)>=Number(contract.netAmount)});
    return requiresFinanceReview(project,contract)?steps:steps.filter(step=>!['finance','finance-approved'].includes(step.id));
  }

  const task=contract.workTaskId?linkedTask(project,contract):null;
  const reviewers=task ? task.contractApproverContactIds || [] :
    Array.isArray(contract.contractApproverContactIds)?contract.contractApproverContactIds:contractApproverIds(contract);
  const complete=contract.status==='final' && !contract.isDraft;
  const label=contract.statementType?'صورت‌وضعیت':contract.parentContractId?'الحاقیه':'قرارداد';
  const steps=[
    {id:'created',label:'ایجاد '+label,done:!!contract.id},
    {id:'completed',label:'تکمیل '+label,done:complete},
  ];
  if(reviewers.filter(Boolean).length)steps.push({id:'approved',label:'تأیید '+label,done:complete && contractApprovalState(contract)==='approved'});
  if(requiresSignedContractUpload(contract))steps.push({id:'signed',label:'بارگذاری '+label,done:complete && contract.approvalStatus==='approved' && (isContractSigned(contract) || canReuseReturnedSignature(contract))});
  steps.push({id:'finance',label:'ارسال به مالی',done:isContractInFinance(contract)});
  const rejected=!!(contract.parentContractId || contract.statementType) && contract.accountingStatus==='rejected';
  steps.push({id:'finance-approved',label:rejected?'توسط مالی رد شد':'تأیید بخش مالی',rejected,done:isContractInFinance(contract) && contract.accountingStatus==='accepted'});
  if(contract.statementType)steps.push({id:'paid',label:'پرداخت',done:contract.accountingStatus==='accepted' &&
    Number(contract.paidAmount||0)>=Number(contract.netAmount??contract.approvedAmount??contract.stageAmount??0)});
  return requiresFinanceReview(project,contract)?steps:steps.filter(step=>!['finance','finance-approved'].includes(step.id));
}
