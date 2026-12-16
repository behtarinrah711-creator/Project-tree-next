import { uid } from '../../data/projectFactories.js';
import { cloneTemplateIntoContract } from '../contractTemplateItems.js';
import { contractRepository } from '../../data/contractRepository.js';
import { projectRepository } from '../../data/projectRepository.js';
import { workTaskRepository } from '../../data/workTaskRepository.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';

function publishTaskChange(projectId, saved){
  if(saved && typeof window!=='undefined'){
    markDirty(projectId);
    persist({local:false});
  }
  return saved;
}

function taskContract(projectId, workId, taskId){
  return contractRepository.list(projectId).find(contract =>
    !Array.isArray(contract.wbsLinks) && !contract.trashed
    && String(contract.workTaskId || '') === String(taskId)
    && (!contract.projectItemId || String(contract.projectItemId) === String(workId))
  ) || null;
}

export function workPath(project, workId){
  let result='';
  const walk=(items,path=[])=>{
    for(const item of items || []){
      const next=[...path,item.text || item.title || item.name || ''].filter(Boolean);
      if(String(item.id)===String(workId)){result=next.join(' / ');return true;}
      if(walk(item.subtasks,next)) return true;
    }
    return false;
  };
  walk(project?.tasks || []);
  return result;
}

export function linkedWorkTaskContract(projectId, workId, taskId){
  return taskContract(projectId, workId, taskId);
}

export function syncContractFromWorkTask(projectId, workId, task, clock=Date.now){
  if(!projectId || !workId || !task?.id) return null;
  const current=taskContract(projectId,workId,task.id);
  if(!current && contractRepository.list(projectId).some(c=>c && Array.isArray(c.wbsLinks) &&
    (String(c.workTaskId)===String(task.id) || c.wbsLinks.some(link=>link.taskId===String(task.id)))))return null;
  if(!task.hasContract){
    if(current?.isDraft || current?.status==='draft') contractRepository.softDelete(projectId,current.id);
    return current && !(current.isDraft || current.status==='draft') ? current : null;
  }
  const project=projectRepository.find(projectId);
  if(!project) return null;
  const activityId=String(task.activityId || '');
  const templateId=String(task.contractTemplateId || '');
  const template=(project.contractTemplates || []).find(t=>!t.trashed && String(t.id)===templateId);
  const sourceChanged=templateId!==String(current?.templateId || '');
  const editable=!current || current.isDraft || current.status==='draft';
  if(!editable && ['pending','approved'].includes(current.approvalStatus)) return current;
  const now=clock();
  const defaultId=`rc_task_${task.id}`;
  const draftId=contractRepository.get(projectId,defaultId)?.trashed ? uid() : defaultId;
  const record={
    ...(current || {}),
    id:current?.id || draftId,
    workTaskId:String(task.id),
    projectItemId:String(workId),
    projectItemRootTaskId:String(workId),
    projectItemPath:[workPath(project,workId),task.title].filter(Boolean).join(' / '),
    contractorId:String(task.counterpartyContactId || ''),
    contactId:String(task.counterpartyContactId || ''),
    activityId,
    activityIds:activityId ? [activityId] : [],
    templateId:editable ? templateId : current.templateId,
    title:(editable && (sourceChanged || !current) ? template?.title : current?.title) || 'قرارداد '+(task.title || ''),
    ...(editable && (sourceChanged || !Array.isArray(current?.items)) ? {
      items:cloneTemplateIntoContract(template),
      paymentItems:JSON.parse(JSON.stringify(template?.paymentItems || [])),
    } : {}),
    status:current?.status || 'draft',
    isDraft:current ? Boolean(current.isDraft || current.status==='draft') : true,
    systemGenerated:true,
    contractApproverContactIds:[...(current?.contractReviewerOverride ?? task.contractApproverContactIds ?? [])],
    financeContactIds:current?.financeContactIds ?? task.financeContactIds,
    trashed:false,
    createdAt:current?.createdAt || now,
    updatedAt:now,
  };
  return contractRepository.save(projectId,record);
}

export function syncWorkTaskFromContract(projectId, contract){
  if(Array.isArray(contract?.wbsLinks) || !contract?.workTaskId || !contract?.projectItemId) return null;
  const activityId=String(contract.activityId || '');
  const saved=workTaskRepository.update(projectId,contract.projectItemId,contract.workTaskId,task=>({
    ...task,
    hasContract:true,
    contractTemplateId:String(contract.templateId || ''),
    activityId,
    activityIds:activityId ? [activityId] : [],
    activities:activityId ? [activityId] : [],
    counterpartyContactId:String(contract.contractorId || contract.contactId || ''),
  }));
  return publishTaskChange(projectId,saved);
}

export function clearWorkTaskContractFlag(projectId, contract){
  if(Array.isArray(contract?.wbsLinks) || !contract?.workTaskId || !contract?.projectItemId) return null;
  return workTaskRepository.update(projectId,contract.projectItemId,contract.workTaskId,task=>({
    ...task,
    hasContract:false,
  }));
}
