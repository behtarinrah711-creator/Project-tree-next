import {statementWorkRows,resolveStatementWork} from './statementWork.js';
import {hasPaymentRowData,rowAmount} from '../modules/contracts/contractPricing.js';

export const statementsFor=(project,id)=>(project.contractStatusReports||[]).filter(record=>!record.trashed && String(record.contractId)===String(id));
export const isOnAccountPayment=record=>record?.statementType==='advance' && record.paymentPurpose==='on-account';
export const approvedStatement=record=>record.accountingStatus==='accepted' || (!record.statementType && record.approvalStatus==='approved');
const amount=value=>Number.isFinite(Number(value))?Number(value):0;

export function statementAddenda(project,contract){
  return (project.contractAddenda||[]).filter(record=>!record.trashed && String(record.parentContractId)===String(contract.id) && record.accountingStatus==='accepted');
}

export function statementAccount(contract,addendum){
  if(!addendum)return contract;
  const document=addendum.accountingPackage?.contract || addendum;
  return {...contract,statementAddendumId:addendum.id,amount:document.amount,remeasurement:false,
    operationRows:(document.rows||[]).map(row=>({...row,remeasurement:false,
      pricingMode:row.pricingMode==='quantity' || (!row.pricingMode && row.unit)?'quantity':'agreed',
      agreedPrice:row.amount ?? row.agreedPrice}))};
}

export const accountStatements=(project,contract)=>statementsFor(project,contract.id)
  .filter(record=>(record.addendumId||null)===(contract.statementAddendumId||null));

export function hasDependentStatement(project,record){
  return statementsFor(project,record.contractId).some(item=>
    item.id!==record.id && item.statementType && item.statementType!=='advance' &&
    (item.addendumId||null)===(record.addendumId||null) &&
    item.status!=='draft' && item.approvalStatus!=='rejected' && item.accountingStatus!=='rejected' &&
    (Number(item.sequence)>Number(record.sequence) || (!item.sequence && item.createdAt>record.createdAt)));
}

export function actualPaid(record){
  return statementReceipts(record).reduce((sum,p)=>sum+p.amount,0);
}

export const hasWork=item=>!item.statementType || item.statementType==='interim' || !!item.completion;
export const releasedValue=item=>amount(item.completion?.held??item.netAmount??item.statementAmount??-item.retentionAmount);

export function statementDue(record){
  const net=record.netAmount??(amount(record.approvedAmount??record.stageAmount)-amount(record.retentionAmount));
  return Math.max(0,amount(net)-actualPaid(record));
}

export function contractAdvanceRows(project,contract,excludeId){
  const requests=statementsFor(project,contract.id).filter(record=>record.statementType==='advance' && !isOnAccountPayment(record) && record.id!==excludeId);
  const reserved=record=>record.status!=='draft' && record.approvalStatus!=='rejected' &&
    record.accountingStatus!=='rejected' ? amount(record.statementAmount) : actualPaid(record);
  const rows=(contract.advanceRows||[]).filter(hasPaymentRowData).map((row,index)=>{
    const key=row.id || 'advance-'+index;
    const total=rowAmount(row);
    const linked=requests.filter(record=>record.advanceRow?.key===key);
    const balance=Math.max(0,total-linked.reduce((sum,record)=>sum+reserved(record),0));
    return {key,number:index+1,description:row.description||'',dueText:row.dueText||'',total,balance};
  });
  // Older documents have no row link; reserve their amounts in contract order.
  const keys=new Set(rows.map(row=>row.key));
  let unlinked=requests.filter(record=>!keys.has(record.advanceRow?.key)).reduce((sum,record)=>sum+reserved(record),0);
  for(const row of rows){
    const allocated=Math.min(unlinked,row.balance);
    row.balance-=allocated;
    unlinked-=allocated;
  }
  return rows;
}

function paymentDeductionBalance(project,contractId,excludeId,onAccount){
  const records=statementsFor(project,contractId).filter(record=>record.id!==excludeId);
  const paid=records.filter(record=>record.statementType==='advance' && isOnAccountPayment(record)===onAccount && (approvedStatement(record) || record.approvalHistory?.some(e=>e.action==='edit_document')))
    .reduce((sum,record)=>sum+actualPaid(record),0);
  const committed=records.filter(record=>record.status!=='draft' &&
    record.approvalStatus!=='rejected' && !['rejected','withdrawn'].includes(record.accountingStatus))
    .reduce((sum,record)=>sum+amount(onAccount?record.onAccountDeduction:record.advanceDeduction),0);
  return {paid,available:Math.max(0,paid-committed)};
}

export const contractAdvanceDeductionBalance=(project,id,excludeId)=>paymentDeductionBalance(project,id,excludeId,false);
export const contractOnAccountBalance=(project,id,excludeId)=>paymentDeductionBalance(project,id,excludeId,true);

export function availableContractAdvance(project,contractId,excludeId){
  return contractAdvanceDeductionBalance(project,contractId,excludeId).available;
}

export function advanceDeductionFromPercent(paid,percent){
  return Number.isFinite(percent) && percent>=0 && percent<=100
    ? Math.round(paid*percent/100)
    : null;
}

// Rebuild the current scope from accepted interim documents, without editing the signed contract.
function scopeAmount(project,account,pending=[]){
  const original=account.amount==null || account.amount===''?null:amount(account.amount);
  const records=accountStatements(project,account).filter(approvedStatement);
  const operations=[...records.filter(hasWork)
    .flatMap(item=>item.operations||[]),...pending];
  if(!operations.some(op=>op.completed===true))return original;
  const rows=statementWorkRows(account,[]);
  let total=original??0;
  for(const row of rows){
    const work=operations.filter(op=>op.contractRowId===row.key);
    const closed=work.some(op=>op.completed===true);
    if(!closed && row.limit===null)return null;
    const initial=rowAmount(row);
    const final=closed?work.reduce((sum,op)=>sum+rowAmount(op),0):initial;
    total+=original===null?final:final-initial;
  }
  return total;
}

export function contractStatementTotals(project,contract,{combined=false,pending=[]}={}){
  const original=contract.amount==null || contract.amount===''?null:amount(contract.amount);
  const adjustments=combined?statementAddenda(project,contract)
    .reduce((sum,record)=>sum+scopeAmount(project,statementAccount(contract,record)),0):0;
  const current=scopeAmount(project,contract,pending);
  const total=current===null?null:current+adjustments;
  const rate=Math.max(0,Math.min(100,amount(contract.retentionPercent)));
  const records=combined?statementsFor(project,contract.id):accountStatements(project,contract);
  const approved=records.filter(approvedStatement);
  const gross=approved.filter(hasWork).reduce((sum,record)=>sum+amount(record.approvedAmount ?? record.stageAmount ?? record.statementAmount),0);
  const retained=approved.reduce((sum,record)=>sum+amount(record.retentionAmount),0);
  const released=approved.filter(record=>record.statementType==='retention-release').reduce((sum,record)=>sum+releasedValue(record),0);
  const paid=records.reduce((sum,record)=>sum+actualPaid(record),0);
  const estimatedRetention=total===null?null:Math.round(total*rate/100);
  return {original,adjustments,total,rate,gross,retained,released,paid,estimatedRetention,
    remaining:total===null?null:total-gross,payable:gross-retained-paid};
}

export function statementAmounts(totals,contract,gross,type){
  if(type==='advance')return {stageAmount:0,cumulativeAmount:totals.gross,retentionAmount:0,netAmount:gross};
  if(type==='retention-release')return {stageAmount:0,cumulativeAmount:totals.gross,retentionAmount:-gross,netAmount:gross};
  const nextGross=totals.gross+gross;
  const target=contract.retentionMethod==='first' && totals.estimatedRetention!==null
    ? Math.min(nextGross,totals.estimatedRetention)
    : Math.round(nextGross*totals.rate/100);
  // A regular release must never be collected again or refunded twice.
  const retentionAmount=Math.max(-Math.max(0,totals.retained),target-totals.retained-(totals.released||0));
  return {stageAmount:gross,cumulativeAmount:nextGross,retentionAmount,netAmount:gross-retentionAmount};
}


export function finalStatementSummary(project,contract){
  const totals=contractStatementTotals(project,contract);
  const interim=accountStatements(project,contract).filter(record=>
    hasWork(record) && approvedStatement(record));
  const gross=interim.reduce((sum,record)=>sum+amount(record.approvedAmount ?? record.stageAmount),0);
  const retention=interim.reduce((sum,record)=>sum+amount(record.completion?.held??record.retentionAmount),0);
  const net=gross-retention;
  const operations=interim.flatMap(record=>{
    const rows=record.operations?.length?record.operations:[
      {description:'کارکرد ثبت‌شده',pricingMode:'agreed',agreedPrice:amount(record.approvedAmount ?? record.stageAmount)},
    ];
    return rows.map(row=>({...row,sourceStatementId:record.id,sourceSequence:record.sequence,sourceDate:record.date}));
  });
  // Amounts already released cannot be recovered as a second deduction at closeout.
  const target=totals.total===null?null:totals.total-Math.max(totals.estimatedRetention,totals.released);
  const ready=interim.length>0 && totals.total!==null && gross===totals.total && net===target;
  return {operations,gross,retention,net,target,ready};
}

// A release consumes the withheld balance on finance acceptance, even before cash is paid.
export function statementReceipts(record){
  const rows=(record.payments||[]).filter(p=>p && !p.trashed && amount(p.amount)>0)
    .map(p=>({amount:amount(p.amount),at:p.at||null,...(p.paymentDate?{paymentDate:p.paymentDate}:{}),receipts:(p.receipts||[]).map(f=>f.name||f.originalName||f.id||'فیش')}));
  const recorded=(record.payments||[]).reduce((sum,p)=>sum+Math.max(0,amount(p?.amount)),0);
  const legacy=amount(record.paidAmount)-recorded;
  if(legacy>0)rows.push({amount:legacy,at:null,receipts:[]});
  return rows;
}

export function retentionLedger(project,account,excludeId){
  const rows=[];
  let withheld=0,released=0,releasePaid=0,paid=0,gross=0;
  for(const item of accountStatements(project,account)){
    if((excludeId && item.id===excludeId) || !approvedStatement(item))continue;
    const release=item.statementType==='retention-release';
    const work=hasWork(item);
    const deduction=work?amount(item.completion?.held??item.retentionAmount):0;
    const credit=release?Math.max(0,releasedValue(item)):0;
    const payments=statementReceipts(item);
    const received=payments.reduce((sum,p)=>sum+p.amount,0);
    const stage=work?amount(item.approvedAmount??item.stageAmount??item.statementAmount):0;
    gross+=stage;
    withheld+=deduction;
    released+=credit;
    paid+=received;
    if(release)releasePaid+=Math.max(0,received-(item.completion?.ordinary||0));
    rows.push({id:item.id,type:isOnAccountPayment(item)?'on-account':item.statementType||'interim',
      sequence:item.sequence,date:item.date,stage,deduction,credit,received,payments,
      advanceDeduction:amount(item.advanceDeduction),onAccountDeduction:amount(item.onAccountDeduction)});
  }
  return {rows,gross,withheld,released,releasePaid,paid,available:Math.max(0,withheld-released)};
}

// A combined completion/release is opt-in. The server rebuilds it at each approval.
// Do not infer completion from payments or close contracts with unknown quantities.
export function completionSettlement(project,account,excludeId){
  if(account.statementAddendumId)return null;
  const records=accountStatements(project,account).filter(r=>r.id!==excludeId);
  if(records.some(r=>r.statementType!=='advance'||!approvedStatement(r)||statementDue(r)>0))return null;
  const {total,estimatedRetention,rate}=contractStatementTotals({...project,contractStatusReports:records},account);
  const ledger=retentionLedger(project,account,excludeId);
  if(!Number.isSafeInteger(total)||total<=0||!estimatedRetention||!ledger.paid||ledger.paid>=total)return null;
  const advance=contractAdvanceDeductionBalance(project,account.id,excludeId).available;
  const onAccount=contractOnAccountBalance(project,account.id,excludeId).available;
  if(advance+onAccount!==ledger.paid)return null;
  const rows=statementWorkRows(account,[]);
  if(!rows.length||rows.some(row=>row.limit===null))return null;
  const operations=resolveStatementWork(rows,rows.filter(row=>!row.closed).map(row=>({
    key:row.key,value:row.limit,method:row.measured?'quantity':'amount',complete:true,
  })));
  if(!operations||operations.reduce((sum,row)=>sum+rowAmount(row),0)!==total)return null;
  const due=total-ledger.paid;
  const held=Math.min(estimatedRetention,due);
  return {total,rate,advance,onAccount,paid:ledger.paid,estimatedRetention,held,ordinary:due-held,due,operations};
}

export function completionMatches(expected,actual){
  return !!expected&&!!actual&&['total','rate','advance','onAccount','paid','estimatedRetention','held','ordinary','due']
    .every(key=>expected[key]===actual[key])&&Array.isArray(actual.operations)&&
    expected.operations.length===actual.operations.length&&expected.operations.every((op,i)=>
      ['contractRowId','description','pricingMode','unit','quantity','unitPrice','agreedPrice','completed'].every(
        key=>op[key]===actual.operations[i]?.[key]));
}

// On completed scopes the remaining document amount cannot override the cash ledger.
// During progress billing the approved amortisation schedule continues to apply.
export function paymentLimit(project,parent,record){
  const due=statementDue(record);
  const addendum=record.addendumId&&statementAddenda(project,parent).find(a=>a.id===record.addendumId);
  if(record.addendumId&&!addendum)return 0;
  const account=statementAccount(parent,addendum);
  const totals=contractStatementTotals(project,account);
  if(totals.total===null||totals.remaining>0)return due;
  return Math.min(due,Math.max(0,totals.total-totals.paid-Math.max(0,totals.retained)));
}
