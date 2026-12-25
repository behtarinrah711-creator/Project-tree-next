import {authenticate,assistantProjectIdentity} from './auth.js';
import {readJson,sendJson} from './http.js';
import {requiresFinanceReview,transitionContractHandoff,isContractInFinance,canAttachSignedContract} from '../../src/domain/contractHandoff.js';
import {contractApproverIds,hasAdvanceSubmission,canEditAdvanceRequest,restoreRejectedStatement} from '../../src/domain/contractApproval.js';
import {syncContractPartyData} from '../../src/domain/contractPartyData.js';
import {currentStatementBasis} from './contractStatement.js';
import {completionSettlement,completionMatches,retentionLedger,availableContractAdvance,contractAdvanceRows,contractOnAccountBalance} from '../../src/domain/contractStatements.js';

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
        const sent=transitionContractHandoff(source,'send_finance',system,{at,projectName:project.name||project.title,activityName:activity(r)?.name||activity(r)?.title});
        if(!sent.ok)continue;
        source=sent.contract;
      }
      const result=transitionContractHandoff(source,'approve_finance',system,{at,reason:'طبق تنظیمات پروژه، تأیید مالی لازم نیست'});
      if(result.ok)rows[index]=result.contract;
    }
  }
  return project;
}

export function createFinanceReviewHandler({pool,sessionSecret}){
  return async(request,response,url)=>{
    const match=/^\/api\/v1\/projects\/([^/]+)\/contract-finance-review$/.exec(url.pathname);
    if(!match)return false;
    if(request.method!=='POST'){sendJson(response,405,{error:'method_not_allowed'});return true;}
    const projectId=decodeURIComponent(match[1]);
    const assistant=assistantProjectIdentity(request,projectId);
    const accountId=await authenticate(request,pool,sessionSecret);
    if(!accountId){sendJson(response,401,{error:'unauthorized'});return true;}
    const body=await readJson(request,1024);
    const client=await pool.connect();let committed=false;
    try{
      await client.query('BEGIN');
      const result=await client.query('SELECT owner_account_id,payload FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
      const row=result.rows[0];
      if(!row){sendJson(response,404,{message:'پروژه پیدا نشد'});return true;}
      if(assistant || String(row.owner_account_id)!==String(accountId)){
        sendJson(response,403,{message:'فقط مالک پروژه می‌تواند این تنظیمات را تغییر دهد'});return true;
      }
      if(!['contracts','documents'].includes(body?.key)||typeof body.enabled!=='boolean'){
        sendJson(response,400,{message:'تنظیم نامعتبر است'});return true;
      }
      const project=routeFinance(row.payload);
      project.settings??={};
      const policy=project.settings.contractFinanceReview={...project.settings.contractFinanceReview,[body.key]:body.enabled};
      routeFinance(project);
      await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(project)]);
      await client.query('COMMIT');committed=true;
      sendJson(response,200,{policy,contracts:project.contracts,contractAddenda:project.contractAddenda,contractStatusReports:project.contractStatusReports});
      return true;
    }finally{if(!committed)await client.query('ROLLBACK');client.release();}
  };
}
