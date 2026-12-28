import {requiresFinanceReview,financeSnapshot,previousFinanceHistory,isContractInFinance,canAttachSignedContract} from './contractHandoff.js';
import {contractApproverIds,hasAdvanceSubmission,canEditAdvanceRequest,restoreRejectedStatement} from './contractApproval.js';
import {syncContractPartyData} from './contractPartyData.js';
import {statementWorkRows,resolveStatementWork} from './statementWork.js';
import {rowAmount} from '../modules/contracts/contractPricing.js';
import {contractStatementTotals,accountStatements,statementAccount,statementAddenda,approvedStatement,statementAmounts} from './contractStatements.js';
import {completionSettlement,completionMatches,retentionLedger,availableContractAdvance,contractAdvanceRows,contractOnAccountBalance} from './contractStatements.js';

const system={id:'system',name:'ساُسا (بدون نیاز به تأیید مالی)'};
function ready(project,parent,r){
  if(parent.accountingStatus!=='accepted' || !currentStatementBasis(project,parent,r))return false;
  if(r.netAmount>0 && Object.hasOwn(r,'paymentDestination') && !r.paymentDestination)return false;
  if(r.onAccountDeduction>0 && r.onAccountDeduction>contractOnAccountBalance(project,parent.id,r.id).available)return false;
  if(r.advanceDeduction>0 && r.advanceDeduction>availableContractAdvance(project,parent.id,r.id))return false;
  if(r.statementType==='advance'){
    const reviewers=contractApproverIds(parent);
    if(reviewers.length && (!hasAdvanceSubmission(r)||!reviewers.every(id=>r.approvedContactIds?.includes(id))))return false;
    if(r.advanceRow){
      const row=contractAdvanceRows(project,parent,r.id).find(item=>item.key===r.advanceRow.key);
      if(!row||r.statementAmount>row.balance)return false;
    }
  }
  if(r.statementType==='retention-release'){
    const account={...parent,statementAddendumId:r.addendumId||null};
    return r.netAmount>0 && (r.completion
      ? completionMatches(completionSettlement(project,account,r.id),r.completion) &&
        r.netAmount===r.completion.due && r.stageAmount===r.completion.total
      : r.netAmount<=retentionLedger(project,account,r.id).available);
  }
  return true;
}

// Reuse the normal financial package and decision, without generating a payment.
// Stable timestamps keep versions identical on workspace reads and locked writes.
export function routeFinance(project){
  const activity=r=>project.activityTemplates?.find(a=>String(a.id)===String(r.activityId));
  for(const field of ['contracts','contractAddenda','contractStatusReports']){
    const rows=project[field]||[];
    for(const [index,r] of rows.entries()){
      if(!r || r.paidAmount>0 || r.payments?.length || restoreRejectedStatement(r)!==r || r.trashed || r.closedAt || requiresFinanceReview(project,r) ||
        (field==='contractStatusReports'&&!r.statementType) ||
        (r.accountingStatus && r.accountingStatus!=='sent'))continue;
      const parent=field==='contracts'?r:project.contracts?.find(c=>c.id===(r.parentContractId||r.contractId));
      if(!parent||parent.trashed||parent.closedAt)continue;
      const simpleAdvance=r.statementType==='advance' && !contractApproverIds(parent).length &&
        !r.approvalStatus && !r.approvalRejectionReason && canEditAdvanceRequest(r);
      let source=simpleAdvance?{...r,status:'final',isDraft:false,approvalStatus:'approved'}:r;
      if(!canAttachSignedContract(source) || (r.statementType&&!ready(project,parent,r)))continue;
      const at=Number(r.updatedAt||r.sentToAccountingAt||r.signedAt||r.createdAt)||1;
      if(!isContractInFinance(source)){
        if(field==='contracts')source=syncContractPartyData({...source},project);
        if(field==='contractAddenda'){
          const {accountingPackage,approvalHistory,financeHistory,...snapshot}=parent.accountingPackage?.contract||syncContractPartyData({...parent},project);
          source={...source,parentDocument:{...snapshot,documentActivityName:snapshot.documentActivityName||activity(parent)?.name||''}};
        }
        source=financeSnapshot(source,system,at,project.name||project.title,activity(r)?.name||activity(r)?.title);
        if(!source)continue;
      }
      // Preserve the accepted snapshot for existing settlement and payment readers.
      // No manual send or approval event occurred.
      const event={action:'finance_review_skipped',actor:{...system},at};
      rows[index]={...source,updatedAt:at,handoffVersion:Number(r.handoffVersion||0)+1,
        accountingStatus:'accepted',accountingDecision:{status:'accepted',at,actor:{...system},reason:'طبق تنظیمات پروژه، تأیید مالی لازم نیست'},
        approvalHistory:[...(source.approvalHistory||[]),event],
        financeHistory:[...previousFinanceHistory(source),event]};
    }
  }
  return project;
}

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
