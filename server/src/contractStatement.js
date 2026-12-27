import { paymentAccountFields, selectablePaymentAccounts } from '../../src/modules/people/contactBankAccounts.js';
import {statementWorkRows,resolveStatementWork} from '../../src/domain/statementWork.js';
import {rowAmount,numericValue} from '../../src/modules/contracts/contractPricing.js';
import {contractApproverIds,canEditAdvanceRequest} from '../../src/domain/contractApproval.js';
import {paymentLimit,actualPaid,completionSettlement,completionMatches,retentionLedger,contractStatementTotals,accountStatements,statementsFor,statementAccount,statementAddenda,approvedStatement,statementAmounts,finalStatementSummary,contractAdvanceDeductionBalance,contractOnAccountBalance,isOnAccountPayment,advanceDeductionFromPercent,contractAdvanceRows} from '../../src/domain/contractStatements.js';

const fail=message=>({ok:false,message});

export function saveStatement(project,parent,current,id,body,actor,at){
  if(parent?.accountingStatus!=='accepted')return fail('ابتدا قرارداد اصلی باید در مالی تأیید شود');
  if(current && (current.statementType!==body.statementType || (current.statementType==='advance'?!canEditAdvanceRequest(current):current.status!=='draft' || current.approvalStatus==='pending')))return fail(current.statementType==='advance'?'پیش‌پرداخت در وضعیت فعلی قابل ویرایش نیست':'فقط صورت‌وضعیت برگشتی قابل اصلاح است');
  const {statementType,date,note}=body;
  if(!['interim','final','retention-release','advance'].includes(statementType) || typeof date!=='string' || !/^\d{4}\/(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])$/.test(date))return fail('نوع و تاریخ صورت‌وضعیت را وارد کنید');
  const onAccount=statementType==='advance' && body.paymentPurpose==='on-account';
  if(current && isOnAccountPayment(current)!==onAccount)return fail('نوع درخواست پرداخت قابل تغییر نیست');
  if(body.paymentPurpose!==undefined && !onAccount)return fail('نوع درخواست پرداخت معتبر نیست');
  const addendumId=statementType==='advance'?null:current?current.addendumId:body.addendumId;
  const addendum=addendumId && statementAddenda(project,parent).find(item=>item.id===addendumId);
  if(addendumId && !addendum)return fail('الحاقیه تأییدشده این قرارداد را انتخاب کنید');
  const account=statementAccount(parent,addendum);
  const records=accountStatements(project,account).filter(record=>record.id!==id);
  if(['interim','final'].includes(statementType) && records.some(record=>record.statementType==='final' && approvedStatement(record)))return fail('صورت‌وضعیت قطعی قبلاً تأیید شده است');
  if(records.some(record=>record.statementType && record.statementType!=='advance' && statementType!=='advance' && !approvedStatement(record) && record.status!=='draft' && record.approvalStatus!=='rejected'))return fail('ابتدا صورت‌وضعیت در جریان را تعیین تکلیف کنید');
  const basisProject=current?.accountingStatus==='accepted'
    ? {...project,contractStatusReports:project.contractStatusReports.filter(item=>item.id!==id)}:project;
  const completion=body.completion && statementType==='retention-release'
    ? completionSettlement(basisProject,account,id):null;
  if(body.completion && (!completionMatches(completion,body.completion)||body.amount!==completion.due||body.operations!==undefined))
    return fail('مبنای اتمام کار یا واریزی‌ها تغییر کرده است. اطلاعات را بازبینی کنید');
  if(statementType==='advance'&&records.some(r=>r.completion&&approvedStatement(r)))
    return fail('برای قرارداد تسویه‌شده نمی‌توان درخواست پرداخت قبلی ثبت کرد');
  const final=statementType==='final'?finalStatementSummary(project,account):null;
  if(final && !final.ready)return fail('صدور صورت‌وضعیت قطعی پس از پوشش کامل مبلغ قرارداد در صورت‌وضعیت‌های موقت تأییدشده امکان‌پذیر است');
  const workRows=statementType==='interim'?statementWorkRows(account,records.filter(approvedStatement)):[];
  const linked=statementType==='interim' && (body.workEntries!==undefined || workRows.some(row=>row.description));
  const resolved=linked?resolveStatementWork(workRows,body.workEntries):null;
  if(linked && !resolved)return fail('کارکرد عملیات قرارداد را در محدوده مانده هر ردیف وارد کنید');
  const totals=contractStatementTotals(basisProject,account,{pending:resolved||[]});
  const operations=completion?.operations || final?.operations || resolved || [];
  if(!final && !linked && body.operations!==undefined){
    if(!Array.isArray(body.operations) || !body.operations.length || body.operations.length>40)return fail('بین یک تا چهل عملیات وارد کنید');
    for(const row of body.operations){
      const description=typeof row?.description==='string'?row.description.trim().slice(0,500):'';
      const unit=typeof row?.unit==='string'?row.unit.trim().slice(0,30):'';
      if(!description || !['quantity','agreed'].includes(row?.pricingMode))return fail('شرح و روش محاسبه عملیات را مشخص کنید');
      const operation=row.pricingMode==='quantity'
        ? {description,pricingMode:'quantity',unit,quantity:numericValue(row.quantity),unitPrice:numericValue(row.unitPrice)}
        : {description,pricingMode:'agreed',agreedPrice:numericValue(row.agreedPrice)};
      if((operation.pricingMode==='quantity' && !unit) || !Number.isSafeInteger(rowAmount(operation)) || rowAmount(operation)<=0)return fail('مبلغ یا مقدار و بهای عملیات را معتبر وارد کنید');
      operations.push(operation);
    }
  }
  const entered=final?.gross ?? (!linked && body.operations===undefined?body.amount:operations.reduce((sum,row)=>sum+rowAmount(row),0));
  if(!Number.isSafeInteger(entered) || entered<0 || ((statementType==='advance' || (statementType==='interim' && !linked)) && entered===0))return fail('مبلغ صورت‌وضعیت نامعتبر است');
  const advanceRow=statementType==='advance' && !onAccount
    ? contractAdvanceRows(project,parent,id).find(row=>row.key===body.advanceRowKey)
    : null;
  if(statementType==='advance' && !onAccount && (!advanceRow || entered>advanceRow.balance)){
    return fail('ردیف پیش‌پرداخت قرارداد را انتخاب کنید و مبلغ را در محدوده مانده آن وارد کنید');
  }
  const gross=final?0:entered;
  const ledger=statementType==='retention-release'?retentionLedger(project,account,id):null;
  if(ledger&&!completion){
    if(entered<=0 || entered>ledger.available)return fail('مبلغ آزادسازی از مانده حسن انجام کار بیشتر است');
    if(!operations.length)operations.push({description:'آزادسازی حسن انجام کار',pricingMode:'agreed',agreedPrice:entered});
  }
  if(statementType==='interim' && totals.remaining!==null && gross>totals.remaining)return fail('کارکرد از مبلغ به‌روز قرارداد بیشتر است');
  const amounts=statementAmounts(totals,account,gross,statementType);
  const deductsAdvance=statementType==='interim' && !addendumId;
  const advanceDeductionPercent=deductsAdvance?body.advanceDeductionPercent:undefined;
  const advanceBalance=contractAdvanceDeductionBalance(project,parent.id,id);
  const advanceDeduction=!deductsAdvance?0:advanceDeductionPercent===undefined
    ? body.advanceDeduction ?? 0
    : advanceDeductionFromPercent(advanceBalance.paid,advanceDeductionPercent);
  if(!Number.isSafeInteger(advanceDeduction) || advanceDeduction<0 ||
    advanceDeduction>advanceBalance.available || advanceDeduction>amounts.netAmount){
    return fail('درصد و مبلغ کسر پیش‌پرداخت باید در محدوده مانده پیش‌پرداخت و خالص صورت‌وضعیت باشند');
  }
  const onAccountDeduction=body.onAccountDeduction ?? 0;
  if(!Number.isSafeInteger(onAccountDeduction) || onAccountDeduction<0 ||
    (onAccountDeduction>0 && (statementType!=='interim' ||
      onAccountDeduction>contractOnAccountBalance(project,parent.id,id).available ||
      onAccountDeduction>amounts.netAmount-advanceDeduction))){
    return fail('کسر علی‌الحساب باید در محدوده مانده علی‌الحساب و خالص صورت‌وضعیت باشد');
  }
  let paymentDestination=current?.paymentDestination ?? null;
  if(body.paymentDestination!==undefined){
    const requested=body.paymentDestination;
    if(requested===null)paymentDestination=null;
    else{
      const contractorId=String(parent.contractorId || parent.contactId || '');
      const contractor=(project.contacts||[]).find(contact=>contact && String(contact.id)===contractorId);
      paymentDestination=selectablePaymentAccounts(contractor).find(bank=>
        paymentAccountFields.every(([key])=>bank[key]===requested?.[key]));
      if(!paymentDestination)return fail('حساب مقصد تغییر کرده است؛ حساب را دوباره از فهرست پیمانکار انتخاب کنید');
    }
  }
  const approvers=contractApproverIds(parent);
  const statementRecords=statementsFor(project,parent.id);
  const numberedRecords=statementType==='advance'
    ? statementRecords.filter(record=>record.statementType==='advance' && isOnAccountPayment(record)===onAccount)
    : statementRecords.filter(record=>!isOnAccountPayment(record));
  const sequence=current?.sequence ?? Math.max(0,...numberedRecords.map(record=>Number(record.sequence)||0),numberedRecords.length)+1;
  return {ok:true,contract:{...current,paymentDestination,id,contractId:parent.id,addendumId:addendum?.id||null,addendumNo:addendum?.contractNo||null,statementType,sequence,date,note:String(note||'').trim().slice(0,2000),
    ...(statementType==='advance'?{
      creationEvent:current?.creationEvent || {action:'create',at:current?.createdAt??at,actor:current?current.submittedBy:actor},
      approvalHistory:[...(current?.approvalHistory||[]),...(current?[{action:'edit_advance',at,actor}]:[])],
    }:{}),
    ...(onAccount?{paymentPurpose:'on-account'}:{}),
    ...(ledger?{retentionLedger:ledger,completion:completion||null}:{}),
    onAccountDeduction,
    ...(linked?{statementBasis:totals.total}:{}),
    operations,advanceRow:advanceRow?{key:advanceRow.key,number:advanceRow.number,description:advanceRow.description,dueText:advanceRow.dueText,total:advanceRow.total}:undefined,advanceDeduction,advanceDeductionPercent,workEntries:linked?body.workEntries:undefined,statementAmount:entered,...(final?{stageAmount:0,cumulativeAmount:final.gross,retentionAmount:0,netAmount:0,finalTotals:{gross:final.gross,retention:final.retention,net:final.net}}:{...amounts,netAmount:amounts.netAmount-advanceDeduction-onAccountDeduction}),...(completion?{stageAmount:completion.total,cumulativeAmount:completion.total,retentionAmount:0,
      advanceDeduction:completion.advance,onAccountDeduction:completion.onAccount,netAmount:completion.due}:{}),
    status:statementType==='advance'?'draft':'final',isDraft:statementType==='advance',approvalStatus:statementType==='advance'?null:approvers.length?'pending':'approved',
    approvalContactIds:approvers,approvedContactIds:[],approvalRejectionReason:'',submittedAt:statementType==='advance'?null:at,submittedBy:statementType==='advance'?null:actor,
    accountingStatus:null,signedAt:null,signedBy:null,signedFiles:[],signedFilesUpdatedAt:at,createdAt:current?.createdAt ?? at,updatedAt:at}};
}

// Recheck the financial basis before accepting a document if an earlier approval changed.
export function currentStatementBasis(project,parent,record){
  if(record.statementType!=='interim' || record.statementBasis===undefined)return true;
  const addendum=record.addendumId && statementAddenda(project,parent).find(item=>item.id===record.addendumId);
  if(record.addendumId && !addendum)return false;
  const account=statementAccount(parent,addendum);
  const approved=accountStatements(project,account).filter(approvedStatement);
  const rows=statementWorkRows(account,approved);
  const operations=resolveStatementWork(rows,record.workEntries);
  if(!operations)return false;
  const totals=contractStatementTotals(project,account,{pending:operations});
  const gross=operations.reduce((sum,row)=>sum+rowAmount(row),0);
  const result=statementAmounts(totals,account,gross,'interim');
  return totals.total===record.statementBasis && gross===record.stageAmount &&
    result.retentionAmount===record.retentionAmount && result.cumulativeAmount===record.cumulativeAmount &&
    operations.every((op,i)=>op.statementProgress.cumulative===record.operations?.[i]?.statementProgress?.cumulative);
}

export function recordStatementPayment(statement,value,actor,at,receipts=[],paymentDate,source){
  if(receipts.length>1)return fail('برای هر پرداخت فقط یک فیش انتخاب کنید');
  if(statement.accountingStatus!=='accepted' || !Number.isSafeInteger(value) || value<=0 || value>statement.netAmount-actualPaid(statement)){
    return fail('مبلغ پرداخت باید در محدوده مانده قابل پرداخت باشد');
  }
  const paymentEvent={action:'record_payment',at,actor,amount:value,paymentDate};
  return {ok:true,contract:{...statement,
    approvalHistory:[...(statement.approvalHistory||[]),paymentEvent],
      financeHistory:[...(statement.financeHistory||[]),paymentEvent],
    paidAmount:actualPaid(statement)+value,updatedAt:at,
    payments:[...(statement.payments||[]),{amount:value,actor,at,paymentDate,...(source?{source}:{}),...(receipts.length?{receipts}:{})}]}};
}

const correctionFields=['date','note','operations','workEntries','statementAmount','stageAmount',
  'cumulativeAmount','statementBasis','retentionAmount','netAmount','advanceDeduction','advanceDeductionPercent','onAccountDeduction'];
const statementRevision=record=>Object.fromEntries(correctionFields.filter(key=>record[key]!==undefined).map(key=>[key,record[key]]));

export function changePaidStatement(project,parent,statement,body,actor,at){
  const action=body.action;
  const reason=typeof body.reason==='string'?body.reason.trim():'';
  if(statement?.accountingStatus!=='accepted' || (statement.statementType!=='interim' && action!=='void_statement_payment') || !(statement.paidAmount>0))
    return fail('این عملیات برای صورت‌وضعیت موقت تأییدشده با پرداخت ثبت‌شده در دسترس است');
  const pending=statement.pendingStatementCorrection;
  if(action!=='approve_statement_correction' && (reason.length<5 || reason.length>2000))
    return fail('دلیل را بین ۵ تا ۲۰۰۰ حرف وارد کنید');
  const event={action,at,actor,...(reason?{reason}:{})};
  const save=changes=>({ok:true,contract:{...statement,...changes,updatedAt:at,
    financeHistory:[...(statement.financeHistory||[]),event]}});
  if(action==='reject_statement_correction'){
    if(!pending)return fail('درخواست اصلاح پیدا نشد');
    event.proposed=pending.proposed;
    return save({pendingStatementCorrection:null});
  }
  if(action==='void_statement_payment'){
    if(pending)return fail('ابتدا درخواست اصلاح را تعیین تکلیف کنید');
    const payments=statement.payments?.length?statement.payments:[{amount:statement.paidAmount}];
    const index=body.paymentIndex;
    const payment=Number.isInteger(index) && index>=0?payments[index]:null;
    if(!payment || !(payment.amount>0) || payment.amount>statement.paidAmount)return fail('پرداخت انتخاب‌شده معتبر نیست');
    if(!statement.addendumId && statementsFor(project,parent.id).some(item=>item.addendumId && item.paidAmount>0))
      return fail('ابتدا پرداخت‌های وابسته به الحاقیه را تعیین تکلیف کنید');
    if(statement.statementType!=='interim' && statementsFor(project,parent.id).some(r=>
      r.id!==statement.id && r.statementType && r.accountingStatus!=='rejected' &&
      (!statement.createdAt || !r.createdAt || r.createdAt>statement.createdAt)))
      return fail('ابتدا اسناد بعدی را تعیین تکلیف کنید');
    event.payment=payment;
    event.amount=payment.amount;
    return save({paidAmount:statement.paidAmount-payment.amount,payments:payments.filter((_,i)=>i!==index)});
  }
  const approving=action==='approve_statement_correction';
  if(approving!==!!pending)return fail(approving?'درخواست اصلاح پیدا نشد':'ابتدا درخواست اصلاح قبلی را تعیین تکلیف کنید');
  const metadataOnly=approving?pending.metadataOnly===true:body.metadataOnly===true;
  const records=statementsFor(project,parent.id);
  if(!metadataOnly && records.some(item=>item.id!==statement.id && item.statementType!=='advance' &&
    ((item.addendumId||null)===(statement.addendumId||null) && (item.statementType!=='interim' || !(Number(item.sequence)<Number(statement.sequence))) ||
      (!statement.addendumId && item.addendumId && item.paidAmount>0))))
    return fail('به دلیل وجود سند وابسته، فقط آخرین صورت‌وضعیت موقت قابل اصلاح است');
  const source=approving?pending.proposed:body;
  let proposed;
  if(metadataOnly){
    if(typeof source.date!=='string' || !/^\d{4}\/(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])$/.test(source.date))
      return fail('تاریخ صورت‌وضعیت معتبر نیست');
    proposed=statementRevision({...statement,date:source.date,note:String(source.note||'').trim().slice(0,2000)});
  }else{
    const draft={...statement,status:'draft',approvalStatus:null};
    const revised=saveStatement(project,parent,draft,statement.id,{date:source.date,note:source.note,
      workEntries:source.workEntries,statementType:'interim',amount:source.statementAmount,
      advanceDeduction:source.advanceDeduction,advanceDeductionPercent:source.advanceDeductionPercent,
      onAccountDeduction:source.onAccountDeduction},actor,at);
    if(!revised.ok)return revised;
    proposed=statementRevision(revised.contract);
  }
  if(!approving){
    event.proposed=proposed;
    return save({pendingStatementCorrection:{proposed,reason,at,actor,metadataOnly}});
  }
  if(JSON.stringify(proposed)!==JSON.stringify(pending.proposed))return fail('مبنای محاسبه تغییر کرده است؛ درخواست را دوباره ثبت کنید');
  event.previous=statementRevision(statement);
  event.proposed=proposed;
  const changes=Object.fromEntries(correctionFields.map(key=>[key,proposed[key]]));
  return save({...changes,pendingStatementCorrection:null,
    accountingPackage:{...statement.accountingPackage,contract:{...statement.accountingPackage?.contract,...changes}},
    accountingDecision:{status:'accepted',at,actor,reason:pending.reason}});
}


export function editStatementPayment(project,parent,statement,body,actor,at,receipts){
  const paid=actualPaid(statement);
  const payments=statement.payments?.length?[...statement.payments]:[{amount:paid}];
  const index=body.paymentIndex;
  const previous=Number.isInteger(index)&&index>=0?payments[index]:null;
  if(statement.accountingStatus!=='accepted'||!previous||previous.trashed||!(previous.amount>0))
    return fail('واریزی معتبر نیست');
  const amount=body.amount===undefined?previous.amount:body.amount;
  const delta=amount-previous.amount;
  if(!Number.isSafeInteger(amount)||amount<=0||delta>paymentLimit(project,parent,statement))
    return fail('مبلغ خارج از محدوده پرداخت است');
  if(delta && (parent.closedAt||statement.pendingStatementCorrection||
    statementsFor(project,parent.id).some(r=>r.id!==statement.id && r.statementType &&
      r.accountingStatus!=='rejected' && (r.createdAt>statement.createdAt || !r.createdAt || !statement.createdAt))))
    return fail('به دلیل وجود سند بعدی یا محدودیت قرارداد فقط فیش قابل ویرایش است');
  const before=previous.receipts||[],after=receipts??before;
  const receiptChanged=receipts!==undefined && (before.length||after.length);
  const paymentDate=body.paymentDate??previous.paymentDate;
  if(!delta&&!receiptChanged&&paymentDate===previous.paymentDate)return fail('تغییری ثبت نشده است');
  payments[index]={...previous,amount,paymentDate,receipts:after};
  const event={action:'edit_payment',paymentDate,previousDate:previous.paymentDate,paymentIndex:index,actor,at,amount,previousAmount:previous.amount,
    previousReceipts:before.map(r=>r.id),receiptIds:after.map(r=>r.id),paymentAt:previous.at};
  return {ok:true,contract:{...statement,payments,paidAmount:paid+delta,updatedAt:at,
    approvalHistory:[...(statement.approvalHistory||[]),event],
    financeHistory:[...(statement.financeHistory||[]),event]}};
}
