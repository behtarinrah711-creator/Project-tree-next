import {tehranTodayJalali} from './wbs/todayDomain.js';
import {actualPaid,contractStatementTotals,paymentLimit,statementDue,statementAccount,statementAddenda,statementReceipts,statementsFor} from './contractStatements.js';
import {requiresFinanceReview,isContractInFinance,isAddendumVisibleInFinance} from './contractHandoff.js';

import {currentStatementBasis,routeFinance} from './financeRouting.js';

export function financeBoard(input){
  // Route on detached arrays. Viewing the queue must not change workspace versions.
  const project=routeFinance({...input,contracts:[...(input.contracts||[])],
    contractAddenda:[...(input.contractAddenda||[])],contractStatusReports:[...(input.contractStatusReports||[])]});
  const contracts=[],payments=[],blocked=[],reviews=[],ledger=[];
  for(const contract of project.contracts||[]){
    if(contract.trashed)continue;
    const records=statementsFor(project,contract.id);
    const documents=records.filter(r=>r.statementType && ['accepted','sent','rejected'].includes(r.accountingStatus));
    const addenda=(project.contractAddenda||[]).filter(r=>r.parentContractId===contract.id && isAddendumVisibleInFinance(r));
    for(const record of records){
      const indexes=(record.payments||[]).flatMap((p,i)=>p&&!p.trashed&&Number(p.amount)>0?[i]:[]);
      for(const [i,receipt] of statementReceipts(record).entries()){
        const paymentIndex=record.payments?.length?indexes[i]:0;
        ledger.push({contract,record,paymentIndex,...receipt});
      }
    }
    if(contract.closedAt)continue;
    // Keep approved but blocked documents visible without authorizing or counting a payment.
    for(const record of records){
      if(!record.statementType || record.isDraft || record.trashed || record.status==='draft' ||
        ['rejected','withdrawn'].includes(record.accountingStatus) || statementDue(record)<=0)continue;
      const accepted=record.accountingStatus==='accepted';
      if(!accepted && (record.accountingStatus!=='sent' || record.approvalStatus!=='approved' || requiresFinanceReview(project,record)))continue;
      let reason;
      if(record.pendingStatementCorrection)reason='در انتظار تعیین تکلیف درخواست اصلاح';
      else if(contract.accountingStatus!=='accepted')reason='وضعیت مالی قرارداد اصلی تکمیل نشده است';
      else if(record.addendumId && !statementAddenda(project,contract).some(a=>a.id===record.addendumId))
        reason='الحاقیه مرتبط در دسترس یا تأییدشده نیست';
      else if(!accepted){
        if(Object.hasOwn(record,'paymentDestination') && !record.paymentDestination)reason='حساب مقصد انتخاب نشده است';
        else if(!currentStatementBasis(project,contract,record))reason='مبنای صورت‌وضعیت تغییر کرده است';
        else reason='انتقال خودکار سند به مالی تکمیل نشده است';
      }
      if(reason)blocked.push({contract,record,reason});
    }
    const waiting=[contract,...addenda,...documents].filter(r=>r.accountingStatus==='sent' && requiresFinanceReview(project,r));
    for(const record of waiting)reviews.push({contract,record});
    if(!isContractInFinance(contract) && !addenda.length && !documents.length &&
       !(contract.accountingStatus==='rejected' && contract.accountingPackage))continue;
    let due=0;
    const scopes=new Map();
    for(const record of documents){
      if(record.accountingStatus!=='accepted'||record.pendingStatementCorrection||contract.accountingStatus!=='accepted')continue;
      const limit=paymentLimit(project,contract,record);
      if(limit<=0){
        if(statementDue(record)>0 && (!record.addendumId || statementAddenda(project,contract).some(a=>a.id===record.addendumId)))
          blocked.push({contract,record,reason:'مانده مجاز قرارداد پس از پرداخت‌ها و کسورات صفر است'});
        continue;
      }
      payments.push({contract,record,amount:limit,paid:actualPaid(record)});
      // The final balance is shared by all outstanding documents in this scope.
      const key=record.addendumId||'';
      if(!scopes.has(key)){
        const addendum=key && addenda.find(a=>a.id===key);
        const account=addendum?statementAccount(contract,addendum):contract;
        const t=contractStatementTotals(project,account);
        scopes.set(key,t.total===null||t.remaining>0?Infinity:Math.max(0,t.total-t.paid-Math.max(0,t.retained)));
      }
      const allocated=Math.min(limit,scopes.get(key));
      due+=allocated;
      scopes.set(key,scopes.get(key)-allocated);
    }
    const totals=contractStatementTotals(project,contract,{combined:true});
    const status=contract.accountingStatus==='rejected'?'رد مالی قرارداد':due?'دارای مانده قابل پرداخت':
      waiting.length?'در انتظار تأیید مالی':documents.some(r=>r.pendingStatementCorrection)?'در انتظار اصلاح':
      !documents.length&&!addenda.length?'بدون سند':documents.some(r=>r.accountingStatus==='rejected')?'سند برگشتی':
      documents.some(r=>r.accountingStatus==='accepted' && statementDue(r)>0)?'نیازمند بررسی مانده':
      documents.some(r=>r.accountingStatus==='accepted')?'تسویه تا این تاریخ':'بدون پرداختنی';
    contracts.push({contract,totals,due,status,waiting:waiting.length});
  }
  const day=item=>item.paymentDate||(item.at&&Number.isFinite(Number(item.at))?tehranTodayJalali(new Date(Number(item.at))):'');
  const days=new Map(ledger.map(item=>[item,day(item)]));
  ledger.sort((a,b)=>days.get(b).localeCompare(days.get(a))||(b.at||0)-(a.at||0));
  return {contracts,payments,blocked,reviews,ledger,total:contracts.reduce((sum,c)=>sum+c.due,0)};
}
