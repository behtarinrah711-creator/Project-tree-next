import {purchaseStageTree} from './branchingPolicy.js';
import {policyOf,purchaseIssue,needsQuoteReview} from './purchasePolicy.js';
import { purchaseOrderApprovalRequired, validatePurchaseOrder } from './purchaseOrder.js';
import { validatePurchaseItems } from './purchaseItems.js';
import { workFormHistoryEntry } from './workFormHistory.js';
import {hasWorkTaskContract} from '../deleteGuard.js';
import {currentExecutionActor} from '../../modules/wbs/executionActor.js';
import {canWriteProjectModule,projectPermissionState} from '../../modules/roleManagement/permissionState.js';
import { uid } from '../../data/projectFactories.js';
import { contactRepository } from '../../data/contactRepository.js';
import { workTaskRepository } from '../../data/workTaskRepository.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import { FOLLOW_UP_WORK_TYPE, ODD_JOB_TYPES, WORK_TYPES } from './normalize.js';
import { TASK_PRIORITIES, activeWorkTasks, executionApproverIds, inheritSubworkFields, normalizeWorkTask, workTaskProgress } from './workTaskModel.js';
import { validatePredecessors } from './scheduling.js';
import { projectRepository } from '../../data/projectRepository.js';
import { cardFundingKey, placeCardFunding, refreshTaskFunding } from './fundingReceipts.js';
import { activityRepository } from '../../data/activityRepository.js';
import { linkedWorkTaskContract, syncContractFromWorkTask } from './workTaskContractSync.js';

function publish(projectId){
  if(typeof window !== 'undefined'){
    markDirty(projectId);
    persist({ local:false });
  }
}

function validDateRange(start, end){
  if(!start && !end) return true;
  return /^\d{4}\/\d{2}\/\d{2}$/.test(start) && /^\d{4}\/\d{2}\/\d{2}$/.test(end) && end >= start;
}

function validate(projectId, workId, input, previous, fields=null){
  const check=(...keys)=>!fields || keys.some(key=>fields.has(key));
  const title = String(input?.title || '').trim();
  const weight = Number(input?.weight);
  const assigneeContactId = String(input?.assigneeContactId || '');
  const counterpartyContactId = String(input?.counterpartyContactId || '');
  const contractorContactId = String(input?.contractorContactId || '');
  const executionApproverContactIds=executionApproverIds(input);
  const approvalContactId=executionApproverContactIds[0]||'';
  const activityId = input.type === FOLLOW_UP_WORK_TYPE ? '' : String(input?.activityId || '');
  const contractTemplateId=String(input?.contractTemplateId || '');
  if(check('hasContract','contractTemplateId') && input.hasContract && contractTemplateId && !(projectRepository.find(projectId)?.contractTemplates || []).some(t=>!t.trashed && String(t.id)===contractTemplateId)) return {ok:false,code:'contract_template'};
  const contractApproverContactIds=[...new Set((Array.isArray(input?.contractApproverContactIds)?input.contractApproverContactIds:[]).map(String).filter(Boolean))];
  if(check('hasContract','contractApproverContactIds') && input.hasContract && contractApproverContactIds.some(id=>{const contact=contactRepository.get(projectId,id);return !contact || contact.trashed;}))return {ok:false,code:'approver'};
  if(check('title') && !title) return { ok:false, code:'title' };
  if(check('type') && !input.isSubwork && input?.type !== '' && !WORK_TYPES.includes(input?.type)) return { ok:false, code:'type' };
  if(check('priority') && !TASK_PRIORITIES.includes(input?.priority)) return { ok:false, code:'priority' };
  if(check('weight') && (!Number.isFinite(weight) || weight <= 0)) return { ok:false, code:'weight' };
  for(const key of ['assigneeContactIds','financeContactIds']){
    if(!check(key))continue;
    const ids=input[key];
    if(ids!==undefined && (!Array.isArray(ids) || ids.some(id=>{
      const contact=contactRepository.get(projectId,id);
      return !contact || contact.trashed;
    })))return {ok:false,code:'assignee'};
  }
  if(check('assigneeContactId') && assigneeContactId && !contactRepository.get(projectId, assigneeContactId)) return { ok:false, code:'assignee' };
  if(check('counterpartyContactId') && counterpartyContactId && !contactRepository.get(projectId, counterpartyContactId)) return { ok:false, code:'counterparty' };
  if(check('contractorContactId') && contractorContactId && !contactRepository.get(projectId, contractorContactId)) return { ok:false, code:'contractor' };
  if(check('executionApproverContactIds') && executionApproverContactIds.some(id=>{const contact=contactRepository.get(projectId,id);return !contact || contact.trashed;})) return { ok:false, code:'approver' };
  if(check('activityId') && activityId && !activityRepository.get(projectId, activityId)) return { ok:false, code:'activity' };
  if(!fields && input.scheduleMode==='auto' && (!Number.isInteger(input.scheduleDuration)||input.scheduleDuration<1
    || (!input.isSubwork && (!input.scheduleStart || !input.scheduleEnd)) || !input.predecessorIds?.length))return {ok:false,code:'automatic_schedule'};
  if(!fields && !validDateRange(input.scheduleStart || '', input.scheduleEnd || '')) return { ok:false, code:'dates' };
  if(!fields && workId && !workTaskRepository.work(projectId, workId)) return { ok:false, code:'work' };
  const purchaseChanged=check('type','purchaseRecord','purchaseItems','purchaseQuote','purchaseOrder','counterpartyContactId','hasPreInvoice','executionApproverContactIds');
  const purchaseItems=purchaseChanged && input.type==='خرید' && input.purchaseItems!==undefined
    ? validatePurchaseItems(input.purchaseItems) : null;
  if(purchaseItems && !purchaseItems.ok)return {ok:false,code:'purchase_items'};
  if(purchaseChanged && input.type==='خرید'){
    const code=validatePurchaseOrder(input,projectId,input.id);
    if(code)return {ok:false,code};
    const rules=policyOf(projectRepository.find(projectId)?.settings);
    if(input.hasPreInvoice && input.purchaseQuote && needsQuoteReview(input,rules) && !executionApproverContactIds.length)return {ok:false,code:'purchase_quote_approver'};
    if(purchaseIssue(input,rules))return {ok:false,code:'purchase_required'};
    if(purchaseOrderApprovalRequired(input,previous,rules))return {ok:false,code:'purchase_quote_approval_required'};
  }
  return { ok:true, value:{ ...input, ...(purchaseItems && {purchaseItems:purchaseItems.items}), title, weight, assigneeContactId, counterpartyContactId, contractorContactId,
    contractTemplateId:input.hasContract ? contractTemplateId : '',
    activityId, activityIds:activityId ? [activityId] : [], activities:activityId ? [activityId] : [],
    requiresManagementApproval:Boolean(approvalContactId),
    approvalContactId, ...(Array.isArray(input.executionApproverContactIds)?{executionApproverContactIds}:{}), contractApproverContactIds,
  } };
}

function syncWorkCompletion(projectId, workId){
  const work = workTaskRepository.work(projectId, workId);
  const progress = workTaskProgress(work);
  if(progress == null) return;
  workTaskRepository.mutate(projectId, workId, current => ({
    ...current,
    progress,
    done:progress === 100,
    status:progress === 100 ? 'completed' : (progress > 0 ? 'in_progress' : 'not_started'),
    completedAt:progress === 100 ? (current.completedAt || Date.now()) : null,
  }));
}

function predecessorIds(value){
  return [...new Set((Array.isArray(value) ? value : []).map(String).filter(Boolean))];
}

function oddJobHistory(projectId,work,type,at){
  const actor=currentExecutionActor(projectRepository.find(projectId),globalThis.window||{});
  const history=[...(work.executionHistory||[])];
  if(type!=='odd_job_created' && work.createdAt && !history.some(entry=>entry.type==='odd_job_created')){
    history.unshift({id:uid(),type:'odd_job_created',at:work.createdAt,actor:work.createdBy});
  }
  history.push({id:uid(),type,at,actor});
  return history;
}

export function saveIndependentPurchase(projectId,draft,existing){
  if(!canWriteProjectModule(projectId,'execution:shopping'))return {ok:false,code:'forbidden'};
  const level=projectPermissionState(projectId,['execution:shopping']).levels['execution:shopping'];
  if((!existing && level==='edit') || (!existing && draft.fromOddJobs && !canWriteProjectModule(projectId,'execution:today')))
    return {ok:false,code:'forbidden'};
  const project=projectRepository.find(projectId);
  const old=project?.standaloneWorks?.find(row=>row.id===draft.id);
  if(!project || (existing?(!old || old.trashed || old.type!=='خرید' || old.updatedAt!==existing.updatedAt):old))
    return {ok:false,code:'conflict'};
  if(draft.type!=='خرید' || !/^oddjob-[a-z0-9]+$/.test(draft.id) ||
    purchaseIssue(draft,policyOf(project.settings),false,projectId))return {ok:false,code:'purchase_required'};
  const checked=validate(projectId,null,draft,old);
  if(!checked.ok)return checked;
  const now=Date.now();
  const history=oddJobHistory(projectId,old||{},old?'odd_job_edited':'odd_job_created',now);
  if(old){
    const entry=history.at(-1);
    const change=workFormHistoryEntry(project,old,checked.value,entry.actor,now);
    if(change)entry.reason=change.reason;
  }
  const task=normalizeWorkTask({...old,...checked.value,amount:draft.purchaseRecord?.total||draft.purchaseQuote?.amount||0,
    createdAt:old?.createdAt||now,updatedAt:now,executionHistory:history});
  const saved=projectRepository.updateProject(projectId,current=>({...current,standaloneWorks:old
    ?current.standaloneWorks.map(row=>row.id===task.id?task:row):[...(current.standaloneWorks||[]),task]}));
  if(!saved)return {ok:false,code:'persist'};
  publish(projectId);
  return {ok:true,task};
}

export function createStandaloneWork(projectId,draft,clock=Date.now){
  if(!canWriteProjectModule(projectId,'execution:today'))return {ok:false,code:'forbidden'};
  if(!ODD_JOB_TYPES.includes(draft.oddJobType) || !/^oddjob-[a-z0-9]+$/.test(draft.id)
    || !Number.isFinite(draft.amount) || draft.amount<0)return {ok:false,code:'invalid'};
  if(draft.expenseApproverContactId && !contactRepository.get(projectId,draft.expenseApproverContactId))return {ok:false,code:'approver'};
  const start=draft.scheduleStart||draft.dueDate||'';
  const end=draft.scheduleEnd||draft.dueDate||start;
  const checked=validate(projectId,null,{
    title:draft.title,type:'',weight:1,priority:draft.priority,assigneeContactId:draft.assigneeContactId,
    scheduleMode:draft.scheduleMode||'manual',scheduleDuration:draft.scheduleDuration||0,
    predecessorIds:draft.predecessorIds||[],dependencies:draft.dependencies||[],
    scheduleStart:start,scheduleEnd:end,amount:draft.amount,
  });
  if(!checked.ok)return checked;
  const now=clock();
  const task=normalizeWorkTask({...checked.value,id:draft.id,description:String(draft.description||'').trim(),oddJobType:draft.oddJobType,linkedWbsId:String(draft.linkedWbsId||''),
    scheduleStart:start,scheduleEnd:end,dueDate:end,
    expenseApproverContactId:draft.expenseApproverContactId,
    expenseApprovalStatus:draft.expenseApproverContactId?'pending':null,
    invoices:(draft.invoices||[]).filter(file=>file.category==='oddjob-invoices' && file.projectId===projectId && file.recordId===draft.id),
    executionHistory:oddJobHistory(projectId,{},'odd_job_created',now),createdAt:now,updatedAt:now});
  const saved=projectRepository.updateProject(projectId,project=>(project.standaloneWorks||[]).some(work=>work.id===task.id)?project:({...project,standaloneWorks:[...(project.standaloneWorks||[]),task]}));
  if(!saved)return {ok:false,code:'persist'};
  publish(projectId);
  return {ok:true,task};
}

export function updateStandaloneWork(projectId,draft,clock=Date.now){
  if(!canWriteProjectModule(projectId,'execution:today'))return {ok:false,code:'forbidden'};
  if(!ODD_JOB_TYPES.includes(draft.oddJobType) || !/^oddjob-[a-z0-9]+$/.test(draft.id))return {ok:false,code:'invalid'};
  const start=draft.scheduleStart||'';
  const end=draft.scheduleEnd||start;
  const checked=validate(projectId,null,{
    title:draft.title,type:'',weight:1,priority:draft.priority,assigneeContactId:draft.assigneeContactId,
    scheduleMode:draft.scheduleMode||'manual',scheduleDuration:draft.scheduleDuration||0,
    predecessorIds:draft.predecessorIds||[],dependencies:draft.dependencies||[],
    scheduleStart:start,scheduleEnd:end,amount:Number(draft.amount)||0,
  });
  if(!checked.ok)return checked;
  const now=clock();
  let found=false;
  const saved=projectRepository.updateProject(projectId,project=>{
    const works=project.standaloneWorks||[];
    if(!works.some(work=>work.id===draft.id && !work.trashed))return project;
    found=true;
    return {...project,standaloneWorks:works.map(work=>work.id===draft.id?{...work,...checked.value,
      linkedWbsId:String(draft.linkedWbsId??work.linkedWbsId??''),
      invoices:(draft.invoices??work.invoices??[]).filter(file=>file.category==='oddjob-invoices' && file.projectId===projectId && file.recordId===draft.id),
      description:String(draft.description||'').trim(),oddJobType:draft.oddJobType,scheduleStart:start,scheduleEnd:end,dueDate:end,expenseApproverContactId:draft.expenseApproverContactId||'',amount:Number(draft.amount)||0,executionHistory:oddJobHistory(projectId,work,'odd_job_edited',now),updatedAt:now}:work)};
  });
  if(!found || !saved)return {ok:false,code:'not_found'};
  publish(projectId);
  return {ok:true};
}

export function deleteStandaloneWork(projectId,id,clock=Date.now){
  if(projectPermissionState(projectId,['execution:today']).levels['execution:today']!=='full')return {ok:false,code:'forbidden'};
  const now=clock();
  let found=false;
  const saved=projectRepository.updateProject(projectId,project=>{
    const works=project.standaloneWorks||[];
    if(!works.some(work=>work.id===id && !work.trashed))return project;
    found=true;
    return {...project,standaloneWorks:works.map(work=>work.id===id?{...work,trashed:true,deletedAt:now,executionHistory:oddJobHistory(projectId,work,'odd_job_deleted',now),updatedAt:now}:work)};
  });
  if(!found || !saved)return {ok:false,code:'not_found'};
  publish(projectId);
  return {ok:true};
}

const detailKeys=new Set([
  'title','type','priority','weight','amount','assigneeContactId','assigneeContactIds',
  'financeContactIds','executionApproverContactIds','contractApproverContactIds','clearedResponsibilityRoles',
  'activityId','contractTemplateId','counterpartyContactId','contractorContactId','hasContract',
  'hasProgressReport','hasInvoice','hasPreInvoice','hasLaborPayroll','isRental','purchaseFinanceApproval',
  'purchasePaymentRoute','purchaseCustodianId','purchaseRecord','purchaseItems','purchaseQuote','purchaseOrder',
]);

export function workFormChanges(initial,draft){
  return Object.fromEntries(Object.entries(draft).filter(([key,value])=>
    JSON.stringify(initial[key])!==JSON.stringify(value)));
}

export function affectsSchedule(patch){
  // Unknown fields use the fully validated path by default.
  return Object.keys(patch).some(key=>!detailKeys.has(key));
}

export const workTaskApi = {
  list:(projectId, workId) => workTaskRepository.list(projectId, workId),
  get:(projectId, workId, taskId) => workTaskRepository.get(projectId, workId, taskId),
  create(projectId, workId, draft, clock = Date.now, promotion=null){
    let source;
    if(promotion){
      const project=projectRepository.find(projectId);
      source=project?.standaloneWorks?.find(row=>row.id===promotion.id && !row.trashed);
      const valid=nodes=>nodes.some(node=>node.id==='branch:'+workId ? node.final : valid(node.children));
      if(!source?.oddJobType || source.updatedAt!==promotion.updatedAt || source.oddJobType==='خرید فوری' ||
        draft.type==='خرید' || draft.isSubwork || !valid(purchaseStageTree(project).children) ||
        projectPermissionState(projectId,['execution:today']).levels['execution:today']!=='full' ||
        !canWriteProjectModule(projectId,'planning:tree') || !canWriteProjectModule(projectId,'planning:timeline'))
        return {ok:false,code:'promotion'};
    }
    const work = workTaskRepository.work(projectId, workId);
    const parent=draft.parentTaskId?activeWorkTasks(work).find(task=>String(task.id)===String(draft.parentTaskId)):work;
    if(draft.isSubwork && (!parent || parent.isSubwork))return {ok:false,code:'work'};
    const checked = validate(projectId, workId, inheritSubworkFields(draft,parent));
    if(!checked.ok) return checked;
    const now = clock(); const id = source?.id || uid();
    const dependencyCheck = validatePredecessors(projectRepository.find(projectId)?.tasks || [], id, draft.predecessorIds || []);
    if(!dependencyCheck.ok) return dependencyCheck;
    const firstTask = activeWorkTasks(work).length === 0;
    const firstSubwork=draft.isSubwork && !activeWorkTasks(work).some(task=>task.isSubwork && (task.parentTaskId||'')===(draft.parentTaskId||''));
    const inherited = !draft.ganttPlacement && (firstSubwork || firstTask && !draft.isSubwork) ? predecessorIds(parent?.predecessorIds) : [];
    const inheritedDependencies = inherited.length && Array.isArray(parent?.dependencies)
      ? parent.dependencies.map(row => ({ ...row }))
      : [];
    const explicitIds = predecessorIds(checked.value.predecessorIds);
    const task = normalizeWorkTask({
      ...source,
      ...checked.value,
      predecessorIds:explicitIds.length ? explicitIds : inherited,
      dependencies:explicitIds.length
        ? (checked.value.dependencies || [])
        : inheritedDependencies,
      id, workId, completed:false, completedAt:null, createdAt:now, updatedAt:now,
      ...(source && {promotedFromOddJob:source.id,oddJobRevision:source.updatedAt,completed:source.completed,completedAt:source.completedAt,createdAt:source.createdAt,
        amount:source.amount,description:source.description,invoices:source.invoices}),
    }, workId);
    const clearWorkPredecessors=!draft.isSubwork && firstTask && inherited.length > 0;
    const saved=source ? workTaskRepository.promote(projectId,workId,task,source,clearWorkPredecessors)
      : workTaskRepository.save(projectId,workId,task,{clearWorkPredecessors});
    if(!saved) return { ok:false, code:'persist' };
    syncContractFromWorkTask(projectId,workId,saved,clock);
    syncWorkCompletion(projectId, workId); publish(projectId);
    return { ok:true, task:saved };
  },
  update(projectId, workId, taskId, patch, clock = Date.now, {fromForm=false,forceSchedule=false}={}){
    const current = workTaskRepository.get(projectId, workId, taskId);
    if(!current) return { ok:false, code:'not_found' };
    const converting=fromForm && current.type!=='خرید' && patch.type==='خرید';
    if(converting){
      // A type switch never rewrites dates, dependencies, baselines or placement.
      patch=Object.fromEntries(Object.entries(patch).filter(([key])=>detailKeys.has(key)));
    }
    const partial=converting || (fromForm && !forceSchedule && !affectsSchedule(patch));
    const fields=partial?new Set(Object.keys(patch)):null;
    const changed=(...keys)=>!partial || keys.some(key=>fields.has(key));
    if(partial && !fields.size)return {ok:true,task:current,unchanged:true};
    if(partial && changed('amount') && (!Number.isFinite(patch.amount)||patch.amount<0))return {ok:false,code:'amount'};
    const updated=patch.updatedSchedule;
    if(updated && ([updated.duration,updated.remainingDuration].some(value=>
      value!==undefined && (!Number.isInteger(value)||value<1||value>99999)) ||
      (updated.start!==undefined && !validDateRange(updated.start,updated.start))))return {ok:false,code:'dates'};
    if(current.completionState==='pending_approval' && Array.isArray(patch.executionApproverContactIds)
      && JSON.stringify(executionApproverIds(current))!==JSON.stringify(executionApproverIds(patch)))
      return {ok:false,code:'approver'};
    const contractChange=changed('hasContract','contractTemplateId','contractApproverContactIds',
      'counterpartyContactId','activityId','title','financeContactIds','type');
    const linkedContract=contractChange?linkedWorkTaskContract(projectId,workId,taskId):null;
    const currentTemplateId=String(current.contractTemplateId || linkedContract?.templateId || '');
    const work=workTaskRepository.work(projectId,workId);
    const parent=current.parentTaskId?activeWorkTasks(work).find(task=>String(task.id)===String(current.parentTaskId)):work;
    const next = inheritSubworkFields({ ...current, contractTemplateId:currentTemplateId, ...patch },parent);
    if(linkedContract && !(linkedContract.isDraft || linkedContract.status==='draft') && !next.hasContract){
      return {ok:false,code:'contract_locked'};
    }
    if(linkedContract && !(linkedContract.isDraft || linkedContract.status==='draft') && String(next.contractTemplateId || '')!==currentTemplateId) return {ok:false,code:'contract_locked'};
    if(linkedContract && ['pending','approved'].includes(linkedContract.approvalStatus) &&
      JSON.stringify([...(next.contractApproverContactIds || [])].map(String).sort())!==JSON.stringify([...(current.contractApproverContactIds || [])].map(String).sort()))return {ok:false,code:'contract_locked'};
    if(!partial){
      const dependencyCheck = validatePredecessors(projectRepository.find(projectId)?.tasks || [], taskId, next.predecessorIds || []);
      if(!dependencyCheck.ok) return dependencyCheck;
    }
    const checked = validate(projectId, workId, next,current,fields);
    if(!checked.ok) return checked;
    if(partial){
      if(changed('activityId','type'))['activityId','activityIds','activities'].forEach(key=>fields.add(key));
      if(changed('executionApproverContactIds'))['approvalContactId','requiresManagementApproval'].forEach(key=>fields.add(key));
      if(changed('hasContract'))fields.add('contractTemplateId');
      if(changed('type'))fields.add('amount');
      const normalized=normalizeWorkTask(checked.value,workId);
      const delta=Object.fromEntries([...fields].map(key=>[key,normalized[key]]));
      const at=Math.max(clock(),(Number(current.updatedAt)||0)+1);
      const project=projectRepository.find(projectId);
      const event=workFormHistoryEntry(project,current,delta,typeof window==='undefined'?null:currentExecutionActor(project),at);
      const edited={...current,...delta,updatedAt:at,
        ...(event?{formHistory:[...(current.formHistory||[]),event]}:{})};
      const inherit=changed('type','assigneeContactId','assigneeContactIds','counterpartyContactId',
        'contractorContactId','activityId','executionApproverContactIds');
      const financial=edited.amount!==current.amount;
      const saved=workTaskRepository.editDetails(projectId,workId,node=>{
        const workTasks=node.workTasks.map(row=>{
          if(String(row?.id)===String(taskId))return {...row,...delta,updatedAt:at,
            ...(event?{formHistory:edited.formHistory}:{})};
          return inherit && row?.parentTaskId===current.id ? inheritSubworkFields(row,edited) : row;
        });
        const updatedWork={...node,workTasks};
        if(changed('weight')){
          const progress=workTaskProgress(updatedWork);
          Object.assign(updatedWork,{progress,done:progress===100,
            status:progress===100?'completed':progress>0?'in_progress':'not_started',
            completedAt:progress===100?(node.completedAt||at):null});
        }
        return updatedWork;
      },financial?(row,node)=>refreshTaskFunding(row,node,taskId):null);
      if(!saved)return {ok:false,code:'persist'};
      if(!fromForm && contractChange && (linkedContract || edited.hasContract))syncContractFromWorkTask(projectId,workId,edited,clock);
      publish(projectId);
      return {ok:true,task:edited,partial:true};
    }
    const beforeKey = cardFundingKey(projectRepository.find(projectId), taskId);
    const at=clock();
    const project=projectRepository.find(projectId);
    const event=fromForm && workFormHistoryEntry(project,current,checked.value,
      typeof window==='undefined'?null:currentExecutionActor(project),at);
    const saved = workTaskRepository.update(projectId, workId, taskId, {
      ...checked.value,
      id:current.id, workId, completed:Boolean(next.completed),
      completedAt:next.completed ? (current.completedAt || clock()) : null,
      createdAt:current.createdAt, updatedAt:at,
      ...(event?{formHistory:[...(current.formHistory||[]),event]}:{}),
    });
    if(!saved) return { ok:false, code:'persist' };
    if(!fromForm)syncContractFromWorkTask(projectId,workId,saved,clock);
    if(activeWorkTasks(work).some(task=>task.parentTaskId===saved.id))workTaskRepository.mutate(projectId,workId,node=>({
      ...node,workTasks:node.workTasks.map(task=>task.parentTaskId===saved.id?inheritSubworkFields(task,saved):task),
    }));
    if(cardFundingKey(projectRepository.find(projectId), taskId) !== beforeKey){
      projectRepository.updateProject(projectId, row => placeCardFunding(row, taskId));
    }
    syncWorkCompletion(projectId, workId); publish(projectId);
    return { ok:true, task:saved };
  },
  setCompleted(projectId, workId, taskId, completed, clock = Date.now){
    return this.update(projectId, workId, taskId, { completed:Boolean(completed), progress:completed ? 100 : 0 }, clock);
  },
  remove(projectId, workId, taskId, clock = Date.now){
    const current = workTaskRepository.get(projectId, workId, taskId);
    if(!current) return { ok:false, code:'not_found' };
    if(hasWorkTaskContract(projectRepository.find(projectId),workId,taskId))return {ok:false,code:'in_use',message:'این کار قرارداد ثبت‌شده دارد و قابل حذف نیست'};
    if(activeWorkTasks(workTaskRepository.work(projectId,workId)).some(task=>task.parentTaskId===current.id))return {ok:false,code:'has_subworks'};
    const at=clock();
    const actor=typeof window==='undefined'?null:currentExecutionActor(projectRepository.find(projectId));
    const deletion={id:uid(),action:'work_form_deleted',at,actor};
    const remaining = workTaskRepository.list(projectId, workId).filter(task => String(task.id) !== String(taskId));
    const saved = workTaskRepository.mutate(projectId, workId, work => ({
      ...work,
      predecessorIds:remaining.length || current.isSubwork ? work.predecessorIds : predecessorIds(current.predecessorIds),
      dependencies:remaining.length || current.isSubwork ? (work.dependencies || []) : (current.dependencies || []),
      workTasks:(work.workTasks || []).map(task => String(task?.id) === String(taskId)
        ? { ...task, trashed:true, deletedAt:at, updatedAt:at, formHistory:[...(task.formHistory||[]),deletion] }
        : task),
      updatedAt:clock(),
    }));
    if(!saved) return { ok:false, code:'persist' };
    projectRepository.updateProject(projectId, row => placeCardFunding(row,taskId));
    if(remaining.length) syncWorkCompletion(projectId, workId);
    publish(projectId);
    return { ok:true };
  },
  reorder(projectId, workId, orderedIds, clock = Date.now){
    const ids = (orderedIds || []).map(String);
    const active = workTaskRepository.list(projectId, workId);
    const first=active.find(task=>String(task.id)===ids[0]);
    const siblings=active.filter(task=>(task.parentTaskId||'')===(first?.parentTaskId||''));
    if(!first || ids.length !== siblings.length || new Set(ids).size !== siblings.length || siblings.some(task => !ids.includes(String(task.id)))){
      return { ok:false, code:'order' };
    }
    const order = new Map(ids.map((id, index) => [id, index]));
    const saved = workTaskRepository.mutate(projectId, workId, work => {
      const allVisible = (work.workTasks || []).filter(task => task && !task.trashed);
      const selectedIds=new Set(orderedIds.map(String));
      const visible=allVisible.filter(task=>selectedIds.has(String(task.id)))
        .sort((a, b) => order.get(String(a.id)) - order.get(String(b.id)));
      const trashed = (work.workTasks || []).filter(task => task?.trashed);
      return { ...work, workTasks:[...allVisible.map(task=>selectedIds.has(String(task.id))?visible.shift():task), ...trashed], updatedAt:clock() };
    });
    if(!saved) return { ok:false, code:'persist' };
    publish(projectId);
    return { ok:true };
  },
};

export default workTaskApi;
