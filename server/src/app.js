import {canReadWarehouse,canSetWarehouse} from './warehouseAccess.js';
import {warehouseRequests} from '../../src/domain/wbs/warehouseRequests.js';
import {collectShoppingItems} from '../../src/domain/wbs/shoppingDomain.js';
import {routeFinance,createFinanceReviewHandler} from './contractRouting.js';
import {canChangeCatalog} from '../../src/domain/wbs/purchaseCatalog.js';
import {purchaseParties,purchaseReviews,reasonsForPurchase} from '../../src/domain/wbs/purchaseHold.js';
import {flattenProjectTasks,validTaskLinks,contractLinks,canEditTaskLinks,taskEstimateChanged} from '../../src/domain/wbs/taskLinks.js';
import {policyOf,purchaseIssue,validRules} from '../../src/domain/wbs/purchasePolicy.js';
import {purchaseOrderApprovalRequired,validatePurchaseOrder} from '../../src/domain/wbs/purchaseOrder.js';
import {validExecutionDay} from '../../src/domain/wbs/todayApi.js';
import {baselineCostWorks,baselineVersions} from '../../src/domain/wbs/baseline.js';
import { stageModeOf } from '../../src/domain/wbs/branchingPolicy.js';
import {breaksActiveWorkContract,canDeleteContact,canDeleteActivity} from '../../src/domain/deleteGuard.js';
import {isDeepStrictEqual} from 'node:util';
import {executionApproverIds,pendingExecutionApproverIds,executionFollowUpIds} from '../../src/domain/wbs/workTaskModel.js';
import {catalogRequest} from './catalog.js';
import {acceptedMembership} from './acceptedMembership.js';
import {findInTree} from '../../src/domain/wbs/normalize.js';
import {stageGanttColor} from '../../src/domain/wbs/stageGanttColors.js';
import {configuredContractReviewers, contractRevisionContent, routeCompletedContract} from '../../src/domain/contractApproval.js';
import {createContractHandoffHandler} from './contractHandoff.js';
import {preserveContractHandoff} from '../../src/domain/contractHandoff.js';
import {assignContractNumbers} from './contractNumbering.js';
import {readJson, route, sendJson} from './http.js';
import {authenticate, bearerToken, assistantProjectIdentity, readAssistantProjectMembership} from './auth.js';
import {createHash, randomBytes, randomInt, randomUUID} from 'node:crypto';
import {constantTimeEqual, hashToken} from './auth.js';
import {normalizeAccountNotebook, readAccountNotebook, saveAccountNotebook} from './accountNotebook.js';
import {createFileUploadHandler} from './fileUploads.js';
import {createProjectAssistantHandler, planningRows} from './projectAssistant.js';
import {createProjectFinancialSettingsHandler} from './projectFinancialSettings.js';
import {DAILY_EXECUTION_LABELS, INACTIVE_REASONS, START_DELAY_REASONS, tehranTodayJalali} from '../../src/domain/wbs/todayDomain.js';

const SCOPE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const IRAN_PHONE_PATTERN = /^09\d{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const OTP_LIFETIME_SECONDS = 180;
export const INVITATION_LIFETIME_DAYS = 7;
export const INVITATION_RESEND_COOLDOWN_SECONDS = 300;

export function invitationResendRetryAfter(sentAt, now=Date.now()){
  if(!sentAt) return 0;
  const elapsed=Math.floor((now-new Date(sentAt).getTime())/1000);
  if(!Number.isFinite(elapsed)) return 0;
  return Math.max(0,INVITATION_RESEND_COOLDOWN_SECONDS-elapsed);
}

export function normalizeIranPhone(value){
  const phone = String(value || '');
  return IRAN_PHONE_PATTERN.test(phone) ? phone : null;
}

function createOtpCode(){ return String(randomInt(100000, 1000000)); }
function hashOtp(phone, code, secret){
  return createHash('sha256').update(`${secret}:otp:${phone}:${code}`).digest('hex');
}

function snapshotScope(pathname){
  const match = /^\/api\/v1\/snapshots\/([^/]+)$/.exec(pathname);
  if(!match) return null;
  const scope = decodeURIComponent(match[1]);
  return !scope.startsWith('goods.') && SCOPE_PATTERN.test(scope) ? scope : null;
}

function requestIp(request){
  const forwarded = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || request.socket?.remoteAddress || null;
}

export function normalizeEmail(value){
  const email=String(value || '').trim().toLowerCase();
  return email && EMAIL_PATTERN.test(email) && email.length <= 254 ? email : (email ? null : '');
}

function invitationRoute(pathname){
  const create=/^\/api\/v1\/projects\/([^/]+)\/invitations$/.exec(pathname);
  if(create) return {action:'create',projectId:decodeURIComponent(create[1])};
  const resend=/^\/api\/v1\/projects\/([^/]+)\/invitations\/([^/]+)\/resend$/.exec(pathname);
  if(resend) return {action:'resend',projectId:decodeURIComponent(resend[1]),invitationId:decodeURIComponent(resend[2])};
  const cancel=/^\/api\/v1\/projects\/([^/]+)\/invitations\/([^/]+)$/.exec(pathname);
  if(cancel) return {action:'cancel',projectId:decodeURIComponent(cancel[1]),invitationId:decodeURIComponent(cancel[2])};
  return null;
}

function accountInvitationRoute(pathname){
  if(pathname==='/api/v1/invitations') return {action:'list'};
  const accept=/^\/api\/v1\/invitations\/([^/]+)\/accept$/.exec(pathname);
  return accept?{action:'accept',invitationId:decodeURIComponent(accept[1])}:null;
}

function memberRoute(pathname){
  const collection=/^\/api\/v1\/projects\/([^/]+)\/members$/.exec(pathname);
  if(collection) return {projectId:decodeURIComponent(collection[1]),mobile:null};
  const item=/^\/api\/v1\/projects\/([^/]+)\/members\/([^/]+)$/.exec(pathname);
  return item?{projectId:decodeURIComponent(item[1]),mobile:decodeURIComponent(item[2])}:null;
}

function invitationAccess(permissions){
  const values=Object.values(permissions || {});
  return {view:true,edit:values.some(value=>['edit','create','full'].includes(value)),modules:permissions || {}};
}

function modulePermissions(permissions){
  const modules=permissions?.modules;
  if(modules && typeof modules==='object' && !Array.isArray(modules)) return modules;
  const flatLevels=Object.values(permissions||{});
  return flatLevels.some(value=>['none','view','edit','create','full'].includes(value)) ? permissions : null;
}

export function canWriteProjectTasks(permissions){
  const modules=modulePermissions(permissions);
  if(!modules) return permissions?.edit===true;
  return Object.entries(modules).some(([key,level])=>
    (key.startsWith('planning:')||key.startsWith('execution:')) && ['edit','create','full'].includes(level));
}

export function canDeleteProjectTasks(permissions){
  const modules=modulePermissions(permissions);
  if(!modules) return permissions?.delete===true;
  return ['planning:tree','planning:timeline','planning:costline'].some(key=>modules[key]==='full');
}

export function canWriteProjectCostline(permissions){
  const modules=modulePermissions(permissions);
  if(!modules) return permissions?.edit===true;
  return ['edit','create','full'].includes(modules['planning:costline']);
}

export function canMutateSharedProject(permissions){
  return permissions?.edit===true || canWriteProjectTasks(permissions)
    || ['contracts','people','activities'].some(key=>['edit','create','full'].includes(modulePermissions(permissions)?.[key]));
}

function mergeTaskCollection(currentItems=[],incomingItems=[],allowDelete=false,allowOrder=false,allowBaseline=false,allowStageColor=false){
  const incomingById=new Map(incomingItems.filter(Boolean).map(item=>[String(item.id),item]));
  const merged=currentItems.filter(Boolean).map(current=>{
    const incoming=incomingById.get(String(current.id));
    if(!incoming) return allowDelete?null:current;
    incomingById.delete(String(current.id));
    if(incoming.trashed && !allowDelete) return current;
    return {
      ...current,
      ...incoming,
      ...(Object.hasOwn(incoming,'ganttColor') && {ganttColor:allowStageColor
        ? stageGanttColor(incoming.ganttColor) : current.ganttColor}),
      ...(!allowOrder && Object.hasOwn(incoming,'sortOrder') && {sortOrder:current.sortOrder}),
      ...(!allowBaseline && (Object.hasOwn(incoming,'baselineStart') || Object.hasOwn(incoming,'baselineEnd'))
        && {baselineStart:current.baselineStart,baselineEnd:current.baselineEnd}),
      subtasks:mergeTaskCollection(current.subtasks,incoming.subtasks,allowDelete,allowOrder,allowBaseline),
      workTasks:mergeTaskCollection(current.workTasks,incoming.workTasks,allowDelete,allowOrder,allowBaseline),
    };
  }).filter(Boolean);
  const added=[...incomingById.values()].map(item=>{
    if(!Object.hasOwn(item,'ganttColor'))return item;
    const {ganttColor,...rest}=item;
    return allowStageColor?{...rest,ganttColor:stageGanttColor(ganttColor)}:rest;
  });
  const combined=[...merged,...added];
  if(!allowOrder)return combined;
  const existing=new Map(combined.map(item=>[String(item.id),item]));
  const ordered=[...new Set(incomingItems.filter(Boolean).map(item=>String(item.id)))]
    .filter(id=>existing.has(id) && !existing.get(id).trashed);
  const selected=new Set(ordered);
  let index=0;
  return combined.map(item=>selected.has(String(item.id))?existing.get(ordered[index++]):item);
}

function mergeMemberContracts(current,incoming,tasks,permissions,actor=null){
  const level=modulePermissions(permissions)?.contracts;
  if(level==='view' || level==='none') return current || [];
  const contractWrite=['edit','create','full'].includes(level);
  const taskWrite=canWriteProjectTasks(permissions);
  const linkedTasks=new Map();
  const walk=items=>(items || []).forEach(work=>{
    if(work.trashed)return;
    for(const task of work.workTasks || []){
      if(!task.trashed && task.hasContract) linkedTasks.set(`${work.id}:${task.id}`,task);
    }
    walk(work.subtasks);
  });
  walk(tasks);
  const records=new Map((current || []).map(c=>[String(c.id),c]));
  for(const candidate of incoming || []){
    if(!candidate?.id)continue;
    const previous=records.get(String(candidate.id));
    if(previous?.trashed)continue;
    const task=!Array.isArray(candidate.wbsLinks) && linkedTasks.get(`${candidate.projectItemId}:${candidate.workTaskId}`);
    if(!contractWrite && !(taskWrite && task))continue;
    if(!contractWrite && previous && (String(previous.projectItemId)!==String(candidate.projectItemId)
      || String(previous.workTaskId)!==String(candidate.workTaskId)))continue;
    const request=candidate.completionCancellation;
    const fresh=request && request.at!==previous?.completionCancellation?.at;
    if(fresh){
      const status=previous?.approvalStatus;
      const reviewers=task?.contractApproverContactIds ?? previous?.contractApproverContactIds ?? previous?.approvalContactIds ?? [];
      const signed=previous?.signedAt || previous?.sentToAccountingAt || previous?.signatureStatus==='signed' || ['sent','accepted'].includes(previous?.accountingStatus);
      const cancel=request.action==='cancel_completion' && previous?.status==='final' && status!=='pending' && (status!=='approved' || !reviewers.length);
      const withdraw=request.action==='withdraw_submission' && status==='pending' && previous?.submittedBy?.id===actor?.id;
      if(actor?.id && request.by===actor.id && Number(request.at)>=Number(previous?.updatedAt||0) && !signed && (cancel || withdraw) && String(request.reason||'').trim().length>=5){
        const at=Date.now();
        const record={...previous,status:'draft',isDraft:true,updatedAt:at,completedAt:null,completedBy:null,approvedContactIds:[],completionCancellation:{...request,reason:String(request.reason).trim()}};
        if(withdraw){record.approvalStatus='unapproved';record.approvalRejectionReason=record.completionCancellation.reason;record.revisionBaseline=candidate.revisionBaseline;}
        else if(status==='approved')record.approvalStatus=null;
        record.approvalHistory=[...(previous.approvalHistory||[]),{action:request.action,at,actor:{...actor},reason:record.completionCancellation.reason}];
        records.set(String(record.id),record);
      }
      continue;
    }
    if(['pending','approved'].includes(previous?.approvalStatus))continue;
    if(candidate.trashed && level!=='full')continue;
    if(previous && Number(candidate.updatedAt || 0)<Number(previous.updatedAt || 0))continue;
    const record={...previous,...candidate};
    // Content access does not grant approval or server-issued identity changes.
    for(const key of ['contractUid','contractNo','legacyContractNo','approvalStatus','approvalContactId',
      'approvalContactIds','approvedContactIds','approvalHistory','approvalRejectionReason',
      'submittedAt','submittedBy','reviewedAt','reviewedBy','revisionBaseline']){
      if(previous && Object.hasOwn(previous,key))record[key]=previous[key];
      else delete record[key];
    }
    if(previous?.approvalStatus==='unapproved' && previous.revisionBaseline==null && typeof candidate.revisionBaseline==='string')record.revisionBaseline=candidate.revisionBaseline;
    record.contractApproverContactIds=configuredContractReviewers(previous || {},task);
    const declaresCompletion=record.completionDeclarationId && record.completionDeclarationId!==previous?.completionDeclarationId;
    if(!declaresCompletion && task && record.status==='final' && !record.isDraft && !record.contractApproverContactIds.length){
      record.approvalStatus='approved';
      record.approvalContactIds=[];
      record.approvalContactId='';
      record.approvedContactIds=[];
      record.approvalRejectionReason='';
    }
    records.set(String(record.id),record);
  }
  return [...records.values()];
}

function mergeProjectTemplates(current=[],incoming=[]){
  const records=new Map(current.map(template=>[String(template.id),template]));
  for(const template of incoming){
    if(!template?.id)continue;
    const previous=records.get(String(template.id));
    if(previous && Number(template.updatedAt || 0)<=Number(previous.updatedAt || 0))continue;
    records.set(String(template.id),JSON.parse(JSON.stringify(template)));
  }
  return [...records.values()];
}

function mergeMemberCatalogue(current=[],incoming=[],level){
  const records=new Map(current.map(record=>[String(record.id),record]));
  for(const record of incoming){
    if(!record?.id) continue;
    const id=String(record.id);
    const previous=records.get(id);
    if(!previous && (level==='edit' || record.trashed)) continue;
    if(previous && (Boolean(previous.trashed)!==Boolean(record.trashed) && level!=='full')) continue;
    if(previous && Number(record.updatedAt || 0)<=Number(previous.updatedAt || 0)) continue;
    records.set(id,record);
  }
  return [...records.values()];
}

export function mergeStandaloneWorks(current,incoming,permissions,mergedTasks=incoming?.tasks){
  const modules=modulePermissions(permissions);
  const level=modules ? modules['execution:today'] : permissions?.edit?'full':'none';
  const prior=current?.standaloneWorks||[];
  const shopping=modules?modules['execution:shopping']:level;
  const rows=Array.isArray(incoming?.standaloneWorks)?incoming.standaloneWorks:[];
  const byId=new Map(prior.map(row=>[row.id,row]));
  let result=prior;
  for(const [purchase,access] of [[false,level],[true,shopping]]){
    if(!['edit','create','full'].includes(access))continue;
    result=mergeMemberCatalogue(result,rows.filter(row=>{
      if(!row || (row.type==='خرید')!==purchase)return false;
      const previous=byId.get(row.id);
      if(previous && (previous.type==='خرید')!==purchase)return false;
      if(purchase && previous && Boolean(row.fromOddJobs)!==Boolean(previous.fromOddJobs))return false;
      if(purchase && row.fromOddJobs && !previous && !['edit','create','full'].includes(level))return false;
      return true;
    }),access);
  }
  // Omission alone is never deletion. Only consume a matching source after
  // its promoted task has made it into the merged project tree.
  if(!result.length || !Array.isArray(mergedTasks))return result;
  const promoted=new Map();
  function visit(nodes){
    for(const node of nodes||[]){
      if(!node || node.trashed)continue;
      for(const task of node.workTasks||[]){
        if(task && !task.trashed && task.type!=='خرید' && task.id && task.promotedFromOddJob===task.id)
          promoted.set(task.id,task);
      }
      visit(node.subtasks);
    }
  }
  visit(mergedTasks);
  if(!promoted.size)return result;
  const existing=taskIds(current?.tasks);
  return result.filter(row=>{
    if(!row.oddJobType || row.type==='خرید' || !promoted.has(row.id))return true;
    if(existing.has(row.id))return false;
    if(level!=='full' || (modules && !['planning:tree','planning:timeline'].every(key=>['create','edit','full'].includes(modules[key]))))
      throw Object.assign(new Error('forbidden_odd_job_promotion'),{statusCode:403});
    if(row.trashed || row.updatedAt!==promoted.get(row.id).oddJobRevision)
      throw Object.assign(new Error('odd_job_changed'),{statusCode:409});
    return false;
  });
}

export function mergeSharedProjectPayload(current,incoming,permissions,actor=null){
  const modules=modulePermissions(permissions);
  if(!modules) return Array.isArray(current?.standaloneWorks)||Array.isArray(incoming?.standaloneWorks)
    ? {...incoming,standaloneWorks:mergeStandaloneWorks(current,incoming,permissions)} : incoming;
  const costline = canWriteProjectCostline(permissions);
  const allowBaseline = ['edit','create','full'].includes(modules['planning:timeline']);
  const allowPlanningEdits=allowBaseline || ['edit','create','full'].includes(modules['planning:tree']);
  const tasks=mergeTaskCollection(
    Array.isArray(current?.tasks)?current.tasks:[],
    Array.isArray(incoming?.tasks)?incoming.tasks:[],
    canDeleteProjectTasks(permissions),
    allowPlanningEdits,
    allowBaseline,
    allowPlanningEdits,
  );
  const validOrderIds = allowBaseline && Array.isArray(incoming?.ganttSavedOrder) ? taskIds(tasks) : null;
  return {
    ...current,
    ...(allowBaseline && incoming?.baselineSetAt
      ? {baselineFinish:incoming.baselineFinish,baselineSetAt:incoming.baselineSetAt,
        ...(Array.isArray(incoming.baselineVersions)?{baselineVersions:incoming.baselineVersions,activeBaselineNumber:incoming.activeBaselineNumber}:{})} : {}),
    ...(validOrderIds ? {ganttSavedOrder:[...new Set(incoming.ganttSavedOrder.filter(id => typeof id === 'string' && validOrderIds.has(id)))]} : {}),
    tasks,
    ...(Array.isArray(current?.standaloneWorks)||Array.isArray(incoming?.standaloneWorks)?{standaloneWorks:mergeStandaloneWorks(current,incoming,permissions,tasks)}:{}),
    ...Object.fromEntries([['contacts','people'],['activityTemplates','activities']]
      .filter(([,module])=>['edit','create','full'].includes(modules[module]))
      .map(([field,module])=>[field,mergeMemberCatalogue(current?.[field],incoming?.[field],modules[module])])),
    contracts:mergeMemberContracts(current?.contracts,incoming?.contracts,tasks,permissions,actor),
    contractTemplates:!['view','none'].includes(modules.contracts) && canMutateSharedProject(permissions)
      ? mergeProjectTemplates(current?.contractTemplates,incoming?.contractTemplates)
      : current?.contractTemplates || [],
    ...(costline ? {
      fundingReceipts:Array.isArray(incoming?.fundingReceipts)?incoming.fundingReceipts:[],
      fundingAllocations:Array.isArray(incoming?.fundingAllocations)?incoming.fundingAllocations:[],
      fundingLedgerVersion:Number(incoming?.fundingLedgerVersion)||0,
    } : {}),
  };
}

function taskIds(tasks){
  const ids=new Set();
  const visit=(items=[])=>items.forEach(item=>{
    if(!item||item.trashed) return;
    if(item.id!=null) ids.add(String(item.id));
    visit(item.subtasks||[]);
    visit(item.workTasks||[]);
  });
  visit(Array.isArray(tasks)?tasks:[]);
  return ids;
}

export function preservePurchaseQuoteApprovals(current, incoming){
  const rules=policyOf(incoming.settings);
  const saved=new Map();
  function index(items, parent=''){
    for(const item of items||[]){
      if(!item)continue;
      const key=parent+'/'+item.id;
      saved.set(key,item);
      index(item.subtasks,key+'/subtasks');
      index(item.workTasks,key+'/workTasks');
    }
  }
  function protect(items,parent=''){
    return items.map(item=>{
      if(!item)return item;
      const key=parent+'/'+item.id;
      const prior=saved.get(key);
      const {purchaseQuoteApproval,purchaseRequestApproval,...protectedItem}=item;
      if(prior?.purchaseRequestApproval)protectedItem.purchaseRequestApproval=prior.purchaseRequestApproval;
      if(prior?.purchaseQuoteApproval)protectedItem.purchaseQuoteApproval=prior.purchaseQuoteApproval;
      if(!item.trashed && item.type==='خرید' && (item.purchaseRecord || incoming.settings?.purchaseRules)){
        const final=item.completed || item.completionState==='pending_approval' || item.completionState==='approved';
        const changed=['purchaseRecord','purchaseItems','purchaseOrder','purchaseQuote','executionApproverContactIds',
          'purchaseFinanceApproval','hasPreInvoice','completionState','completed'].some(k=>!isDeepStrictEqual(prior?.[k],item[k]));
        if(changed){
          const issue=purchaseIssue(protectedItem,rules,final,incoming.id) || validatePurchaseOrder(item,incoming.id,item.id);
          if(issue)throw Object.assign(new Error(issue),{statusCode:409});
          if(final && rules.review==='required' && !prior?.completed && (item.completed || item.completionState==='approved'))
            throw Object.assign(new Error('تأیید خرید از صندوق تأیید انجام می‌شود'),{statusCode:403});
        }
      }
      if(!item.trashed && purchaseOrderApprovalRequired(protectedItem,prior,rules)){
        const error=new Error('پیش‌فاکتور باید قبل از ثبت سفارش تأیید شود');
        error.statusCode=409;
        throw error;
      }
      for(const field of ['subtasks','workTasks']){
        if(Array.isArray(item[field]))protectedItem[field]=protect(item[field],key+'/'+field);
      }
      return protectedItem;
    });
  }
  index(current?.tasks);
  index(current?.standaloneWorks,'standalone');
  return {...incoming,...(Array.isArray(incoming.tasks)?{tasks:protect(incoming.tasks)}:{}),
    ...(Array.isArray(incoming.standaloneWorks)?{standaloneWorks:protect(incoming.standaloneWorks,'standalone')}:{})};
}

export function projectTasksChanged(previous,next){
  return JSON.stringify(previous?.tasks||[])!==JSON.stringify(next?.tasks||[]);
}

export function projectFundingChanged(previous,next){
  const ledger=project=>[
    project?.fundingReceipts||[], project?.fundingAllocations||[], Number(project?.fundingLedgerVersion)||0,
  ];
  if(!isDeepStrictEqual(ledger(previous),ledger(next)))return true;

  const plans=new Map();
  const details=item=>[item?.costFundingRoute||'',item?.costPaymentMethod||'',
    item?.fundingAccrual||'spread',item?.costPaymentPlan||[]];
  const visit=(items,predicate)=>(items||[]).some(item=>item && item.id &&
    (predicate(item) || visit(item.subtasks,predicate) || visit(item.workTasks,predicate)));
  visit(previous?.tasks,item=>{plans.set(String(item.id),details(item));return false;});
  return visit(next?.tasks,item=>!item.trashed && !isDeepStrictEqual(
    plans.get(String(item.id)) || details(null), details(item),
  ));
}

export function projectPayloadChanged(previous,next){
  return JSON.stringify(previous||{})!==JSON.stringify(next||{});
}

export function projectTasksDeleted(previous,next){
  const before=taskIds(previous?.tasks);
  const after=taskIds(next?.tasks);
  return [...before].some(id=>!after.has(id));
}

const ASSIGNED_EXECUTION_FIELDS=new Set([
  'actualStart','workflowStatus','executionReports','executionHistory','completionSubmittedAt','completionSubmittedBy',
  'completed','done','completionState','completedAt','actualFinishDay','returnedToTodayOn','progress','status','updatedAt',
]);
const APPROVER_EXECUTION_FIELDS=new Set([
  'completed','done','completionState','workflowStatus','completedAt','actualFinishDay','approvedAt','approvedBy',
  'returnedToTodayOn','progress','status','executionComments','executionHistory','updatedAt',
]);

const EXECUTION_MUTATION_FIELDS=[
  'actualStart','actualFinishDay','workflowStatus','executionReports','executionComments','executionHistory',
  'completed','completionState','completionSubmittedAt','completionSubmittedBy','approvedAt','approvedBy',
  'progressBeforeApproval','returnedToTodayOn',
];

function canWriteExecutionItem(permissions,item){
  const modules=modulePermissions(permissions);
  if(!modules) return permissions?.edit===true;
  const scope=item?.type==='خرید'?'execution:shopping':'execution:today';
  return ['edit','create','full'].includes(modules[scope]);
}

export function hasDeniedExecutionChanges(current,incoming,permissions,phone,accountId,contactIds=executionContactIds(current,phone),role=''){
  const modules=modulePermissions(permissions);
  const manageDaily=role==='owner' || ((role==='admin' || permissions?.adminAccess===true) &&
    (modules?modules['execution:today']==='full':permissions?.edit===true));
  const manageShopping=role==='owner' || ((role==='admin' || permissions?.adminAccess===true) &&
    (modules?modules['execution:shopping']==='full':permissions?.edit===true));
  const restrictedHistory=new Set(['start_delayed','daily_status','planned_pause','execution_obstacle','progress_updated']);
  const deniedDailyHistory=(previous,item)=>{
    const prior=new Map((previous?.executionHistory||[])
      .filter(entry=>restrictedHistory.has(entry?.type)).map(entry=>[entry.id,entry]));
    return (item.executionHistory||[]).some(entry=>{
      if(!restrictedHistory.has(entry?.type) || isDeepStrictEqual(prior.get(entry.id),entry))return false;
      const at=new Date(entry.at);
      const managerStatus=previous && manageDaily && entry.type==='daily_status' &&
        (!prior.has(entry.id) || prior.get(entry.id).type==='daily_status');
      const oldHold=prior.get(entry.id);
      if(item.type==='خرید' && oldHold?.purchaseHold && entry.eligibility!==oldHold.eligibility){
        if(!manageShopping || !canWriteExecutionItem(permissions,item) || previous?.type!=='خرید' ||
          !Object.hasOwn(purchaseReviews,entry.eligibility) || !Number.isFinite(entry.eligibilityAt))return true;
        const {eligibility,eligibilityBy,eligibilityAt}=entry;
        return !isDeepStrictEqual(entry,{...oldHold,eligibility,eligibilityBy,eligibilityAt});
      }
      if(item.type==='خرید' && (previous?.type!=='خرید' || !entry.isDailyReport ||
        (entry.type!=='execution_obstacle' && oldHold?.type!=='planned_pause') || previous.completed ||
        ['approved','pending_approval'].includes(previous.completionState)))return true;
      if((!managerStatus && !executionFollowUpIds(previous).some(id=>contactIds.has(id)))
        || !Number.isFinite(at.getTime()) || !canWriteExecutionItem(permissions,item))return true;
      if(entry.type==='planned_pause'||entry.type==='execution_obstacle'){
        const date=validExecutionDay;
        const original=prior.get(entry.id);
        if(original && (original.type!==entry.type || original.day!==entry.day))return true;
        const buying=item.type==='خرید' && entry.purchaseHold===true;
        if(original?.purchaseHold && !buying)return true;
        if(buying){
          if(entry.type!=='execution_obstacle' || entry.resumeOn || entry.day>tehranTodayJalali() ||
            !purchaseParties.includes(entry.party) || (entry.expectedOn && (!date(entry.expectedOn)||entry.expectedOn<entry.day)))return true;
          if(!original){
            if(entry.eligibility!=='pending' || entry.eligibilityBy || entry.eligibilityAt ||
              !reasonsForPurchase(current.settings).includes(entry.reason))return true;
          }else if(!original.purchaseHold || original.reason!==entry.reason || original.party!==entry.party ||
            !isDeepStrictEqual(original.eligibilityBy,entry.eligibilityBy) || original.eligibilityAt!==entry.eligibilityAt)return true;
        }
        if(!date(entry.day)||typeof entry.reason!=='string'||!entry.reason.trim()||typeof entry.description!=='string'||(!buying && !entry.description.trim()))return true;
        if(entry.resumedOn && (!date(entry.resumedOn)||entry.resumedOn<entry.day))return true;
        if(entry.type==='planned_pause' && (!date(entry.resumeOn)||entry.resumeOn<=entry.day))return true;
        if(entry.type==='execution_obstacle' && !['unknown','external'].includes(entry.role)
          && !(current?.contacts||[]).some(contact=>contact && String(contact.id)===entry.contactId))return true;
        if(entry.isDailyReport!=null && entry.isDailyReport!==true)return true;
        if(original?.isDailyReport && !entry.isDailyReport)return true;
        if(entry.isDailyReport){
          if(!entry.multiday || (!buying && (!Object.hasOwn(INACTIVE_REASONS,entry.reasonId) || INACTIVE_REASONS[entry.reasonId]!==entry.reason))
            || !Array.isArray(entry.attributedContacts) || (entry.type==='planned_pause' && entry.attributedContacts.length))return true;
          const priorParties=new Set((original?.attributedContacts||[]).map(person=>person.id));
          const ids=new Set();
          for(const person of entry.attributedContacts){
            if(typeof person?.id!=='string' || typeof person.name!=='string' || ids.has(person.id)
              || (!priorParties.has(person.id) && !(current?.contacts||[]).some(contact=>!contact?.trashed && String(contact?.id)===person.id)))return true;
            ids.add(person.id);
          }
        }
        if(entry.eligibility!=null && (entry.type!=='execution_obstacle'||!['pending','eligible','ineligible'].includes(entry.eligibility)))return true;
        return entry.reviewed===true && (!Number.isInteger(entry.impactDays)||entry.impactDays<0);
      }
      if(!validExecutionDay(entry.day) || (entry.type==='start_delayed' && entry.day!==tehranTodayJalali(at)))return true;
      if(entry.type==='progress_updated')return !Number.isInteger(entry.progress)||entry.progress<0||entry.progress>100;
      if(entry.type==='daily_status'){
        if(!Object.hasOwn(DAILY_EXECUTION_LABELS,entry.status))return true;
        if(entry.status!=='inactive')return false;
        const reason=Object.hasOwn(INACTIVE_REASONS,entry.reasonId)?INACTIVE_REASONS[entry.reasonId]
          : typeof entry.reasonId==='string' && entry.reasonId.startsWith('custom:')?entry.reasonId.slice(7).trim():'';
        return !reason || reason!==entry.reason;
      }
      return !START_DELAY_REASONS.includes(entry.reason)
        || (entry.reason==='سایر' && (typeof entry.description!=='string' || !entry.description.trim()));
    });
  };
  const deniedMultipleApprovals=(previous,item)=>{
    const reviewers=executionApproverIds(previous);
    if(previous?.completionState!=='pending_approval' || reviewers.length<2)return false;
    if(JSON.stringify(reviewers)!==JSON.stringify(executionApproverIds(item)))return true;
    const oldVotes=(previous.executionHistory||[]).filter(entry=>entry.type==='execution_approval_vote');
    const nextVotes=(item.executionHistory||[]).filter(entry=>entry.type==='execution_approval_vote');
    if(JSON.stringify(oldVotes)!==JSON.stringify(nextVotes.slice(0,oldVotes.length)))return true;
    const votes=nextVotes.slice(oldVotes.length);
    const pending=pendingExecutionApproverIds(previous);
    if(votes.length && (!canWriteExecutionItem(permissions,previous) || votes.length!==1
      || !pending.includes(votes[0].actor?.contactId) || !contactIds.has(votes[0].actor?.contactId)))return true;
    if(item.completed || item.completionState==='approved')return votes.length!==1 || pending.length!==1;
    return false;
  };
  const deniedCommentEdit=(previous,item)=>{
    const comments=new Map((previous?.executionComments||[]).filter(Boolean).map(comment=>[comment.id,comment]));
    return (item.executionComments||[]).some(comment=>{
      const prior=comments.get(comment?.id);
      if(!prior || JSON.stringify(prior)===JSON.stringify(comment))return false;
      return !accountId || prior.type==='approval_rejected' || String(prior.createdBy?.id)!==String(accountId)
        || JSON.stringify(prior.createdBy)!==JSON.stringify(comment.createdBy);
    });
  };
  const meaningful=value=>Array.isArray(value)?value.length>0:value!=null && value!=='';
  const comparable=(item,key)=>{
    const value=item?.[key];
    if(key==='workflowStatus' && ['not_started','incomplete'].includes(value))return null;
    if((key==='completionState' && value==='incomplete') || (key==='completed' && value===false))return null;
    return meaningful(value)?value:null;
  };
  const deniedPurchaseReports=(previous,item)=>{
    if(item.type!=='خرید' && previous?.type!=='خرید')return false;
    if(isDeepStrictEqual(comparable(previous,'executionReports'),comparable(item,'executionReports')))return false;
    if(!canWriteExecutionItem(permissions,previous||item) || !canWriteExecutionItem(permissions,item))return true;
    if(previous?.completed || previous?.done || ['approved','pending_approval'].includes(previous?.completionState)){
      if(!manageShopping)return true;
      const updated=new Map((item.executionReports||[]).map(report=>[report.id,report]));
      const priorEvents=new Set((previous.executionHistory||[]).map(event=>event.id));
      for(const report of previous.executionReports||[]){
        if(report.trashed)continue;
        const next=updated.get(report.id);
        if(isDeepStrictEqual(report,next))continue;
        if(!next || next.trashed || next.progress!==report.progress ||
          !isDeepStrictEqual(next.createdBy,report.createdBy) ||
          !(item.executionHistory||[]).some(event=>!priorEvents.has(event.id) &&
            event.type==='report_edited' && event.reportId===report.id && event.reason?.trim()))return true;
      }
    }
    if(manageShopping)return false;
    if(!executionFollowUpIds(previous).some(id=>contactIds.has(id)))return true;
    const reports=new Map((item.executionReports||[]).map(report=>[report.id,report]));
    return (previous.executionReports||[]).some(report=>{
      const next=reports.get(report.id);
      if(isDeepStrictEqual(report,next))return false;
      const author=report.createdBy;
      return !next || !isDeepStrictEqual(author,next.createdBy) ||
        (author?.contactId?!contactIds.has(author.contactId):!accountId || String(author?.id)!==String(accountId));
    });
  };
  const changed=(previous,next)=>EXECUTION_MUTATION_FIELDS.some(key=>
    !isDeepStrictEqual(comparable(previous,key),comparable(next,key)));
  const check=(before=[],after=[])=>{
    const records=new Map(before.filter(Boolean).map(item=>[String(item.id),item]));
    return after.some(item=>{
      if(!item)return false;
      const previous=records.get(String(item.id));
      if(previous && previous.type!=='خرید' && item.type==='خرید' && !canWriteExecutionItem(permissions,item))return true;
      return (changed(previous,item) && (!canWriteExecutionItem(permissions,previous||item) || !canWriteExecutionItem(permissions,item)))
        || deniedPurchaseReports(previous,item) || deniedDailyHistory(previous,item) || deniedMultipleApprovals(previous,item) || deniedCommentEdit(previous,item)
        || check(previous?.subtasks||[],item.subtasks||[]) || check(previous?.workTasks||[],item.workTasks||[]);
    });
  };
  const priorStandalone=new Map((current?.standaloneWorks||[]).map(item=>[String(item.id),item]));
  const deniedStandalone=(Array.isArray(incoming?.standaloneWorks)?incoming.standaloneWorks:[]).some(item=>{
    if(!item?.id)return false;
    const previous=priorStandalone.get(String(item.id));
    const scopeItem=item.type==='خرید'?item:{...item,type:'اجرا'};
    if(previous?.oddJobType && ['oddJobType','amount','expenseApproverContactId','invoices'].some(key=>JSON.stringify(previous[key])!==JSON.stringify(item[key])))return true;
    if(item.oddJobType && (item.expenseApprovalStatus!== (previous?.expenseApprovalStatus ?? (item.expenseApproverContactId?'pending':null))
      || JSON.stringify(item.expenseApprovedBy)!==JSON.stringify(previous?.expenseApprovedBy)
      || item.expenseApprovedAt!==previous?.expenseApprovedAt))return true;
    if(item.type==='خرید' && deniedMultipleApprovals(previous,item))return true;
    if(deniedDailyHistory(previous,scopeItem) || deniedCommentEdit(previous,item))return true;
    if(item.type==='خرید' || previous?.type==='خرید')return deniedPurchaseReports(previous,item);
    const reportsChanged=JSON.stringify(comparable(previous,'executionReports'))!==JSON.stringify(comparable(item,'executionReports'));
    return reportsChanged && (!canWriteExecutionItem(permissions,scopeItem) || (!manageDaily && !executionFollowUpIds(previous).some(id=>contactIds.has(id))));
  });
  return deniedStandalone || check(current?.tasks||[],incoming?.tasks||[]);
}

function executionContactIds(project,phone){
  const ids=new Set((project?.contacts||[]).filter(contact=>{
    const phones=Array.isArray(contact?.phones)?contact.phones:[contact?.phone];
    return phones.map(String).includes(String(phone||''));
  }).map(contact=>String(contact.id)));
  (project?.projectMembers||[]).filter(member=>String(member?.mobile||'')===String(phone||''))
    .forEach(member=>{if(member?.contactId)ids.add(String(member.contactId));});
  return ids;
}

function mergeAssignedExecutionItems(currentItems,incomingItems,contactIds,state){
  const incomingById=new Map((incomingItems||[]).filter(Boolean).map(item=>[String(item.id),item]));
  if(incomingById.size!==(currentItems||[]).filter(Boolean).length){state.invalid=true;return currentItems||[];}
  return (currentItems||[]).map(current=>{
    const incoming=incomingById.get(String(current.id));
    if(!incoming){state.invalid=true;return current;}
    const permitted=canWriteExecutionItem(state.permissions,current);
    const assigned=permitted && executionFollowUpIds(current).some(id=>contactIds.has(id));
    const approver=permitted && pendingExecutionApproverIds(current).some(id=>contactIds.has(id));
    const allowed=new Set([...(assigned?ASSIGNED_EXECUTION_FIELDS:[]),...(approver?APPROVER_EXECUTION_FIELDS:[])]);
    const next={...current};
    const keys=new Set([...Object.keys(current),...Object.keys(incoming)]);
    keys.delete('subtasks');keys.delete('workTasks');
    for(const key of keys){
      if(JSON.stringify(current[key])===JSON.stringify(incoming[key]))continue;
      if(!allowed.has(key)){state.invalid=true;continue;}
      next[key]=incoming[key];state.changed=true;
    }
    next.subtasks=mergeAssignedExecutionItems(current.subtasks||[],incoming.subtasks||[],contactIds,state);
    next.workTasks=mergeAssignedExecutionItems(current.workTasks||[],incoming.workTasks||[],contactIds,state);
    return next;
  });
}

export function mergeAssignedExecutionPayload(current,incoming,phone,permissions){
  const state={changed:false,invalid:false,permissions};
  const tasks=mergeAssignedExecutionItems(current?.tasks||[],incoming?.tasks||[],executionContactIds(current,phone),state);
  return {ok:state.changed&&!state.invalid,project:{...current,tasks}};
}

async function acceptAccountInvitation(client, accountId, invitationId){
  const found=await client.query(
    `SELECT i.* FROM project_invitations i
       JOIN accounts a ON a.id=$1 AND a.phone=i.phone
      WHERE i.id=$2 AND i.status='invited' AND i.expires_at>now()
      FOR UPDATE`,[accountId,invitationId],
  );
  if(!found.rowCount) return null;
  const invitation=found.rows[0];
  const roleKey=`invite-${String(invitation.id).slice(0,8)}`;
  const access=invitationAccess(invitation.permissions);
  const role=await client.query(
    `INSERT INTO project_roles(id, project_id, role_key, display_name, permissions, is_system)
     VALUES ($1, $2, $3, $4, $5::jsonb, false)
     ON CONFLICT (project_id, role_key) DO UPDATE SET permissions=EXCLUDED.permissions,updated_at=now()
     RETURNING id`,
    [randomUUID(),invitation.project_id,roleKey,invitation.role_key,JSON.stringify(access)],
  );
  await client.query(
    `INSERT INTO project_memberships(project_id, account_id, role_id, status, invited_by)
     VALUES ($1,$2,$3,'active',$4)
     ON CONFLICT (project_id,account_id) DO UPDATE SET role_id=EXCLUDED.role_id,status='active',updated_at=now()`,
    [invitation.project_id,accountId,role.rows[0].id,invitation.invited_by],
  );
  await client.query(
    `UPDATE project_invitations SET status='accepted',accepted_at=now(),updated_at=now() WHERE id=$1`,
    [invitation.id],
  );
  const project=await client.query('SELECT payload FROM projects WHERE id=$1 FOR UPDATE',[invitation.project_id]);
  if(project.rowCount){
    const payload=project.rows[0].payload || {};
    if(Array.isArray(payload.projectMembers)){
      payload.projectMembers=payload.projectMembers.map(member=>member?.mobile===invitation.phone?{...member,status:'active',invitationId:invitation.id}:member);
      await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[invitation.project_id,JSON.stringify(payload)]);
    }
  }
  return {id:invitation.id,projectId:invitation.project_id,status:'accepted'};
}

const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/i;
const DEFAULT_ROLES = [
  ['owner', 'مالک', {view:true, edit:true, manageMembers:true, manageRoles:true, delete:true}],
  ['admin', 'مدیر', {view:true, edit:true, manageMembers:true, manageRoles:false, delete:false}],
  ['editor', 'ویرایشگر', {view:true, edit:true, manageMembers:false, manageRoles:false, delete:false}],
  ['viewer', 'مشاهده‌گر', {view:true, edit:false, manageMembers:false, manageRoles:false, delete:false}],
];

function workspaceAccess(role,permissions){
  if(role==='owner' && permissions?.adminAccess===true){
    return {role:'member',isOwner:true,permissions};
  }
  return {role,permissions};
}

function normalizeWorkspaceSnapshot(raw){
  if(!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.projects)) return null;
  const ids = new Set();
  for(const project of raw.projects){
    const id = String(project?.id || '');
    if(!project || typeof project !== 'object' || Array.isArray(project) || !PROJECT_ID_PATTERN.test(id) || ids.has(id)) return null;
    ids.add(id);
  }
  return {
    schemaVersion:Number(raw.schemaVersion) || 8,
    projects:raw.projects,
    viewMode:String(raw.viewMode || 'simple').slice(0, 32),
    activeTab:raw.activeTab == null ? null : String(raw.activeTab).slice(0, 128),
    starredOrder:Array.isArray(raw.starredOrder) ? raw.starredOrder : [],
  };
}

// Bearer keys establish a project member identity independently of account sessions.
const assistantWorkspaceFields=Object.freeze({
  contacts:'people',
  activityTemplates:'activities',
  contracts:'contracts',
  contractTemplates:'contracts',
  standaloneWorks:'execution:today',
  fundingReceipts:'planning:costline',
  fundingAllocations:'planning:costline',
  tasks:['execution:today','execution:shopping'],
});
const assistantWorkspacePermissions=new Set(['view','edit','create','full']);
async function handleAssistantWorkspace(pool,sessionSecret,request,response,url){
  const projectId=url.searchParams.get('projectId');
  if(!projectId || !PROJECT_ID_PATTERN.test(projectId))return sendJson(response,400,{error:'assistant_project_required'});
  if(!['GET','PUT'].includes(request.method))return sendJson(response,405,{error:'method_not_allowed'});
  const input=request.method==='PUT'?await readJson(request):null;
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const {rows:[row]}=await client.query(
      'SELECT payload,revision FROM projects WHERE id=$1 FOR UPDATE',[projectId]);
    const identity=assistantProjectIdentity(request,projectId);
    const grant=await readAssistantProjectMembership(client,projectId,identity,sessionSecret);
    if(!row || row.payload.trashed || row.payload.archived || !grant){
      await client.query('ROLLBACK');
      return sendJson(response,403,{error:'assistant_access_denied'});
    }
    const permissions=grant.permissions;
    const levels=permissions.modules||{};
    const readable=key=>assistantWorkspacePermissions.has(levels[key]);
    const current=row.payload;
    const contactId=(current.contacts||[]).some(contact=>contact && !contact.trashed && String(contact.id)===grant.assistantContactId)
      ? grant.assistantContactId : null;
    const actor={id:identity.id,name:'دستیار',contactId:contactId||''};
    let project=current,revision=Number(row.revision);
    if(request.method==='PUT'){
      const patch=input?.patch;
      if(!patch || typeof patch!=='object' || Array.isArray(patch) || !Object.keys(patch).length ||
        Object.entries(patch).some(([field,items])=>!Object.hasOwn(assistantWorkspaceFields,field) ||
          !Array.isArray(items) || items.some(item=>!item || typeof item.id!=='string'))){
        await client.query('ROLLBACK');
        return sendJson(response,400,{error:'invalid_assistant_patch'});
      }
      if(Object.keys(patch).some(field=>[assistantWorkspaceFields[field]].flat().every(key=>!['edit','create','full'].includes(levels[key])))){
        await client.query('ROLLBACK');
        return sendJson(response,403,{error:'assistant_access_denied'});
      }
      if(input.expectedRevision!==revision){
        await client.query('ROLLBACK');
        return sendJson(response,409,{error:'revision_conflict',revision});
      }
      if(patch.standaloneWorks?.some(item=>item.type==='خرید' || current.standaloneWorks?.some(old=>old.id===item.id && old.type==='خرید'))){
        await client.query('ROLLBACK');
        return sendJson(response,403,{error:'assistant_access_denied'});
      }
      const candidate={...current,...patch};
      if(patch.tasks){
        const edits=new Map(patch.tasks.map(({id,...fields})=>[id,fields]));
        const overlay=items=>items.map(item=>{
          const fields=edits.get(String(item.id));
          edits.delete(String(item.id));
          const next={...item,...fields};
          if(Array.isArray(item.subtasks))next.subtasks=overlay(item.subtasks);
          if(Array.isArray(item.workTasks))next.workTasks=overlay(item.workTasks);
          return next;
        });
        if(edits.size!==patch.tasks.length || [...edits.values()].some(fields=>
          Object.keys(fields).some(key=>!ASSIGNED_EXECUTION_FIELDS.has(key)))){
          await client.query('ROLLBACK');
          return sendJson(response,400,{error:'invalid_assistant_patch'});
        }
        candidate.tasks=overlay(current.tasks||[]);
        if(edits.size){
          await client.query('ROLLBACK');
          return sendJson(response,400,{error:'invalid_assistant_patch'});
        }
      }
      const identityContacts=contactId?new Set([contactId]):new Set();
      if((patch.tasks || patch.standaloneWorks) &&
        hasDeniedExecutionChanges(current,candidate,permissions,null,identity.id,identityContacts)){
        await client.query('ROLLBACK');
        return sendJson(response,403,{error:'forbidden_execution_write'});
      }
      const merged=mergeSharedProjectPayload(current,candidate,permissions,actor);
      if(patch.tasks){
        const state={changed:false,invalid:false,permissions};
        merged.tasks=mergeAssignedExecutionItems(current.tasks||[],candidate.tasks,identityContacts,state);
        if(state.invalid){
          await client.query('ROLLBACK');
          return sendJson(response,403,{error:'forbidden_execution_write'});
        }
      }
      if(patch.contracts){
        stampContractCreation(merged,current,identity.id,'دستیار');
        const owner=(await client.query('SELECT owner_account_id FROM projects WHERE id=$1',[projectId])).rows[0];
        await assignContractNumbers(client,merged,owner.owner_account_id);
      }
      for(const field of Object.keys(patch)){
        const guard=field==='contacts'?canDeleteContact:field==='activityTemplates'?canDeleteActivity:null;
        if(!guard)continue;
        const priorIds=new Set((current[field]||[]).filter(item=>!item.trashed).map(item=>item.id));
        if((merged[field]||[]).some(item=>item.trashed && priorIds.has(item.id) && !guard([current],item.id).ok)){
          await client.query('ROLLBACK');
          return sendJson(response,409,{error:'assistant_record_in_use'});
        }
      }
      project={...current,...Object.fromEntries(Object.keys(patch).map(field=>[field,merged[field]])),
        assistantPlanVersion:randomUUID()};
      const {rows:[saved]}=await client.query(
        'UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision',
        [projectId,JSON.stringify(project)]);
      revision=Number(saved.revision);
    }
    const scoped={id:projectId,name:project.name};
    for(const [field,key] of Object.entries(assistantWorkspaceFields)){
      if(field!=='tasks' && readable(key))scoped[field]=project[field]||[];
    }
    if(scoped.standaloneWorks)scoped.standaloneWorks=scoped.standaloneWorks.filter(item=>item.type!=='خرید');
    const contractAccess=readable('contracts');
    const addendumAccess=readable('contract-addenda');
    const financeAccess=['accounting','accounting-contracts','accounting-statements','pending-payments',
      'account-ledger','party-ledgers','payment-forecast'].some(readable);
    if(contractAccess || addendumAccess || financeAccess){
      scoped.contractAddenda=(project.contractAddenda||[]).filter(record=>!record.trashed &&
        (contractAccess || addendumAccess || ['sent','accepted','rejected'].includes(record.accountingStatus)));
    }
    if(contractAccess || financeAccess){
      scoped.contractStatusReports=(project.contractStatusReports||[]).filter(record=>!record.trashed &&
        (contractAccess || ['sent','accepted','rejected'].includes(record.accountingStatus)));
    }
    if(readable('baseline-reports') || readable('planning:timeline')){
      scoped.baselineVersions=baselineVersions(project)
        .filter(version=>!(project.deletedBaselineNumbers||[]).includes(version.number))
        .map(({number,at,finish})=>({number,at,finish}));
    }
    if(readable('planning:tree') || readable('planning:timeline'))scoped.tasks=planningRows(project.tasks);
    const executionRead=['execution:today','execution:shopping','reports:reports','daily-execution-reports','done-works',
      'reports:delay','work-delays'].some(readable);
    if(executionRead){
      const rows=[];
      const visit=items=>{
        for(const item of items||[]){
          if(!item || item.trashed)continue;
          const scope=item.type==='خرید'?'execution:shopping':'execution:today';
          const reports=scope==='execution:today' && ['reports:reports','daily-execution-reports','done-works',
            'reports:delay','work-delays'].some(readable);
          if(readable(scope) || reports)rows.push({
            id:item.id,title:item.title||item.text,assigneeContactId:item.assigneeContactId,assigneeContactIds:executionFollowUpIds(item),
            ...Object.fromEntries([...ASSIGNED_EXECUTION_FIELDS].filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]])),
          });
          visit(item.subtasks);visit(item.workTasks);
        }
      };
      visit(project.tasks);
      scoped.executionItems=rows;
    }
    await client.query('COMMIT');
    return sendJson(response,200,{revision,accountId:'project-assistant',
      snapshot:{schemaVersion:8,projects:[scoped],activeTab:projectId},
      access:{[projectId]:workspaceAccess('member',permissions)}});
  }catch(error){
    await client.query('ROLLBACK');
    throw error;
  }finally{client.release();}
}

function visibleProjects(pool,accountId,projectId=null){
  return pool.query(
      `SELECT p.payload, r.role_key, r.permissions
         FROM project_memberships m
         JOIN projects p ON p.id = m.project_id
         JOIN accounts a ON a.id = m.account_id
         JOIN project_roles r ON r.id = m.role_id AND r.project_id = m.project_id
        WHERE m.account_id = $1 AND m.status = 'active'${projectId===null?'':' AND p.id=$2'}
          AND (p.owner_account_id=m.account_id OR (${acceptedMembership} AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(p.payload->'projectMembers','[]'::jsonb)) listed
             WHERE listed->>'mobile'=a.phone AND listed->>'status'='active'
          )))
        ORDER BY p.created_at, p.id`,
      projectId===null?[accountId]:[accountId,projectId],
    );
}

async function readWorkspace(pool, accountId){
  const [projects, preferences] = await Promise.all([
    visibleProjects(pool,accountId),
    pool.query(
      `SELECT payload FROM app_snapshots
        WHERE account_id = $1 AND scope = 'workspace_preferences'`,
      [accountId],
    ),
  ]);
  const prefs = preferences.rows[0]?.payload || {};
  return {
    accountId,
    snapshot:{
      schemaVersion:Number(prefs.schemaVersion) || 8,
      projects:projects.rows.map(row => {
        const access=workspaceAccess(row.role_key,row.permissions);
        const modules=modulePermissions(row.permissions);
        const canRead=key=>access.role==='owner' || (modules
          ? ['view','create','edit','full'].includes(modules[key])
          : row.permissions?.view===true || row.permissions?.edit===true);
        const normalized=flattenProjectTasks(routeFinance(row.payload));
        const visibleWorks=normalized.standaloneWorks?.filter(item=>canRead(item.type==='خرید'?'execution:shopping':'execution:today'));
        let project=canRead('execution:today') || visibleWorks?.length
          ? {...normalized,...(visibleWorks?{standaloneWorks:visibleWorks}:{})}
          : Object.fromEntries(Object.entries(normalized).filter(([key])=>key!=='standaloneWorks'));
        if(project.settings?.purchaseCatalog && !canRead('execution:shopping') && !canRead('project-settings')){
          project={...project,settings:{...project.settings}};
          delete project.settings.purchaseCatalog;
        }
        if((!canRead('contracts') || !canRead('planning:tree')) && project.contracts){
          project={...project,contracts:project.contracts.map(({wbsLinks,workTaskId,projectItemId,projectItemPath,...rest})=>rest)};
        }
        if(!canRead('planning:costline') && Array.isArray(project.baselineVersions)){
          project={...project,baselineVersions:project.baselineVersions.map(({costWorks,...version})=>version)};
        }
        if(canRead('contracts'))return project;
        const financeKey=Object.hasOwn(modules||{},'accounting-contracts')?'accounting-contracts':'accounting';
        const financial=canRead(financeKey);
        return {...project,contractStatusReports:(row.payload.contractStatusReports||[])
          .filter(record=>!record.statementType || (financial && ['sent','accepted','rejected'].includes(record.accountingStatus)))};
      }),
      viewMode:prefs.viewMode || 'simple',
      activeTab:prefs.activeTab ?? null,
      starredOrder:Array.isArray(prefs.starredOrder) ? prefs.starredOrder : [],
    },
    access:Object.fromEntries(projects.rows.map(row =>
      [row.payload.id,workspaceAccess(row.role_key,row.permissions)])),
  };
}

export function stampContractCreation(project,previous,accountId,phone='',now=Date.now()){
  preserveContractHandoff(project,previous);
  const existing=new Map((previous?.contracts || []).map(c=>[String(c.id),c]));
  const member=(project.projectMembers || []).find(m=>String(m.mobile)===String(phone));
  const contact=(project.contacts || []).find(c=>!c.trashed && (
    (member?.contactId && String(c.id)===String(member.contactId)) ||
    (phone && (Array.isArray(c.phones)?c.phones:[c.phone]).map(String).includes(String(phone)))
  ));
  const person=contact || member;
  const name=[person?.firstName,person?.lastName].filter(Boolean).join(' ').trim() || person?.name || phone || 'کاربر';
  const completionActor={id:String(accountId),contactId:String(contact?.id || member?.contactId || ''),name};
  for(const contract of project.contracts || []){
    const old=existing.get(String(contract.id));
    if(contract.completionCancellation?.at!==old?.completionCancellation?.at && contract.approvalHistory?.at(-1)?.action===contract.completionCancellation?.action)contract.approvalHistory.at(-1).actor=completionActor;
    if(!contract.trashed && !contract.isDraft && contract.status==='final' && contract.completedAt && contract.completionDeclarationId && contract.completionDeclarationId!==old?.completionDeclarationId && !old?.signedAt && !['pending','approved'].includes(old?.approvalStatus)){
      contract.completedAt=now;contract.completedBy=completionActor;
      const allowed=['contractDate','employerId','startDate','endDate','retentionDuration'];
      contract.manualCompletionFields=(contract.manualCompletionFields||[]).filter(key=>allowed.includes(key) && !String(contract[key]??'').trim());
      const history=old?.approvalHistory || [];
      contract.approvalHistory=[...history,{action:'complete',declarationId:contract.completionDeclarationId,at:now,actor:completionActor,manualFields:contract.manualCompletionFields}];
      // Only the server assigns the authenticated submitter and opens a review round.
      contract.approvalStatus=old?.approvalStatus;
      if(old?.approvalStatus==='unapproved')contract.revisionBaseline=old.revisionBaseline ?? contractRevisionContent(old);
      const work=!Array.isArray(contract.wbsLinks) && contract.workTaskId && findInTree(project.tasks,contract.projectItemId)?.item;
      const task=!work?.trashed && work?.workTasks?.find(task=>!task.trashed && String(task.id)===String(contract.workTaskId));
      const reviewers=configuredContractReviewers(old || {},task);
      contract.contractApproverContactIds=reviewers;
      const validReviewers=reviewers.every(id=>(project.contacts||[]).some(contact=>!contact.trashed && String(contact.id)===id));
      if(validReviewers){
        const routed=routeCompletedContract(contract,completionActor,reviewers,now);
        if(routed.ok)Object.assign(contract,routed.contract,{handoffVersion:Number(old?.handoffVersion || 0)+1});
      }
    }

    if(old && contract.status==='final' && contract.completionDeclarationId===old.completionDeclarationId){
      for(const key of ['completedAt','completedBy','manualCompletionFields']){if(Object.hasOwn(old,key))contract[key]=old[key];}
    }
    if(old){
      // Never attribute a legacy contract to the person who next edits it.
      for(const key of ['creationEvent','createdBy','createdAt']){
        if(Object.hasOwn(old,key))contract[key]=old[key];else delete contract[key];
      }
    }else{
      const actor={id:String(accountId),contactId:String(contact?.id || member?.contactId || ''),name};
      contract.createdAt=now;
      contract.createdBy=actor;
      contract.creationEvent={action:'create',at:now,actor};
    }
  }
  project.contractAddenda=previous?.contractAddenda || [];
  project.contractStatusReports=previous?.contractStatusReports || (previous?[]:(project.contractStatusReports||[]).filter(record=>!record.statementType));
  return project;
}

function withProjectResponsibilities(project,responsibilities){
  return {...project,settings:{...project.settings,projectDetails:{
    ...project.settings?.projectDetails,responsibilities,
  }}};
}

async function saveWorkspace(pool, accountId, snapshot){
  const client = await pool.connect();
  let committed = false;
  try{
    await client.query('BEGIN');
    for(let project of [...snapshot.projects].sort((a,b)=>String(a.id).localeCompare(String(b.id)))){
      project=flattenProjectTasks(project);
      const projectId = String(project.id);
      const existing = await client.query('SELECT id,owner_account_id,payload FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
      if(!existing.rowCount){
        project=preservePurchaseQuoteApprovals(null,project);
        stampContractCreation(project,null,accountId);
        await assignContractNumbers(client,project,accountId);
        await client.query(
          `INSERT INTO projects(id, owner_account_id, payload) VALUES ($1, $2, $3::jsonb)`,
          [projectId, accountId, JSON.stringify(project)],
        );
        const roles = DEFAULT_ROLES.map(([key, name, permissions]) => ({
          id:randomUUID(), key, name, permissions,
        }));
        for(const role of roles){
          await client.query(
            `INSERT INTO project_roles(id, project_id, role_key, display_name, permissions, is_system)
             VALUES ($1, $2, $3, $4, $5::jsonb, true)`,
            [role.id, projectId, role.key, role.name, JSON.stringify(role.permissions)],
          );
        }
        const ownerRole = roles.find(role => role.key === 'owner');
        await client.query(
          `INSERT INTO project_memberships(project_id, account_id, role_id, status, invited_by)
           VALUES ($1, $2, $3, 'active', $2)`,
          [projectId, accountId, ownerRole.id],
        );
      }else{
        const membership = await client.query(
          `SELECT r.permissions,a.phone,r.role_key
             FROM project_memberships m
             JOIN project_roles r ON r.id = m.role_id AND r.project_id = m.project_id
             JOIN projects p ON p.id=m.project_id
             JOIN accounts a ON a.id=m.account_id
            WHERE m.project_id = $1 AND m.account_id = $2 AND m.status = 'active'
              AND (p.owner_account_id=m.account_id OR (${acceptedMembership} AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(COALESCE(p.payload->'projectMembers','[]'::jsonb)) listed
                 WHERE listed->>'mobile'=a.phone AND listed->>'status'='active'
              )))`,
          [projectId, accountId],
        );
        if(!membership.rowCount){
          const error = new Error('forbidden_project');
          error.statusCode = 403;
          throw error;
        }
        const currentPayload=flattenProjectTasks(routeFinance(existing.rows[0]?.payload||{}));
        // The dedicated owner endpoint is authoritative even for stale snapshots.
        const review=currentPayload.settings?.contractFinanceReview;
        if(review)project.settings={...project.settings,contractFinanceReview:review};
        else if(project.settings)delete project.settings.contractFinanceReview;
        const permissions=membership.rows[0].permissions||{};
        const modulesForLinks=modulePermissions(permissions);
        const linkAccess=canEditTaskLinks(modulesForLinks,permissions.edit);
        const priorContracts=new Map((currentPayload.contracts||[]).map(c=>[c.id,c]));
        for(const candidate of project.contracts||[]){
          const previous=priorContracts.get(candidate.id);
          if(!linkAccess || !Object.hasOwn(candidate,'wbsLinks')){
            if(previous && !linkAccess){
              for(const key of ['projectItemId','workTaskId','projectItemPath']){
                if(Object.hasOwn(previous,key))candidate[key]=previous[key];
                else delete candidate[key];
              }
            }
            if(previous?.wbsLinks)candidate.wbsLinks=previous.wbsLinks;
            else delete candidate.wbsLinks;
          }
        }
        if(project.assistantPlanVersion!==currentPayload.assistantPlanVersion){
          if(currentPayload.assistantPlanVersion && projectTasksChanged(currentPayload,project)){
            const error=new Error('برنامهٔ پروژه تغییر کرده است. پروژه را دوباره بارگذاری کنید.');
            error.statusCode=409;
            throw error;
          }
          project={...project,assistantPlanVersion:currentPayload.assistantPlanVersion};
        }
        const priorDeleted=currentPayload.deletedBaselineNumbers||[];
        const requestedDeleted=project.deletedBaselineNumbers;
        let deletedBaselineNumbers=priorDeleted;
        if(requestedDeleted!==undefined && !isDeepStrictEqual(requestedDeleted,priorDeleted)){
          const versions=baselineVersions(currentPayload);
          const removable=new Set(versions.slice(0,-1).map(version=>version.number));
          if(!Array.isArray(requestedDeleted) || requestedDeleted.some(number=>!removable.has(number) && !priorDeleted.includes(number))){
            const error=new Error('مبنای فعال قابل حذف نیست.');
            error.statusCode=409;
            throw error;
          }
          const additions=requestedDeleted.filter(number=>!priorDeleted.includes(number));
          if(additions.length && modulePermissions(permissions)?.['planning:timeline']!=='full' &&
            !(String(existing.rows[0].owner_account_id)===String(accountId) && permissions.adminAccess!==true)){
            const error=new Error('دسترسی حذف برنامهٔ مبنا را ندارید.');
            error.statusCode=403;
            throw error;
          }
          deletedBaselineNumbers=[...new Set([...priorDeleted,...additions])];
        }
        if(deletedBaselineNumbers.length)project={...project,deletedBaselineNumbers};
        if(Array.isArray(project.baselineVersions)){
          project={...project,baselineVersions:project.baselineVersions.map(({costWorks,...version},index)=>{
            const saved=currentPayload.baselineVersions?.[index];
            return saved?.costWorks?{...version,costWorks:saved.costWorks}:version;
          })};
        }
        if(Array.isArray(project.baselineVersions) && !isDeepStrictEqual(project.baselineVersions,currentPayload.baselineVersions)){
          const existingVersions=currentPayload.baselineVersions||[];
          const nextVersions=project.baselineVersions;
          const latest=nextVersions.at(-1);
          const prefix=nextVersions.slice(0,existingVersions.length);
          const expectedLength=existingVersions.length+1+(existingVersions.length===0 && currentPayload.baselineSetAt?1:0);
          if(nextVersions.length!==expectedLength || !isDeepStrictEqual(prefix,existingVersions) ||
            latest?.number!==expectedLength || latest.at!==project.baselineSetAt ||
            project.activeBaselineNumber!==latest.number){
            const error=new Error('تاریخچهٔ بیس‌لاین تغییر کرده است. پروژه را دوباره بارگذاری کنید.');
            error.statusCode=409;
            throw error;
          }
        }
        const policy=project.settings?.delayFloatPolicy;
        const priorPolicy=currentPayload.settings?.delayFloatPolicy;
        const policyChanged=policy && !isDeepStrictEqual(policy,priorPolicy);
        if(policyChanged && (String(existing.rows[0].owner_account_id)!==String(accountId) ||
          Object.entries(policy).some(([key,value])=>!['planned_pause','execution_obstacle'].includes(key) ||
            !['consume','protect'].includes(value)))){
          const error=new Error('تنظیمات تأخیرات فقط توسط مالک پروژه قابل تغییر است');
          error.statusCode=403;
          throw error;
        }
        const priorCatalog=currentPayload.settings?.purchaseCatalog;
        const catalog=project.settings?.purchaseCatalog===undefined?priorCatalog:project.settings.purchaseCatalog;
        const catalogChanged=!isDeepStrictEqual(priorCatalog,catalog);
        if(catalogChanged){
          const owner=String(existing.rows[0].owner_account_id)===String(accountId) && permissions.adminAccess!==true;
          const write=key=>owner || (modulesForLinks?['create','edit','full'].includes(modulesForLinks[key]):permissions.edit===true);
          if(!canChangeCatalog(priorCatalog||[],catalog,{manage:write('project-settings'),add:write('execution:shopping')}))
            throw Object.assign(new Error('بانک کالا تغییر کرده یا مجوز ویرایش ندارید'),{statusCode:403});
        }
        // Check the remaining snapshot separately so catalog access never grants project edits.
        if(catalogChanged || priorCatalog){
          const settings={...project.settings};
          if(priorCatalog)settings.purchaseCatalog=priorCatalog;
          else delete settings.purchaseCatalog;
          project={...project,settings:!currentPayload.settings && !Object.keys(settings).length?undefined:settings};
        }
        const warehouse=project.settings?.warehouse===undefined?currentPayload.settings?.warehouse:project.settings.warehouse;
        if(!isDeepStrictEqual(warehouse,currentPayload.settings?.warehouse) &&
          !canSetWarehouse(String(existing.rows[0].owner_account_id)===String(accountId),permissions,warehouse,currentPayload.contacts)){
          throw Object.assign(new Error('تنظیمات انبار معتبر نیست یا مجوز تغییر ندارید'),{statusCode:403});
        }
        const purchaseRules=project.settings?.purchaseRules??currentPayload.settings?.purchaseRules;
        if(!isDeepStrictEqual(purchaseRules,currentPayload.settings?.purchaseRules) &&
          (String(existing.rows[0].owner_account_id)!==String(accountId) || !validRules(purchaseRules,currentPayload.contacts)))
          throw Object.assign(new Error('تنظیمات خرید معتبر نیست یا مجوز تغییر ندارید'),{statusCode:403});
        const priorPurchasePolicy=currentPayload.settings?.purchaseFinanceApproval;
        const purchasePolicy=project.settings?.purchaseFinanceApproval ?? priorPurchasePolicy;
        if(purchasePolicy!==priorPurchasePolicy &&
          (String(existing.rows[0].owner_account_id)!==String(accountId) ||
            !['optional','required','locked'].includes(purchasePolicy))){
          const error=new Error('تنظیم تأیید مالی خرید فقط توسط مالک پروژه قابل تغییر است');
          error.statusCode=403;
          throw error;
        }
        const requestedStageMode=stageModeOf(project);
        const stageModeChanged=project.settings && requestedStageMode!==stageModeOf(currentPayload);
        if(stageModeChanged){
          if(String(existing.rows[0].owner_account_id)!==String(accountId)){
            const error=new Error('فقط مالک پروژه می‌تواند نوع مرحله‌بندی را تغییر دهد');
            error.statusCode=403;
            throw error;
          }
          const {stageMode,allowNestedStages,...settings}=project.settings;
          for(const key of ['stageMode','allowNestedStages']){
            if(Object.hasOwn(currentPayload.settings||{},key))settings[key]=currentPayload.settings[key];
          }
          project={...project,settings};
          if(!currentPayload.settings && !Object.keys(settings).length)delete project.settings;
        }
        const withStageMode=payload=>{
          if(!stageModeChanged)return payload;
          const hasActiveTree=record=>(record.tasks||[]).some(item=>item && !item.trashed);
          if(hasActiveTree(currentPayload) && hasActiveTree(payload)){
            const error=new Error('تا وقتی در درخت پروژه مرحله یا کار وجود دارد، نوع مرحله‌بندی قابل تغییر نیست');
            error.statusCode=409;
            throw error;
          }
          const {allowNestedStages,...settings}=payload.settings||{};
          return {...payload,settings:{...settings,stageMode:requestedStageMode}};
        };
        const incomingResponsibilities=project.settings?.projectDetails?.responsibilities;
        const previousResponsibilities=currentPayload.settings?.projectDetails?.responsibilities;
        const ownerResponsibilities=permissions.adminAccess===true &&
          String(existing.rows[0].owner_account_id)===String(accountId) &&
          incomingResponsibilities && typeof incomingResponsibilities==='object' && !Array.isArray(incomingResponsibilities) &&
          JSON.stringify(incomingResponsibilities)!==JSON.stringify(previousResponsibilities)
          ? Object.fromEntries(['followUp','workApproval','contractApproval','finance'].map(role=>[
            role,[...new Set((Array.isArray(incomingResponsibilities[role])?incomingResponsibilities[role]:[]).map(String))]
              .filter(id=>(currentPayload.contacts||[]).some(contact=>!contact.trashed && String(contact.id)===id)),
          ])) : null;
        if(ownerResponsibilities){
          const {responsibilities,...details}=project.settings.projectDetails;
          const settings={...project.settings};
          if(Object.keys(details).length || currentPayload.settings?.projectDetails){
            settings.projectDetails=previousResponsibilities===undefined ? details : {...details,responsibilities:previousResponsibilities};
          }else delete settings.projectDetails;
          project={...project,settings};
        }
        // The browser persists one account-wide snapshot. Projects that were
        // only read must not require write permission or roll back a write to
        // another project in the same transaction.
        const comparable={...project,contractStatusReports:currentPayload.contractStatusReports};
        if(ownerResponsibilities && currentPayload.standaloneWorks && !Object.hasOwn(comparable,'standaloneWorks')){
          comparable.standaloneWorks=currentPayload.standaloneWorks;
        }
        if(!projectPayloadChanged(currentPayload,comparable) ||
          stageModeChanged && isDeepStrictEqual(currentPayload,comparable) ||
          ownerResponsibilities && isDeepStrictEqual(
            {...currentPayload,contractStatusReports:currentPayload.contractStatusReports,settings:currentPayload.settings||{}},
            comparable,
          )){
          if(catalogChanged || stageModeChanged || ownerResponsibilities || (currentPayload.contracts||[]).some(c=>!c.contractUid)){
            const updated=withStageMode(ownerResponsibilities?withProjectResponsibilities(currentPayload,ownerResponsibilities):currentPayload);
            if(catalogChanged)updated.settings={...updated.settings,purchaseCatalog:catalog};
            await assignContractNumbers(client,updated,existing.rows[0].owner_account_id);
            await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[projectId,JSON.stringify(updated)]);
          }
          continue;
        }
        if(hasDeniedExecutionChanges(currentPayload,project,permissions,membership.rows[0].phone,accountId,undefined,membership.rows[0].role_key)){
          const error=new Error('forbidden_execution_write');error.statusCode=403;throw error;
        }
        const assignedExecution=!canMutateSharedProject(permissions)
          ? mergeAssignedExecutionPayload(currentPayload,project,membership.rows[0].phone,permissions)
          : null;
        const standaloneWorks=mergeStandaloneWorks(currentPayload,project,permissions);
        const standaloneChanged=JSON.stringify(standaloneWorks)!==JSON.stringify(currentPayload.standaloneWorks||[]);
        const onlyStandalone=standaloneChanged && !projectPayloadChanged(currentPayload,{
          ...project,standaloneWorks:currentPayload.standaloneWorks,contractStatusReports:currentPayload.contractStatusReports,
        });
        if(assignedExecution&&!assignedExecution.ok&&!onlyStandalone){const error=new Error('forbidden_project');error.statusCode=403;throw error;}
        if(!assignedExecution?.ok && projectTasksChanged(currentPayload,project) && !canWriteProjectTasks(permissions)){
          const error=new Error('forbidden_planning_write');error.statusCode=403;throw error;
        }
        if(!canWriteProjectCostline(permissions) && (projectFundingChanged(currentPayload,project) ||
          taskEstimateChanged(currentPayload,project))){
          const error=new Error('forbidden_costline_write');error.statusCode=403;throw error;
        }
        let savedProject=onlyStandalone?{...currentPayload,standaloneWorks}:assignedExecution?.ok?{...assignedExecution.project,...(standaloneChanged?{standaloneWorks}:{})}:mergeSharedProjectPayload(currentPayload,project,permissions,{id:String(accountId),name:membership.rows[0].phone});
        if(savedProject.baselineVersions?.length>(currentPayload.baselineVersions?.length||0)){
          const versions=savedProject.baselineVersions;
          const latest=versions.at(-1);
          savedProject={...savedProject,baselineVersions:[...versions.slice(0,-1),
            {...latest,costWorks:baselineCostWorks(savedProject.tasks,latest.ranges)}]};
        }
        if(ownerResponsibilities)savedProject=withProjectResponsibilities(savedProject,ownerResponsibilities);
        if(policyChanged || priorPolicy)savedProject={...savedProject,settings:{...savedProject.settings,delayFloatPolicy:policyChanged?policy:priorPolicy}};
        if(catalog)savedProject={...savedProject,settings:{...savedProject.settings,purchaseCatalog:catalog}};
        if(review)savedProject={...savedProject,settings:{...savedProject.settings,contractFinanceReview:review}};
        if(warehouse)savedProject={...savedProject,settings:{...savedProject.settings,warehouse}};
        if(purchaseRules)savedProject={...savedProject,settings:{...savedProject.settings,purchaseRules}};
        if(purchasePolicy)savedProject={...savedProject,settings:{...savedProject.settings,purchaseFinanceApproval:purchasePolicy}};
        savedProject=preservePurchaseQuoteApprovals(currentPayload,withStageMode(savedProject));
        if(deletedBaselineNumbers.length)savedProject.deletedBaselineNumbers=deletedBaselineNumbers;
        for(const contract of savedProject.contracts||[]){
          const prior=priorContracts.get(contract.id);
          if(!Object.hasOwn(contract,'wbsLinks') || isDeepStrictEqual(prior?.wbsLinks,contract.wbsLinks))continue;
          if(!validTaskLinks(savedProject,contract.wbsLinks,contractLinks(prior))){
            const error=new Error('کارهای مرتبط با قرارداد تغییر کرده‌اند');error.statusCode=409;throw error;
          }
        }
        if(breaksActiveWorkContract(currentPayload,savedProject)){
          const error=new Error('این کار یا یکی از زیرمجموعه‌های آن قرارداد ثبت‌شده دارد');
          error.statusCode=409;
          throw error;
        }
        stampContractCreation(savedProject,currentPayload,accountId,membership.rows[0].phone);
        await assignContractNumbers(client,savedProject,existing.rows[0].owner_account_id);
        await client.query(
          `UPDATE projects SET payload = $2::jsonb, revision = revision + 1, updated_at = now()
            WHERE id = $1`,
          [projectId, JSON.stringify(savedProject)],
        );
      }
    }
    const preferences = {
      schemaVersion:snapshot.schemaVersion,
      viewMode:snapshot.viewMode,
      activeTab:snapshot.activeTab,
      starredOrder:snapshot.starredOrder,
    };
    await client.query(
      `INSERT INTO app_snapshots(account_id, scope, revision, payload, source)
       VALUES ($1, 'workspace_preferences', 1, $2::jsonb, 'browser')
       ON CONFLICT (account_id, scope) DO UPDATE
         SET revision = app_snapshots.revision + 1, payload = EXCLUDED.payload, updated_at = now()`,
      [accountId, JSON.stringify(preferences)],
    );
    await client.query('COMMIT');
    committed = true;
  }catch(error){
    await client.query('ROLLBACK');
    throw error;
  }finally{
    client.release();
  }
  if(committed) return readWorkspace(pool, accountId);
}

export function createApp({pool, sessionSecret, sendLoginCode, sendInvitationSms=async()=>{}, sendInvitationEmail=async()=>({skipped:true}), invitationBaseUrl='https://saosa.ir', fileStorage=null, logger = console}){
  const handleReviewSettings=createFinanceReviewHandler({pool,sessionSecret});
  const handleHandoff=createContractHandoffHandler({pool,sessionSecret,storage:fileStorage});
  const handleFiles=createFileUploadHandler({pool,sessionSecret,storage:fileStorage});
  const handleProjectAssistant=createProjectAssistantHandler({pool,sessionSecret});
  const handleFinancialSettings=createProjectFinancialSettingsHandler({pool,sessionSecret});
  return async function app(request, response){
    try{
      const url = route(request);
      if(await handleReviewSettings(request,response,url))return;
      if(await handleHandoff(request,response,url))return;
      if(await handleFiles(request,response,url))return;
      if(await handleProjectAssistant(request,response,url))return;
      if(await handleFinancialSettings(request,response,url))return;
      if(request.method === 'GET' && url.pathname === '/api/health'){
        await pool.query('SELECT 1');
        return sendJson(response, 200, {ok: true, database: 'ready'});
      }

      if(request.method === 'POST' && url.pathname === '/api/v1/auth/otp/request'){
        const body = await readJson(request, 16 * 1024);
        const phone = normalizeIranPhone(body.phone);
        if(!phone) return sendJson(response, 400, {error: 'invalid_phone'});

        const recent = await pool.query(
          `SELECT count(*)::int AS count FROM otp_challenges
             WHERE phone = $1 AND created_at > now() - interval '15 minutes'`,
          [phone],
        );
        if(recent.rows[0].count >= 10) return sendJson(response, 429, {error: 'too_many_requests'});

        const code = createOtpCode();
        const challengeId = randomUUID();
        await pool.query(
          `INSERT INTO otp_challenges(id, phone, code_hash, expires_at, requester_ip)
           VALUES ($1, $2, $3, now() + ($5 * interval '1 second'), $4)`,
          [challengeId, phone, hashOtp(phone, code, sessionSecret), requestIp(request),OTP_LIFETIME_SECONDS],
        );
        try{
          await sendLoginCode(phone, code);
        }catch(error){
          await pool.query('DELETE FROM otp_challenges WHERE id = $1', [challengeId]);
          throw error;
        }
        const client = await pool.connect();
        try{
          await client.query('BEGIN');
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [phone]);
          await client.query(
            'UPDATE otp_challenges SET consumed_at = now() WHERE phone = $1 AND id <> $2 AND consumed_at IS NULL',
            [phone, challengeId],
          );
          await client.query('UPDATE otp_challenges SET consumed_at = NULL WHERE id = $1', [challengeId]);
          await client.query('COMMIT');
        }catch(error){
          await client.query('ROLLBACK');
          throw error;
        }finally{
          client.release();
        }
        return sendJson(response, 202, {ok:true,expiresIn:OTP_LIFETIME_SECONDS});
      }

      if(request.method === 'POST' && url.pathname === '/api/v1/auth/otp/verify'){
        const body = await readJson(request, 16 * 1024);
        const phone = normalizeIranPhone(body.phone);
        const code = String(body.code || '').trim();
        if(!phone || !/^\d{6}$/.test(code)) return sendJson(response, 400, {error: 'invalid_credentials'});

        const client = await pool.connect();
        try{
          await client.query('BEGIN');
          const found = await client.query(
            `SELECT id, code_hash, attempts_left FROM otp_challenges
               WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now()
               ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [phone],
          );
          const challenge = found.rows[0];
          if(!challenge || challenge.attempts_left <= 0 ||
             !constantTimeEqual(challenge.code_hash, hashOtp(phone, code, sessionSecret))){
            if(challenge){
              await client.query(
                'UPDATE otp_challenges SET attempts_left = greatest(attempts_left - 1, 0) WHERE id = $1',
                [challenge.id],
              );
            }
            await client.query('COMMIT');
            return sendJson(response, 401, {error: 'invalid_or_expired_code'});
          }

          await client.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [challenge.id]);
          const account = await client.query(
            `INSERT INTO accounts(id, phone) VALUES ($1, $2)
             ON CONFLICT (phone) DO UPDATE SET updated_at = now()
             RETURNING id`,
            [randomUUID(), phone],
          );
          const pendingInvitations=await client.query(
            `SELECT count(*)::int AS count FROM project_invitations
              WHERE phone=$1 AND status='invited' AND expires_at>now()`,[phone],
          );
          const token = randomBytes(32).toString('base64url');
          await client.query(
            `INSERT INTO sessions(token_hash, account_id, expires_at)
             VALUES ($1, $2, now() + interval '30 days')`,
            [hashToken(token, sessionSecret), account.rows[0].id],
          );
          await client.query('COMMIT');
          return sendJson(response, 200, {token, accountId:account.rows[0].id, expiresIn:2592000, pendingInvitationCount:pendingInvitations.rows[0]?.count || 0});
        }catch(error){
          await client.query('ROLLBACK');
          throw error;
        }finally{
          client.release();
        }
      }

      const accountInviteRoute=accountInvitationRoute(url.pathname);
      if(accountInviteRoute){
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId) return sendJson(response,401,{error:'unauthorized'});
        if(accountInviteRoute.action==='list' && request.method==='GET'){
          const invitations=await pool.query(
            `SELECT i.id,i.project_id,p.payload->>'name' AS project_name,i.created_at,i.expires_at
               FROM project_invitations i
               JOIN accounts a ON a.id=$1 AND a.phone=i.phone
               JOIN projects p ON p.id=i.project_id
              WHERE i.status='invited' AND i.expires_at>now()
              ORDER BY i.created_at DESC`,[accountId],
          );
          return sendJson(response,200,{items:invitations.rows.map(item=>({
            id:item.id,projectId:item.project_id,projectName:item.project_name || 'پروژه',
            createdAt:item.created_at,expiresAt:item.expires_at,
          }))});
        }
        if(accountInviteRoute.action==='accept' && request.method==='POST'){
          const client=await pool.connect();
          try{
            await client.query('BEGIN');
            const accepted=await acceptAccountInvitation(client,accountId,accountInviteRoute.invitationId);
            if(!accepted){await client.query('ROLLBACK');return sendJson(response,404,{error:'invitation_not_found'});}
            await client.query('COMMIT');
            return sendJson(response,200,accepted);
          }catch(error){await client.query('ROLLBACK');throw error;}
          finally{client.release();}
        }
        return sendJson(response,405,{error:'method_not_allowed'});
      }

      const inviteRoute=invitationRoute(url.pathname);
      if(inviteRoute && ['POST','DELETE'].includes(request.method)){
        if(!PROJECT_ID_PATTERN.test(inviteRoute.projectId)) return sendJson(response,400,{error:'invalid_project'});
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId) return sendJson(response,401,{error:'unauthorized'});
        const owner=await pool.query(
          `SELECT p.id, p.payload, a.phone FROM projects p JOIN accounts a ON a.id = p.owner_account_id
            WHERE p.id = $1 AND p.owner_account_id = $2`,[inviteRoute.projectId,accountId],
        );
        if(!owner.rowCount) return sendJson(response,403,{error:'forbidden_project'});

        if(request.method==='DELETE'){
          const cancelPhone=normalizeIranPhone((await readJson(request,16*1024)).phone);
          if(inviteRoute.action==='create' && !cancelPhone) return sendJson(response,400,{error:'invalid_phone'});
          const client=await pool.connect();
          try{
            await client.query('BEGIN');
            const cancelled=await client.query(
              `UPDATE project_invitations SET status='revoked',updated_at=now()
                WHERE project_id=$2 AND status='invited'
                  AND (($1::uuid IS NOT NULL AND id=$1::uuid) OR ($3::varchar IS NOT NULL AND phone=$3))
                RETURNING id,phone`,
              [inviteRoute.invitationId || null,inviteRoute.projectId,cancelPhone],
            );
            if(!cancelled.rowCount && !cancelPhone){await client.query('ROLLBACK');return sendJson(response,404,{error:'invitation_not_found'});}
            const cancelledPhone=cancelled.rows[0]?.phone || cancelPhone;
            const project=await client.query('SELECT payload FROM projects WHERE id=$1 FOR UPDATE',[inviteRoute.projectId]);
            const payload=project.rows[0]?.payload || {};
            if(Array.isArray(payload.projectMembers)){
              payload.projectMembers=payload.projectMembers.filter(item=>item?.mobile!==cancelledPhone);
              await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[inviteRoute.projectId,JSON.stringify(payload)]);
            }
            await client.query('COMMIT');
            return sendJson(response,200,{id:cancelled.rows[0]?.id || null,status:'revoked',phone:cancelledPhone});
          }catch(error){await client.query('ROLLBACK');throw error;}
          finally{client.release();}
        }

        if(request.method!=='POST') return sendJson(response,405,{error:'method_not_allowed'});

        if(inviteRoute.action==='create'){
          const body=await readJson(request,64*1024);
          const phone=normalizeIranPhone(body.phone);if(!phone) return sendJson(response,400,{error:'invalid_phone'});
          const email=normalizeEmail(body.email);if(email===null) return sendJson(response,400,{error:'invalid_email'});
          if(phone===owner.rows[0].phone) return sendJson(response,409,{error:'project_owner'});
          const member=await pool.query(
            `SELECT m.status,m.account_id, ${acceptedMembership} AS accepted FROM project_memberships m JOIN accounts a ON a.id=m.account_id
              JOIN project_roles r ON r.id=m.role_id AND r.project_id=m.project_id
              WHERE m.project_id=$1 AND a.phone=$2 LIMIT 1`,[inviteRoute.projectId,phone],
          );
          if(member.rowCount){
            const projectMembers=owner.rows[0].payload?.projectMembers;
            const listed=Array.isArray(projectMembers) && projectMembers.some(item=>item?.mobile===phone && item?.status!=='deleted');
            if(listed && member.rows[0].accepted) return sendJson(response,409,{error:member.rows[0].status==='active'?'already_member':'inactive_member'});
            if(!listed) await pool.query(
              `DELETE FROM project_memberships WHERE project_id=$1 AND account_id=$2`,
              [inviteRoute.projectId,member.rows[0].account_id],
            );
          }
          await pool.query(
            `UPDATE project_invitations SET status='revoked',updated_at=now()
              WHERE project_id=$1 AND phone=$2 AND status='invited' AND expires_at<=now()`,
            [inviteRoute.projectId,phone],
          );
          const duplicate=await pool.query(
            `SELECT id,permissions,expires_at FROM project_invitations
              WHERE project_id=$1 AND phone=$2 AND status='invited' AND expires_at>now() LIMIT 1`,
            [inviteRoute.projectId,phone],
          );
          if(duplicate.rowCount){
            const existing=duplicate.rows[0];
            return sendJson(response,200,{id:existing.id,status:'invited',expiresAt:existing.expires_at,permissions:existing.permissions,alreadyInvited:true});
          }
          const id=randomUUID();const rawToken=randomBytes(32).toString('base64url');
          const projectName=String(owner.rows[0].payload?.name || owner.rows[0].payload?.title || body.projectName || 'پروژه').slice(0,100);
          const inserted=await pool.query(
            `INSERT INTO project_invitations(id,project_id,phone,email,first_name,last_name,role_key,permissions,token_hash,status,invited_by,expires_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,'invited',$10,now()+($11 || ' days')::interval)
             RETURNING id,expires_at`,
            [id,inviteRoute.projectId,phone,email||null,String(body.firstName||'').trim().slice(0,100),String(body.lastName||'').trim().slice(0,100),String(body.role||'member').slice(0,48),JSON.stringify(body.permissions||{}),hashToken(rawToken,sessionSecret),accountId,String(INVITATION_LIFETIME_DAYS)],
          );
          const acceptUrl=`${invitationBaseUrl.replace(/\/$/,'')}/#/invite/${encodeURIComponent(rawToken)}`;
          let smsSent=false;let emailSent=false;
          try{await sendInvitationSms({phone,projectName});smsSent=true;await pool.query('UPDATE project_invitations SET sms_sent_at=now() WHERE id=$1',[id]);}
          catch(error){logger.warn?.('invitation SMS delivery failed',{invitationId:id,error:error.message});}
          if(email){
            try{const delivery=await sendInvitationEmail({email,projectName,acceptUrl});emailSent=!delivery?.skipped;if(emailSent)await pool.query('UPDATE project_invitations SET email_sent_at=now() WHERE id=$1',[id]);}
            catch(error){logger.warn?.('invitation email delivery failed',{invitationId:id,error:error.message});}
          }
          return sendJson(response,201,{id:inserted.rows[0].id,status:'invited',expiresAt:inserted.rows[0].expires_at,smsSent,emailSent});
        }

        const invitation=await pool.query(
          `SELECT * FROM project_invitations WHERE id=$1 AND project_id=$2 AND status='invited'`,
          [inviteRoute.invitationId,inviteRoute.projectId],
        );
        if(!invitation.rowCount) return sendJson(response,404,{error:'invitation_not_found'});
        const item=invitation.rows[0];const rawToken=randomBytes(32).toString('base64url');
        const retryAfter=invitationResendRetryAfter(item.sms_sent_at);
        if(retryAfter>0){
          response.setHeader('Retry-After',String(retryAfter));
          return sendJson(response,429,{error:'invitation_recently_sent',retryAfter});
        }
        const projectName=String(owner.rows[0].payload?.name || owner.rows[0].payload?.title || 'پروژه').slice(0,100);
        const acceptUrl=`${invitationBaseUrl.replace(/\/$/,'')}/#/invite/${encodeURIComponent(rawToken)}`;
        let smsSent=false;let emailSent=false;
        try{await sendInvitationSms({phone:item.phone,projectName});smsSent=true;}
        catch(error){logger.warn?.('invitation SMS resend failed',{invitationId:item.id,error:error.message});}
        if(item.email){try{const delivery=await sendInvitationEmail({email:item.email,projectName,acceptUrl});emailSent=!delivery?.skipped;}catch(error){logger.warn?.('invitation email resend failed',{invitationId:item.id,error:error.message});}}
        const resent=await pool.query(
          `UPDATE project_invitations SET token_hash=$2,expires_at=now()+($3 || ' days')::interval,sms_sent_at=CASE WHEN $4 THEN now() ELSE sms_sent_at END,email_sent_at=CASE WHEN $5 THEN now() ELSE email_sent_at END,updated_at=now()
            WHERE id=$1 RETURNING id,expires_at`,[item.id,hashToken(rawToken,sessionSecret),String(INVITATION_LIFETIME_DAYS),smsSent,emailSent],
        );
        return sendJson(response,200,{id:resent.rows[0].id,status:'invited',expiresAt:resent.rows[0].expires_at,smsSent,emailSent});
      }

      const goods=/^\/api\/v1\/projects\/([^/]+)\/goods$/.exec(url.pathname);
      if(goods){
        const id=decodeURIComponent(goods[1]);
        if(!PROJECT_ID_PATTERN.test(id))return sendJson(response,400,{error:'invalid_project'});
        const account=await authenticate(request,pool,sessionSecret);
        if(!account)return sendJson(response,401,{error:'unauthorized'});
        return await catalogRequest(pool,request,response,account,id,modulePermissions,url);
      }

      const adminAccessRoute=/^\/api\/v1\/projects\/([^/]+)\/admin-access$/.exec(url.pathname);
      if(adminAccessRoute && request.method==='PATCH'){
        const projectId=decodeURIComponent(adminAccessRoute[1]);
        if(!PROJECT_ID_PATTERN.test(projectId))return sendJson(response,400,{error:'invalid_project'});
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId)return sendJson(response,401,{error:'unauthorized'});
        const body=await readJson(request,64*1024);
        const levels=body?.permissions;
        const allowedLevels=['none','view','edit','create','full'];
        if(!levels || typeof levels!=='object' || Array.isArray(levels) ||
          !Object.keys(levels).length || Object.values(levels).some(level=>!allowedLevels.includes(level))){
          return sendJson(response,400,{error:'invalid_permissions'});
        }
        const permissions=Object.values(levels).every(level=>level==='full')
          ? DEFAULT_ROLES[0][2] : {...invitationAccess(levels),adminAccess:true};
        const saved=await pool.query(
          `UPDATE project_roles r SET permissions=$3::jsonb,updated_at=now()
            FROM projects p,project_memberships m
            WHERE p.id=$1 AND p.owner_account_id=$2 AND m.project_id=p.id AND m.account_id=$2
              AND m.status='active' AND r.id=m.role_id AND r.project_id=p.id AND r.role_key='owner'
            RETURNING r.role_key,r.permissions`,
          [projectId,accountId,JSON.stringify(permissions)],
        );
        if(!saved.rowCount)return sendJson(response,403,{error:'forbidden_project'});
        const row=saved.rows[0];
        return sendJson(response,200,{access:workspaceAccess(row.role_key,row.permissions)});
      }

      const memberEditRoute=memberRoute(url.pathname);
      if(memberEditRoute?.mobile && request.method==='DELETE'){
        if(!PROJECT_ID_PATTERN.test(memberEditRoute.projectId)) return sendJson(response,400,{error:'invalid_project'});
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId) return sendJson(response,401,{error:'unauthorized'});
        const phone=normalizeIranPhone(memberEditRoute.mobile);if(!phone) return sendJson(response,400,{error:'invalid_phone'});
        const owner=await pool.query('SELECT id FROM projects WHERE id=$1 AND owner_account_id=$2',[memberEditRoute.projectId,accountId]);
        if(!owner.rowCount) return sendJson(response,403,{error:'forbidden_project'});
        const removed=await pool.query(
          `DELETE FROM project_memberships m USING accounts a
            WHERE m.project_id=$1 AND m.account_id=a.id AND a.phone=$2 RETURNING m.account_id`,
          [memberEditRoute.projectId,phone],
        );
        if(!removed.rowCount) return sendJson(response,404,{error:'member_not_found'});
        return sendJson(response,200,{mobile:phone,status:'deleted'});
      }
      if(memberEditRoute && request.method==='PATCH'){
        if(!PROJECT_ID_PATTERN.test(memberEditRoute.projectId)) return sendJson(response,400,{error:'invalid_project'});
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId) return sendJson(response,401,{error:'unauthorized'});
        const body=await readJson(request,64*1024);
        const phone=normalizeIranPhone(body.mobile);if(!phone) return sendJson(response,400,{error:'invalid_phone'});
        const permissions=body.permissions && typeof body.permissions==='object' && !Array.isArray(body.permissions)?body.permissions:{};
        const status=body.status==='inactive'?'inactive':'active';
        const owner=await pool.query('SELECT id FROM projects WHERE id=$1 AND owner_account_id=$2',[memberEditRoute.projectId,accountId]);
        if(!owner.rowCount) return sendJson(response,403,{error:'forbidden_project'});

        const client=await pool.connect();
        try{
          await client.query('BEGIN');
          const invitation=await client.query(
            `UPDATE project_invitations SET role_key=$3,permissions=$4::jsonb,updated_at=now()
              WHERE project_id=$1 AND phone=$2
              RETURNING id,status`,
            [memberEditRoute.projectId,phone,String(body.role||'member').slice(0,48),JSON.stringify(permissions)],
          );
          const membership=await client.query(
            `SELECT m.role_id,m.account_id FROM project_memberships m JOIN accounts a ON a.id=m.account_id
              JOIN project_roles r ON r.id=m.role_id AND r.project_id=m.project_id
              WHERE m.project_id=$1 AND a.phone=$2 AND ${acceptedMembership} FOR UPDATE OF m`,
            [memberEditRoute.projectId,phone],
          );
          if(membership.rowCount){
            await client.query(
              `UPDATE project_roles SET display_name=$2,permissions=$3::jsonb,updated_at=now() WHERE id=$1`,
              [membership.rows[0].role_id,String(body.role||'member').slice(0,48),JSON.stringify(invitationAccess(permissions))],
            );
            await client.query(
              `UPDATE project_memberships SET status=$3,updated_at=now()
                WHERE project_id=$1 AND account_id=$2`,
              [memberEditRoute.projectId,membership.rows[0].account_id,status],
            );
          }else if(!invitation.rowCount){
            await client.query('ROLLBACK');
            return sendJson(response,404,{error:'member_not_found'});
          }
          const project=await client.query('SELECT payload FROM projects WHERE id=$1 FOR UPDATE',[memberEditRoute.projectId]);
          const payload=project.rows[0]?.payload || {};
          const member={...body,mobile:phone,status:membership.rowCount?status:'invited',permissions};
          if(Array.isArray(payload.projectMembers)){
            payload.projectMembers=payload.projectMembers.map(item=>item?.mobile===phone?{...item,...member}:item);
            await client.query('UPDATE projects SET payload=$2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[memberEditRoute.projectId,JSON.stringify(payload)]);
          }
          await client.query('COMMIT');
          return sendJson(response,200,{member,access:invitationAccess(permissions)});
        }catch(error){
          await client.query('ROLLBACK');throw error;
        }finally{client.release();}
      }

      const warehouseRoute=/^\/api\/v1\/projects\/([^/]+)\/warehouse\/requests$/.exec(url.pathname);
      if(warehouseRoute && request.method==='GET'){
        const accountId=await authenticate(request,pool,sessionSecret);
        if(!accountId)return sendJson(response,401,{error:'unauthorized'});
        const projectId=decodeURIComponent(warehouseRoute[1]);
        const [row]=(await visibleProjects(pool,accountId,projectId)).rows;
        if(!row || !canReadWarehouse(workspaceAccess(row.role_key,row.permissions),row.payload.settings)){
          return sendJson(response,403,{error:'forbidden'});
        }
        const project=flattenProjectTasks(row.payload);
        const requests=warehouseRequests(collectShoppingItems(project),policyOf(project.settings));
        return sendJson(response,200,{requests});
      }

      if(url.pathname === '/api/v1/workspace'){
        const token=bearerToken(request);
        if(/^saosa_assistant_[a-f0-9]{64}$/.test(token||'')){
          return await handleAssistantWorkspace(pool,sessionSecret,request,response,url);
        }
        const accountId = await authenticate(request, pool, sessionSecret);
        if(!accountId) return sendJson(response, 401, {error: 'unauthorized'});
        if(request.method === 'GET') return sendJson(response, 200, await readWorkspace(pool, accountId));
        if(request.method === 'PUT'){
          const body = await readJson(request);
          const snapshot = normalizeWorkspaceSnapshot(body.snapshot);
          if(!snapshot) return sendJson(response, 400, {error: 'invalid_workspace'});
          return sendJson(response, 200, await saveWorkspace(pool, accountId, snapshot));
        }
      }

      if(url.pathname === '/api/v1/notebook'){
        const accountId = await authenticate(request, pool, sessionSecret);
        if(!accountId) return sendJson(response, 401, {error: 'unauthorized'});
        if(request.method === 'GET') return sendJson(response, 200, await readAccountNotebook(pool, accountId));
        if(request.method === 'PUT'){
          const body = await readJson(request);
          const notebook = normalizeAccountNotebook(body.notebook);
          if(!notebook) return sendJson(response, 400, {error: 'invalid_notebook'});
          try{
            return sendJson(response, 200, await saveAccountNotebook(pool, accountId, notebook, body.expectedRevision));
          }catch(error){
            if(error.statusCode === 409) return sendJson(response, 409, {error: 'revision_conflict', revision: error.revision});
            throw error;
          }
        }
      }

      const scope = snapshotScope(url.pathname);
      if(scope){
        const accountId = await authenticate(request, pool, sessionSecret);
        if(!accountId) return sendJson(response, 401, {error: 'unauthorized'});

        if(request.method === 'GET'){
          const result = await pool.query(
            `SELECT scope, revision, payload, source, updated_at
               FROM app_snapshots WHERE account_id = $1 AND scope = $2`,
            [accountId, scope],
          );
          if(!result.rowCount) return sendJson(response, 404, {error: 'not_found'});
          return sendJson(response, 200, result.rows[0]);
        }

        if(request.method === 'PUT'){
          const body = await readJson(request);
          if(!body || !['object'].includes(typeof body.payload) || body.payload === null){
            return sendJson(response, 400, {error: 'payload_must_be_object_or_array'});
          }
          const expectedRevision = Number(body.expectedRevision || 0);
          const client = await pool.connect();
          try{
            await client.query('BEGIN');
            const current = await client.query(
              `SELECT revision FROM app_snapshots
                 WHERE account_id = $1 AND scope = $2 FOR UPDATE`,
              [accountId, scope],
            );
            const revision = Number(current.rows[0]?.revision || 0);
            if(expectedRevision !== revision){
              await client.query('ROLLBACK');
              return sendJson(response, 409, {error: 'revision_conflict', revision});
            }
            const saved = await client.query(
              `INSERT INTO app_snapshots(account_id, scope, revision, payload, source)
               VALUES ($1, $2, 1, $3::jsonb, $4)
               ON CONFLICT (account_id, scope) DO UPDATE
                 SET revision = app_snapshots.revision + 1,
                     payload = EXCLUDED.payload,
                     source = EXCLUDED.source,
                     updated_at = now()
               RETURNING scope, revision, updated_at`,
              [accountId, scope, JSON.stringify(body.payload), String(body.source || 'browser').slice(0, 32)],
            );
            await client.query('COMMIT');
            return sendJson(response, 200, saved.rows[0]);
          }catch(error){
            await client.query('ROLLBACK');
            throw error;
          }finally{
            client.release();
          }
        }
      }

      return sendJson(response, 404, {error: 'not_found'});
    }catch(error){
      logger.error('api request failed', error);
      return sendJson(response, error.statusCode || 500, {error: error.statusCode ? error.message : 'internal_error'});
    }
  };
}
