import {jalaliMonthLength} from '../../src/ui/jalali.js';
import {paymentSources,sourceSnapshot} from '../../src/domain/paymentSources.js';
import {routeFinance} from './contractRouting.js';
import {closureBlocker} from '../../src/domain/contractLifecycle.js';
import {approveRequest,policyOf,needsQuoteReview} from '../../src/domain/wbs/purchasePolicy.js';
import {approvePurchaseQuote} from '../../src/domain/wbs/purchaseOrder.js';
import {collectShoppingItems} from '../../src/domain/wbs/shoppingDomain.js';
import {pendingExecutionApproverIds} from '../../src/domain/wbs/workTaskModel.js';
import {hasPaidContractDocument,reviseContract} from '../../src/domain/contractRevision.js';
import {canDeleteContractDocument} from '../../src/domain/contractHandoff.js';
import {acceptedMembership} from './acceptedMembership.js';
import {actualPaid,completionSettlement,completionMatches,paymentLimit,retentionLedger,availableContractAdvance,hasDependentStatement,contractAdvanceRows,contractOnAccountBalance} from '../../src/domain/contractStatements.js';
import {resolveDestination,editStatementPayment,saveStatement,currentStatementBasis,recordStatementPayment,changePaidStatement} from './contractStatement.js';
import {applyExecutionApproval,approveExecutionEntity,executionApprovalItem,rejectExecutionEntity} from '../../src/domain/wbs/executionApproval.js';
import {tehranTodayJalali} from '../../src/domain/wbs/todayDomain.js';
import {saveAddendumDraft} from './contractAddendum.js';
import {canDeleteAddendumRecord,canDeleteContractAddenda,parentContractOf} from '../../src/domain/contractAddenda.js';
import {canEditAdvanceRequest,canWithdrawAdvanceRequest,contractApproverIds,hasAdvanceSubmission,saveContractReviewEdit,restoreRejectedStatement,transitionContractApproval} from '../../src/domain/contractApproval.js';
import {syncContractPartyData} from '../../src/domain/contractPartyData.js';
import {authenticate,assistantProjectIdentity,readAssistantProjectMembership} from './auth.js';
import {readJson,sendJson} from './http.js';
import {canManageContractFinance} from '../../src/domain/contractFinanceAccess.js';
import {canAccessFiles} from './fileUploads.js';
import {canReuseReturnedSignature,isContractSigned,transitionContractHandoff} from '../../src/domain/contractHandoff.js';

function reviseDocument(project,record,parent,body,actor){
  const at=Date.now();
  const fail=message=>({ok:false,message});
  if(record.pendingStatementCorrection)return fail('ابتدا درخواست اصلاح را تعیین تکلیف کنید');
  const statement=!!record.statementType;
  const reports=project.contractStatusReports||[];
  if(!statement && reports.some(r=>!r.trashed && r.addendumId===record.id))
    return fail('ابتدا اسناد وابسته به الحاقیه را تعیین تکلیف کنید');
  if(statement && record.statementType!=='advance' && hasDependentStatement(project,record))
    return fail('ابتدا سند وابسته را تعیین تکلیف کنید');
  // Validate the replacement against the other documents, keeping the original intact until commit.
  const draft={...record,status:'draft',isDraft:true,approvalStatus:null,approvedContactIds:[],approvalContactId:'',approvalContactIds:[],approvedAmount:undefined,
    submittedAt:null,submittedBy:null,reviewedAt:null,reviewedBy:null,approvalRejectionReason:'',
    signedAt:null,signedFiles:[],signatureStatus:null,signedBy:null,accountingPackage:null,
    accountingStatus:null,accountingDecision:null,sentToAccountingAt:null,sentToAccountingBy:null,
    accountingWithdrawal:null,financeRejection:null,paidAmount:0,payments:[]};
  const result=statement
    ? saveStatement({...project,contractStatusReports:reports.filter(r=>r.id!==record.id)},parent,draft,record.id,body,actor,at)
    : saveAddendumDraft(project,draft,body,actor,record.id,at);
  if(!result.ok)return result;
  const next=result.contract;
  const paid=actualPaid(record);
  if(statement && next.netAmount<paid)return fail('مبلغ خالص نمی‌تواند کمتر از واریزی‌های ثبت‌شده باشد');
  next.payments=record.payments;
  next.paidAmount=record.paidAmount;
  const snapshot=({approvalHistory,financeHistory,accountingPackage,payments,...data})=>data;
  const event={action:'edit_document',at,actor,before:snapshot(record),after:snapshot(next)};
  next.approvalHistory=[...(next.approvalHistory||[]),event];
  return result;
}

function deletionBlockReason(record){
  if(Number(record.paidAmount)>0 || record.payments?.some(p=>p && !p.trashed && Number(p.amount)>0))
    return 'برای این سند پرداخت ثبت شده است. ابتدا پرداخت را بررسی کنید';
  if(record.pendingStatementCorrection)return 'ابتدا درخواست اصلاح این سند را تعیین تکلیف کنید';
  if(record.signedAt || record.signatureStatus==='signed')return 'ابتدا سند امضاشده را به پیش‌نویس برگردانید';
  return 'فقط مالک پروژه می‌تواند این سند را در این مرحله حذف کند';
}

export function createContractHandoffHandler({pool,sessionSecret,storage}){
  return async(request,response,url)=>{
    const match=/^\/api\/v1\/projects\/([^/]+)\/(contracts|addenda|statements|execution-approvals)\/([^/]+)\/handoff$/.exec(url.pathname);
    if(!match)return false;
    if(request.method!=='POST'){sendJson(response,405,{error:'method_not_allowed'});return true;}
    const [projectId,kind,contractId]=match.slice(1).map(decodeURIComponent);
    const assistant=assistantProjectIdentity(request,projectId);
    const accountId=assistant?.id ?? await authenticate(request,pool,sessionSecret);
    if(!accountId){sendJson(response,401,{error:'unauthorized'});return true;}
    const body=await readJson(request,128*1024);
    const addendum=kind==='addenda', statement=kind==='statements';
    const collection=statement?'contractStatusReports':addendum?'contractAddenda':'contracts';
    if(statement && !/^statement-[0-9a-f-]{36}$/i.test(contractId)){sendJson(response,400,{message:'شناسه صورت‌وضعیت نامعتبر است'});return true;}
    if(addendum && !/^addendum-[0-9a-f-]{36}$/i.test(contractId)){sendJson(response,400,{message:'شناسه الحاقیه نامعتبر است'});return true;}
    const client=await pool.connect();let committed=false;
    try{
      await client.query('BEGIN');
      const result=await client.query('SELECT owner_account_id,payload FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
      const row=result.rows[0];
      if(!row){sendJson(response,404,{message:'پروژه پیدا نشد'});return true;}
      const member=assistant?null:await client.query(`SELECT a.phone,CASE WHEN a.id=$3 OR ${acceptedMembership} THEN m.status END AS membership_status,r.permissions FROM accounts a
        LEFT JOIN project_memberships m ON m.account_id=a.id AND m.project_id=$1
        LEFT JOIN project_roles r ON r.id=m.role_id AND r.project_id=$1 WHERE a.id=$2`,[projectId,accountId,row.owner_account_id]);
      const membership=assistant?await readAssistantProjectMembership(client,projectId,assistant,sessionSecret):member.rows[0];
      if(assistant && !membership){sendJson(response,403,{error:'assistant_access_denied'});return true;}
      Object.assign(row,membership);
      const memberContact=assistant?null:(row.payload.projectMembers||[]).find(member=>member.mobile===row.phone && member.status==='active')?.contactId;
      const assistantContact=assistant && row.assistantContactId &&
        (row.payload.contacts||[]).find(contact=>contact && !contact.trashed && String(contact.id)===row.assistantContactId);
      const person=assistant?assistantContact:(row.payload.contacts||[]).find(c=>!c.trashed && (String(c.id)===String(memberContact||'') || (c.phones||[c.phone]).includes(row.phone)));
      const actor={id:String(accountId),contactId:String(person?.id || memberContact || ''),name:assistant?'دستیار':[person?.firstName,person?.lastName].filter(Boolean).join(' ')||person?.name||row.phone||(assistant?'دستیار':'کاربر')};
      if(kind==='execution-approvals'){
        const scope=body.scope;
        const rejecting=body.action==='reject_execution';
        const rejectRequest=body.action==='reject_purchase_request';
        const requestReview=body.action==='approve_purchase_request' || rejectRequest;
        const quoteReview=body.action==='approve_purchase_quote' || requestReview;
        const reason=typeof body.reason==='string'?body.reason.trim():'';
        if((rejectRequest && reason.length<5) || (rejecting ? scope!=='execution:today' || reason.length<5 : !quoteReview && body.action!=='approve_execution')
          || !['execution:today','execution:shopping'].includes(scope)){
          sendJson(response,400,{message:'عملیات نامعتبر است'});return true;
        }
        if(!canAccessFiles(row,accountId,true,scope)){
          sendJson(response,403,{message:'اجازه تأیید این مورد را ندارید'});return true;
        }
        const item=quoteReview?collectShoppingItems(row.payload,undefined,{includeApproved:true}).find(item=>
          item.id===contractId && item.kind===body.kind && item.workId===String(body.workId))
          : executionApprovalItem(row.payload,{id:contractId,kind:body.kind,workId:body.workId});
        if(!item || Number(item.entity.updatedAt||0)!==Number(body.updatedAt)){
          sendJson(response,409,{message:'این مورد تغییر کرده است؛ صفحه را به‌روز کنید'});return true;
        }
        if(quoteReview){
          const rules=policyOf(row.payload.settings);
          const entity=scope!=='execution:shopping'?null:requestReview
            ?approveRequest(item.entity,rules,actor,Date.now(),rejectRequest?reason:'')
            :needsQuoteReview(item.entity,rules)?approvePurchaseQuote(item.entity,actor,Date.now()):null;
          if(!entity){sendJson(response,403,{message:'این مورد در انتظار تأیید شما نیست'});return true;}
          const project=applyExecutionApproval(row.payload,item,entity);
          await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(project)]);
          await client.query('COMMIT');committed=true;sendJson(response,200,{entity});
          return true;
        }
        const actualScope=item.entity.type==='خرید'?'execution:shopping':'execution:today';
        const reviewers=item.entity.oddJobType?[String(item.entity.expenseApproverContactId||'')]:pendingExecutionApproverIds(item.entity);
        if(scope!==actualScope || !actor.contactId || !reviewers.includes(actor.contactId)){
          sendJson(response,403,{message:'این مورد در انتظار تأیید شما نیست'});return true;
        }
        if(rejecting && scope==='execution:today' && (!Number.isInteger(body.progress) || body.progress<0 || body.progress>=100 || !/^\d{4}\/\d{2}\/\d{2}$/.test(body.endDate||'') || body.endDate<tehranTodayJalali())){
          sendJson(response,400,{message:'درصد پیشرفت یا تاریخ پایان معتبر نیست'});return true;
        }
        const at=Date.now();
        const entity=rejecting
          ? rejectExecutionEntity(item.entity,item.kind,reason,actor,at,{progress:body.progress,endDate:body.endDate})
          : approveExecutionEntity(item.entity,item.kind,actor,at);
        if(!rejecting && entity.completed)entity.progress=100;
        const project=applyExecutionApproval(row.payload,item,entity);
        await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(project)]);
        await client.query('COMMIT');committed=true;sendJson(response,200,{entity});
        return true;
      }
      routeFinance(row.payload);
      const stored=(row.payload[collection]||[]).find(c=>String(c.id)===contractId && (addendum || !c.trashed));
      const contract=statement?restoreRejectedStatement(stored):stored;
      const paidStatementAction=['request_statement_correction','approve_statement_correction','reject_statement_correction','void_statement_payment'].includes(body.action);
      const editingPayment=body.action==='edit_payment';
      const listingSources=body.action==='payment_sources';
      const paymentAction=listingSources||editingPayment||body.action==='record_payment';
      const financeAction=paymentAction||paidStatementAction || ['approve_finance','reject_finance','revoke_finance'].includes(body.action);
      const reviewAction=statement?['approve_statement','reject_statement'].includes(body.action):addendum ? ['approve_addendum','reject_addendum','revoke_addendum'].includes(body.action) : ['approve_contract','reject_contract'].includes(body.action);
      const permissions=row.permissions||{};
      const financeModule=Object.hasOwn(permissions.modules||permissions,'accounting-contracts')?'accounting-contracts':'accounting';
      const deleteAddendum=addendum && body.action==='delete_addendum';
      const deleteStatement=statement && body.action==='delete_statement';
      const allowed=canAccessFiles(row,accountId,true,financeAction?financeModule:'contracts');
      if(!allowed){sendJson(response,403,{message:'اجازه تغییر قرارداد را ندارید'});return true;}
      const owner=String(row.owner_account_id)===String(accountId);
      if((deleteAddendum || deleteStatement) && !canDeleteContractAddenda({role:owner?'owner':'member',permissions})){
        sendJson(response,403,{message:'برای حذف سند دسترسی کامل قراردادها لازم است'});return true;
      }
      const saveDraft=(addendum && body.action==='save_addendum') || (statement && body.action==='save_statement');
      const statementParent=statement && (row.payload.contracts||[]).find(record=>!record.trashed && String(record.id)===String(contract?.contractId ?? body.contractId));
      if(statement && (!statementParent || (contract && !contract.statementType) || (!paymentAction && !paidStatementAction && !['save_statement','submit_advance','withdraw_advance','withdraw_statement','delete_statement','approve_statement','reject_statement','save_signed','send_finance','approve_finance','reject_finance','revoke_finance','withdraw_finance','record_payment','reopen_signed_contract'].includes(body.action)))){sendJson(response,400,{message:'قرارداد یا عملیات صورت‌وضعیت نامعتبر است'});return true;}
      if(!statement && (paidStatementAction || paymentAction)){sendJson(response,400,{message:'عملیات نامعتبر است'});return true;}
      if(contract?.trashed || (!contract && !saveDraft)){sendJson(response,404,{message:'قرارداد پیدا نشد'});return true;}
      if(financeAction){
        const mainId=statement?statementParent.id:addendum?contract.parentContractId:contract.id;
        const contactId=assistant?assistantContact?.id:memberContact||actor.contactId;
        if(!canManageContractFinance(row.payload,mainId,{owner:owner&&!assistant,contactId,writable:allowed})){
          sendJson(response,403,{message:'فقط مالک پروژه یا مسئول مالی قرارداد مجاز به این عملیات است'});return true;
        }
        actor.contactId=String(contactId||'');
      }
      if(Number(body.version)!==Number(contract?.handoffVersion||0) || Number(body.updatedAt)!==Number(contract?.updatedAt||0)){
        sendJson(response,409,{message:'قرارداد تغییر کرده است؛ صفحه را به‌روز کنید'});return true;
      }
      let sources;
      if(listingSources || body.action==='record_payment'){
        const settings=await client.query('SELECT payload FROM project_financial_settings WHERE project_id=$1',[projectId]);
        sources=paymentSources(settings.rows[0]?.payload,row.payload.contacts);
        if(listingSources){
          sendJson(response,200,{sources});return true;
        }
      }
      const parent=statement?statementParent:addendum?parentContractOf(row.payload,contract||body):contract;
      const reopen=kind==='contracts' && body.action==='reopen_contract';
      if(parent?.closedAt && !reopen && !(editingPayment && body.amount===undefined && body.paymentDate===undefined)){
        sendJson(response,409,{message:'ابتدا قرارداد را از بایگانی خارج کنید'});return true;
      }
      if(statement && ['send_finance','approve_finance'].includes(body.action) &&
        !currentStatementBasis(row.payload,statementParent,contract)){
        sendJson(response,409,{message:'مبنای صورت‌وضعیت تغییر کرده است. کارکرد و حسن انجام کار را دوباره بررسی کنید'});return true;
      }
      let destination=contract?.paymentDestination;
      if(statement && body.action==='send_finance' && (contract.netAmount??contract.approvedAmount??contract.stageAmount)>0){
        if(!destination && body.paymentDestination)destination=resolveDestination(row.payload,statementParent,body.paymentDestination);
        if(!destination){
          sendJson(response,400,{message:'برای ارسال به مالی، حساب مقصد معتبر پیمانکار را انتخاب کنید'});return true;
        }
      }
      if(statement && ['send_finance','approve_finance'].includes(body.action) &&
        Number(contract.onAccountDeduction||0)>contractOnAccountBalance(row.payload,statementParent.id,contract.id).available){
        sendJson(response,409,{message:'مانده علی‌الحساب برای کسر این صورت‌وضعیت کافی نیست'});return true;
      }
      let files=[];
      if(!statement && !addendum && ['save_signed','withdraw_finance','reopen_signed_contract','revoke_finance'].includes(body.action) && hasPaidContractDocument(row.payload,contract)){
        sendJson(response,409,{message:'قرارداد دارای سند پرداخت‌شده است'});return true;
      }
      if(body.action==='save_signed'){
        if(!storage){sendJson(response,503,{message:'فضای ذخیره‌سازی آماده نیست'});return true;}
        if(!Array.isArray(body.files) || body.files.length>30){sendJson(response,400,{message:'حداکثر ۳۰ صفحه انتخاب کنید'});return true;}
        for(const ref of body.files){
          if(ref?.projectId!==projectId || ref.category!=='contracts' || ref.recordId!==contractId || !/^[a-zA-Z0-9-]+$/.test(ref.id||'')){
            sendJson(response,400,{message:'فایل متعلق به این قرارداد نیست'});return true;
          }
          try{files.push(await storage.metadata(projectId+'/contracts/'+contractId+'/'+ref.id));}
          catch(error){if(error.code!=='ENOENT')throw error;sendJson(response,400,{message:'فایل پیدا نشد؛ دوباره بارگذاری کنید'});return true;}
        }
      }
      const activity=(row.payload.activityTemplates||[]).find(a=>String(a.id)===String(contract?.activityId));
      let transition;
      if(addendum && ['withdraw_finance','revoke_finance'].includes(body.action) &&
        (row.payload.contractStatusReports||[]).some(item=>String(item.addendumId||'')===String(contract.id) && Number(item.paidAmount)>0)){
        sendJson(response,409,{message:'این الحاقیه سند پرداخت‌شده دارد'});return true;
      }
      if(kind==='contracts' && (body.action==='close_contract' || reopen)){
        const message=reopen?(contract.closedAt?'':'قرارداد در بایگانی نیست'):closureBlocker(row.payload,contract);
        if(message){sendJson(response,409,{message});return true;}
        const at=Date.now();
        transition={ok:true,contract:{...contract,closedAt:reopen?null:at,closedBy:reopen?null:actor,
          updatedAt:at,handoffVersion:Number(contract.handoffVersion||0)+1,
          approvalHistory:[...(contract.approvalHistory||[]),{action:body.action,actor,at}]}};
      }else if(saveDraft && contract && owner && !assistant){
        if(!parent){sendJson(response,409,{message:'قرارداد اصلی پیدا نشد'});return true;}
        transition=reviseDocument(row.payload,contract,parent,body,actor);
      }else if(deleteStatement){
        if(!canDeleteContractDocument(contract,{owner:owner && !assistant})){
          sendJson(response,409,{message:deletionBlockReason(contract)});return true;
        }
        const at=Date.now();
        transition={ok:true,contract:{...contract,trashed:true,deletedAt:at,deletedBy:actor.id,updatedAt:at,
          approvalHistory:[...(contract.approvalHistory||[]),{action:'delete_statement',actor,at}]}};
      }else if(deleteAddendum){
        if((row.payload.contractStatusReports||[]).some(item=>!item.trashed && String(item.addendumId)===contractId)){
          sendJson(response,409,{message:'ابتدا سند وابسته به الحاقیه را تعیین تکلیف کنید'});return true;
        }
        if(!canDeleteAddendumRecord(contract,{owner:owner && !assistant})){
          sendJson(response,409,{message:deletionBlockReason(contract)});return true;
        }
        const at=Date.now();
        transition={ok:true,contract:{...contract,trashed:true,deletedAt:at,deletedBy:actor.id,updatedAt:at,
          approvalHistory:[...(contract.approvalHistory||[]),{action:'delete_addendum',actor,at}]}};
      }else if(statement && saveDraft) transition=saveStatement(row.payload,statementParent,contract,contractId,body,actor,Date.now());
      else if(statement && ['submit_advance','withdraw_advance'].includes(body.action)){
        const approvers=contractApproverIds(statementParent);
        const revisedAdvance=owner && !assistant && contract.isDraft && !contract.accountingStatus &&
          contract.approvalHistory?.at(-1)?.action==='edit_document';
        const canSubmit=(canEditAdvanceRequest(contract) || revisedAdvance) && approvers.length && statementParent.accountingStatus==='accepted';
        const rowBalance=contractAdvanceRows(row.payload,statementParent,contract.id).find(item=>item.key===contract.advanceRow?.key);
        if(contract.statementType!=='advance' || (body.action==='submit_advance' && (!canSubmit || (contract.advanceRow && (!rowBalance || contract.statementAmount>rowBalance.balance))))){
          sendJson(response,409,{message:'پیش‌پرداخت در وضعیت فعلی قابل ارسال برای تأیید نیست'});return true;
        }
        if(body.action==='withdraw_advance' && !canWithdrawAdvanceRequest(contract)){
          sendJson(response,409,{message:'پیش‌پرداخت در وضعیت فعلی قابل پس گرفتن نیست'});return true;
        }
        transition=body.action==='submit_advance'
          ? transitionContractApproval({...contract,status:'final',isDraft:false,approvalStatus:null},'submit',actor,{approverIds:approvers})
          : transitionContractApproval(contract,'withdraw_submission',actor,{reason:body.reason,allowAdvanceWithdrawal:true});
      }
      else if(statement && body.action==='withdraw_statement'){
        if(contract.statementType==='advance' || Number(contract.paidAmount)>0){
          sendJson(response,409,{message:'صورت‌وضعیت در این مرحله قابل پس گرفتن نیست'});return true;
        }
        transition=transitionContractApproval(contract,'withdraw_submission',actor,{reason:body.reason,allowStatementWithdrawal:true});
      }
      else if(paidStatementAction)transition=changePaidStatement(row.payload,statementParent,contract,body,actor,Date.now());
      else if(statement && paymentAction){
        if(contract.pendingStatementCorrection && (!editingPayment || body.amount!==undefined || body.paymentDate!==undefined)){sendJson(response,409,{message:'ابتدا درخواست اصلاح را تعیین تکلیف کنید'});return true;}
        if(statementParent.accountingStatus!=='accepted' && statementParent.approvalHistory?.some(event=>event.action==='edit_contract')){
          sendJson(response,409,{message:'قرارداد ویرایش شده است؛ ابتدا تأیید مالی قرارداد را تکمیل کنید'});return true;
        }
        const batch=!editingPayment && body.payments!==undefined;
        const items=batch?body.payments:[body];
        if(!Array.isArray(items)||!items.length||items.some(item=>!item||typeof item!=='object')){
          sendJson(response,400,{message:'واریزی نامعتبر است'});return true;
        }
        let next=contract;
        const today=tehranTodayJalali();
        const limit=editingPayment?0:paymentLimit(row.payload,statementParent,contract);
        let total=0;
        for(const item of items){
          if(batch || item.paymentDate!==undefined){
            const date=item.paymentDate;
            if(typeof date!=='string'||!/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(date)||
              date>today || Number(date.slice(-2))>jalaliMonthLength(Number(date.slice(0,4)),Number(date.slice(5,7)))){
              sendJson(response,400,{message:'تاریخ واریز معتبر نیست'});return true;
            }
          }
          let source;
          if(!editingPayment){
            source=sourceSnapshot(sources,item.source);
            if(!source && (sources.accounts.length || item.source!==undefined)){
              sendJson(response,400,{message:'مبدأ پرداخت معتبر نیست. حساب، کارت و تنخواه‌دار را دوباره بررسی کنید.'});return true;
            }
            if(!Number.isSafeInteger(item.amount)||item.amount<=0){
              sendJson(response,400,{message:'مبلغ واریز معتبر نیست'});return true;
            }
            total+=item.amount;
            if(total>limit){
              sendJson(response,409,{message:'مبلغ بیشتر از مانده واقعی قابل پرداخت است'});return true;
            }
          }
          const receipts=[];
          if(item.receipts!==undefined){
            if(!Array.isArray(item.receipts) || item.receipts.length>1){
              sendJson(response,400,{message:'فیش‌های پرداخت نامعتبرند'});return true;
            }
            for(const id of new Set(item.receipts)){
              if(!storage || typeof id!=='string' || !/^[a-zA-Z0-9-]+$/.test(id) || next.payments?.some(payment=>payment.receipts?.some(file=>file.id===id))){
                sendJson(response,400,{message:'فیش پرداخت نامعتبر است'});return true;
              }
              let file;
              try{file=await storage.metadata(projectId+'/advance-receipts/'+contractId+'/'+id);}
              catch(error){if(error.code!=='ENOENT')throw error;}
              if(!file || file.id!==id || file.category!=='advance-receipts' || file.projectId!==projectId || file.recordId!==contractId || String(file.uploadedBy)!==String(accountId)){
                sendJson(response,400,{message:'فیش پرداخت معتبر پیدا نشد'});return true;
              }
              receipts.push(file);
            }
          }
          transition=editingPayment
            ? editStatementPayment(row.payload,statementParent,next,body,actor,Date.now(),item.receipts===undefined?undefined:receipts)
            : recordStatementPayment(next,item.amount,actor,Date.now(),receipts,item.paymentDate||today,source);
          if(!transition.ok)break;
          next=transition.contract;
        }
      }
      else if(saveDraft) transition=saveAddendumDraft(row.payload,contract,body,actor,contractId,Date.now());
      else if(!addendum && !statement && body.action==='correct_paid_contract'){
        if(!owner || !hasPaidContractDocument(row.payload,contract)){
          sendJson(response,403,{message:'اصلاح این قرارداد تنها برای مالک و پس از ثبت پرداخت فعال است'});return true;
        }
        const title=typeof body.title==='string'?body.title.trim():'';
        const reason=typeof body.reason==='string'?body.reason.trim():'';
        if(!title || title.length>250 || reason.length<5 || reason.length>2000){
          sendJson(response,400,{message:'عنوان معتبر و دلیل اصلاح را وارد کنید'});return true;
        }
        const at=Date.now();
        const event={action:'correct_paid_contract',at,actor,reason,previousTitle:contract.title,title};
        transition={ok:true,contract:{...contract,title,updatedAt:at,
          handoffVersion:Number(contract.handoffVersion||0)+1,approvalHistory:[...(contract.approvalHistory||[]),event]}};
      }
      else if(!addendum && !statement && ['edit_contract_review','edit_contract'].includes(body.action)){
        if(hasPaidContractDocument(row.payload,contract)){sendJson(response,409,{message:'این قرارداد سند پرداخت‌شده دارد و قابل ویرایش نیست'});return true;}
        transition=body.action==='edit_contract'
          ? reviseContract(row.payload,contract,body.changes,body.reason,actor)
          : saveContractReviewEdit(contract,actor,body.changes);
        if(transition.ok && transition.contract!==contract){
          const revised=transition.contract;
          const references=[['employerId','contacts'],['contractorId','contacts'],['activityId','activityTemplates'],['templateId','contractTemplates']];
          if(references.some(([key,collection])=>revised[key] && revised[key]!==contract[key] &&
            !(row.payload[collection]||[]).some(record=>!record.trashed && String(record.id)===String(revised[key])))){
            sendJson(response,400,{message:'یکی از موارد انتخاب‌شده در این پروژه معتبر نیست'});return true;
          }
          if(revised.employerId && revised.employerId===revised.contractorId){
            sendJson(response,400,{message:'کارفرما و پیمانکار نمی‌توانند یک مخاطب باشند'});return true;
          }
          syncContractPartyData(revised,row.payload);
        }
      }
      else if(reviewAction){
        transition=transitionContractApproval(contract,body.action.split('_')[0],actor,{reason:body.reason,allowRejectApproved:body.action==='reject_contract' || (statement && contract.statementType==='advance' && body.action==='reject_statement')});
        if(transition.ok && body.action==='revoke_addendum')Object.assign(transition.contract,{isDraft:true,status:'draft'});
      }else if(addendum && body.action==='submit_addendum'){
        transition=transitionContractApproval(contract,'submit',actor,{approverIds:contract.contractApproverContactIds});
      }else if(addendum && ['cancel_completion','withdraw_submission'].includes(body.action)){
        transition=transitionContractApproval(contract,body.action,actor,{reason:body.reason});
      }else{
        let source=contract;
        if(body.action==='send_finance'){
          if(statement && contract.statementType==='advance'){
            const reviewers=contractApproverIds(statementParent);
            const rowBalance=contractAdvanceRows(row.payload,statementParent,contract.id).find(item=>item.key===contract.advanceRow?.key);
            if(statementParent.accountingStatus!=='accepted' ||
              (reviewers.length && (!hasAdvanceSubmission(contract) || contract.status!=='final' || contract.approvalStatus!=='approved' || !reviewers.every(id=>contract.approvedContactIds?.includes(id)))) ||
              (contract.advanceRow && (!rowBalance || contract.statementAmount>rowBalance.balance))){
              sendJson(response,409,{message:'شرایط ارسال پیش‌پرداخت به مالی تکمیل نشده است'});return true;
            }
            source={...contract,status:'final',isDraft:false,approvalStatus:'approved'};
          }
          if(statement && destination)source={...source,paymentDestination:destination};
          if(statement && contract.advanceDeduction>availableContractAdvance(row.payload,statementParent.id,contract.id)){
            sendJson(response,409,{message:'مانده پیش‌پرداخت برای کسر این صورت‌وضعیت کافی نیست'});return true;
          }
          if(addendum){
            const parent=parentContractOf(row.payload,contract);
            if(!parent){sendJson(response,409,{message:'قرارداد اصلی پیدا نشد'});return true;}
            const previousParent=!isContractSigned(contract) && canReuseReturnedSignature(contract)
              ? contract.accountingPackage.contract.parentDocument : null;
            const parentDocument=previousParent || parent.accountingPackage?.contract || syncContractPartyData({...parent},row.payload);
            const {accountingPackage,approvalHistory,financeHistory,...frozen}=parentDocument;
            const parentActivity=(row.payload.activityTemplates||[]).find(a=>String(a.id)===String(parent.activityId));
            source={...contract,parentDocument:{...frozen,documentActivityName:frozen.documentActivityName || parentActivity?.name || ''}};
          }else if(!statement) source=syncContractPartyData({...contract},row.payload);
        }
        transition=transitionContractHandoff(source,body.action,actor,{files,reason:body.reason,allowFinanceReviewerReturn:body.action==='revoke_finance',projectName:row.payload.name||row.payload.title||'',activityName:activity?.name||activity?.title||''});
      }
      if(!transition.ok){sendJson(response,400,{message:transition.message});return true;}
      if(deleteStatement || (contract?.accountingStatus==='accepted' && transition.contract.accountingStatus!=='accepted')){
        const dependent=statement
          ? contract.statementType!=='advance' && hasDependentStatement(row.payload,contract)
          : (row.payload.contractStatusReports||[]).some(item=>!item.trashed &&
            (addendum?item.addendumId===contract.id:item.contractId===contract.id) &&
            (item.accountingStatus==='accepted' || item.accountingStatus==='sent'));
        if(dependent){
          sendJson(response,409,{message:'ابتدا سند وابسته را تعیین تکلیف کنید'});return true;
        }
      }
      if(statement && contract?.statementType==='retention-release' &&
        ['send_finance','approve_finance','record_payment'].includes(body.action)){
        const account={...statementParent,statementAddendumId:contract.addendumId||null};
        const balance=retentionLedger(row.payload,account,contract.id);
        const completed=contract.completion;
        const valid=completed
          ? (body.action==='record_payment'||completionMatches(completionSettlement(row.payload,account,contract.id),completed)) &&
            contract.netAmount===completed.due && contract.stageAmount===completed.total
          : contract.netAmount<=balance.available;
        if(!(contract.netAmount>0) || !valid){
          sendJson(response,409,{message:'مانده حسن انجام کار برای این آزادسازی کافی نیست'});return true;
        }
      }
      if(addendum || statement || reviewAction) transition.contract.handoffVersion=Number(contract?.handoffVersion||0)+1;
      row.payload[collection]=contract ? row.payload[collection].map(c=>String(c.id)===contractId?transition.contract:c)
        : [...(row.payload[collection]||[]),transition.contract];
      routeFinance(row.payload);
      await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(row.payload)]);
      await client.query('COMMIT');committed=true;sendJson(response,200,{contract:row.payload[collection].find(c=>String(c.id)===contractId)});
    }finally{if(!committed)await client.query('ROLLBACK');client.release();}
    return true;
  };
}
