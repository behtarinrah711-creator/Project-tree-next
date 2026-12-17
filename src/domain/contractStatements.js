import {statementWorkRows} from './statementWork.js';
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

export function statementDue(record){
  const net=record.netAmount??(amount(record.approvedAmount??record.stageAmount)-amount(record.retentionAmount));
  return Math.max(0,amount(net)-amount(record.paidAmount));
}

export function contractAdvanceRows(project,contract,excludeId){
  const requests=statementsFor(project,contract.id).filter(record=>record.statementType==='advance' && !isOnAccountPayment(record) && record.id!==excludeId);
  const reserved=record=>record.status!=='draft' && record.approvalStatus!=='rejected' &&
    record.accountingStatus!=='rejected' ? amount(record.statementAmount) : amount(record.paidAmount);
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
  const paid=records.filter(record=>record.statementType==='advance' && isOnAccountPayment(record)===onAccount && approvedStatement(record))
    .reduce((sum,record)=>sum+amount(record.paidAmount),0);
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
  const operations=[...records.filter(item=>!item.statementType || item.statementType==='interim')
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
  const approved=(combined?statementsFor(project,contract.id):accountStatements(project,contract)).filter(approvedStatement);
  const gross=approved.reduce((sum,record)=>sum+amount(record.approvedAmount ?? record.stageAmount),0);
  const retained=approved.reduce((sum,record)=>sum+amount(record.retentionAmount),0);
  const released=approved.filter(record=>record.statementType==='retention-release').reduce((sum,record)=>sum+amount(record.netAmount),0);
  const paid=approved.reduce((sum,record)=>sum+amount(record.paidAmount),0);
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
    (!record.statementType || record.statementType==='interim') && approvedStatement(record));
  const gross=interim.reduce((sum,record)=>sum+amount(record.approvedAmount ?? record.stageAmount),0);
  const retention=interim.reduce((sum,record)=>sum+amount(record.retentionAmount),0);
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
    .map(p=>({amount:amount(p.amount),at:p.at||null,receipts:(p.receipts||[]).map(f=>f.name||f.originalName||f.id||'فیش')}));
  const legacy=amount(record.paidAmount)-rows.reduce((sum,p)=>sum+p.amount,0);
  if(legacy>0)rows.push({amount:legacy,at:null,receipts:[]});
  return rows;
}

export function retentionLedger(project,account,excludeId){
  const rows=[];
  let withheld=0,released=0,releasePaid=0,paid=0,gross=0;
  for(const item of accountStatements(project,account)){
    if((excludeId && item.id===excludeId) || !approvedStatement(item))continue;
    const release=item.statementType==='retention-release';
    const work=!item.statementType || item.statementType==='interim';
    const deduction=work?amount(item.retentionAmount):0;
    const credit=release?Math.max(0,amount(item.netAmount??item.statementAmount??-item.retentionAmount)):0;
    const payments=statementReceipts(item);
    const received=payments.reduce((sum,p)=>sum+p.amount,0);
    const stage=work?amount(item.approvedAmount??item.stageAmount??item.statementAmount):0;
    gross+=stage;
    withheld+=deduction;
    released+=credit;
    paid+=received;
    if(release)releasePaid+=received;
    rows.push({id:item.id,type:isOnAccountPayment(item)?'on-account':item.statementType||'interim',
      sequence:item.sequence,date:item.date,stage,deduction,credit,received,payments,
      advanceDeduction:amount(item.advanceDeduction),onAccountDeduction:amount(item.onAccountDeduction)});
  }
  return {rows,gross,withheld,released,releasePaid,paid,available:Math.max(0,withheld-released)};
}
