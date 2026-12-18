import {accountStatements,contractStatementTotals,retentionLedger,statementAccount,statementDue,statementsFor,availableContractAdvance,contractOnAccountBalance} from './contractStatements.js';

export function contractCategory(contract){
  if(contract.closedAt)return 'archive';
  return contract.accountingStatus==='accepted'?'active':'preparing';
}

export function initialContractCategory(categories){
  return categories.includes('active')?'active':'all';
}

export function financeCategory(record){
  if(record.accountingStatus==='sent')return 'pending';
  if(record.accountingStatus==='rejected')return 'rejected';
  if(record.accountingStatus!=='accepted' || !record.statementType)return null;
  if(statementDue(record)>0)return Number(record.paidAmount)>0?'partial':'unpaid';
  return Number(record.paidAmount)>0?'paid':null;
}

export function closureBlocker(project,contract){
  if(contractCategory(contract)!=='active')return 'ابتدا تأیید مالی قرارداد را دریافت کنید';
  const addenda=(project.contractAddenda||[]).filter(a=>!a.trashed && String(a.parentContractId)===String(contract.id));
  const records=statementsFor(project,contract.id);
  if([...addenda,...records].some(r=>r.accountingStatus!=='accepted' || r.pendingStatementCorrection))
    return 'ابتدا اسناد باز یا برگشتی را تعیین تکلیف کنید';
  if(records.some(r=>statementDue(r)>0))return 'پرداخت اسناد هنوز کامل نشده است';
  if(availableContractAdvance(project,contract.id) || contractOnAccountBalance(project,contract.id).available)
    return 'مانده پیش‌پرداخت یا علی‌الحساب را تعیین تکلیف کنید';
  for(const item of [null,...addenda]){
    const account=statementAccount(contract,item);
    const totals=contractStatementTotals(project,account);
    const ledger=retentionLedger(project,account);
    if(totals.remaining!==0 || accountStatements(project,account).some(r=>r.status==='draft'))
      return 'کارکرد '+(item?'الحاقیه':'قرارداد')+' هنوز نهایی نشده است';
    if(ledger.withheld!==ledger.releasePaid || ledger.available)return 'حسن انجام کار هنوز تسویه نشده است';
    if(ledger.gross!==ledger.paid)return 'مانده حساب '+(item?'الحاقیه':'قرارداد')+' صفر نیست';
  }
  return '';
}
