import {contractLinks} from './wbs/taskLinks.js';
/**
 * Referential delete guard. Only ID fields that exist on the current schema
 * can block a delete. No inferred relationships.
 */

function live(items){
  return (Array.isArray(items) ? items : []).filter(item => item && !item.trashed);
}

function walkTasks(tasks, visit){
  (Array.isArray(tasks) ? tasks : []).forEach(task => {
    if(!task) return;
    visit(task);
    walkTasks(task.subtasks, visit);
  });
}

export function findActivityReferences(projects, activityId){
  const target = String(activityId ?? '');
  if(!target) return [];
  const refs = [];
  const seen = new Set();
  const add = (project, kind, recordId, label) => {
    const key = `${project?.id || ''}|${kind}|${recordId}|${label}`;
    if(seen.has(key)) return;
    seen.add(key);
    refs.push({ projectId: project?.id || '', projectName: project?.name || '', kind, recordId, label });
  };

  (Array.isArray(projects) ? projects : []).forEach(project => {
    if(!project || project.trashed) return;

    live(project.contacts).forEach(contact => {
      if(Array.isArray(contact.activities) && contact.activities.some(id => String(id) === target)){
        add(project, 'contact', contact.id, 'مخاطب');
      }
    });

    walkTasks(live(project.tasks), item => {
      if(item.trashed) return;
      if(Array.isArray(item.activities) && item.activities.some(id => String(id) === target)){
        add(project, item.subtasks ? 'task' : 'task', item.id, 'آیتم پروژه');
      }
    });

    live(project.contracts).forEach(contract => {
      const ids = [
        contract.activityId,
        ...(Array.isArray(contract.activityIds) ? contract.activityIds : []),
      ].map(id => String(id || '')).filter(Boolean);
      if(ids.includes(target)){
        add(project, 'contract', contract.id, 'قرارداد');
      }
    });

    // Phase 5: status reports inactive — do not block delete.
  });

  return refs;
}

export function canDeleteActivity(projects, activityId){
  const refs = findActivityReferences(projects, activityId);
  return refs.length ? { ok:false, refs } : { ok:true, refs:[] };
}

export function findContactReferences(projects, contactId){
  const target = String(contactId ?? '');
  if(!target) return [];
  const refs = [];
  const seen = new Set();
  const add = (project, kind, recordId, label) => {
    const key = `${project?.id || ''}|${kind}|${recordId}|${label}`;
    if(seen.has(key)) return;
    seen.add(key);
    refs.push({ projectId: project?.id || '', projectName: project?.name || '', kind, recordId, label });
  };

  (Array.isArray(projects) ? projects : []).forEach(project => {
    if(!project || project.trashed) return;

    live(project.contracts).forEach(contract => {
      const ids = [
        contract.contractorId,
        contract.employerId,
        contract.contactId,
        contract.employerContactId,
      ].map(id => String(id || '')).filter(Boolean);
      if(ids.includes(target)){
        add(project, 'contract', contract.id, 'قرارداد');
      }
    });

    const visit = nodes => (nodes || []).forEach(node => {
      if(String(node.assigneeContactId || '') === target) add(project, 'work_assignee', node.id, 'مسئول کار اجرایی');
      if(String(node.contractorContactId || '') === target) add(project, 'work_contractor', node.id, 'پیمانکار کار اجرایی');
      (node?.workTasks || []).filter(task => task && !task.trashed).forEach(task => {
        if(String(task.assigneeContactId || '') === target){
          add(project, 'work_task', task.id, 'مسئول کار');
        }
        if(String(task.counterpartyContactId || '') === target) add(project, 'work_task_counterparty', task.id, 'طرف انجام کار');
        if(String(task.contractorContactId || '') === target) add(project, 'work_task_contractor', task.id, 'پیمانکار کار');
      });
      visit(node?.subtasks);
    });
    visit(project.tasks);

    // Phase 5: status reports inactive — do not block delete.
  });

  return refs;
}

export function canDeleteContact(projects, contactId){
  const refs = findContactReferences(projects, contactId);
  return refs.length ? { ok:false, refs } : { ok:true, refs:[] };
}

export function findContractReferences(projects, contractId){
  const target = String(contractId ?? '');
  if(!target) return [];
  const refs = [];
  const seen = new Set();
  const add = (project, kind, recordId, label) => {
    const key = `${project?.id || ''}|${kind}|${recordId}|${label}`;
    if(seen.has(key)) return;
    seen.add(key);
    refs.push({ projectId: project?.id || '', projectName: project?.name || '', kind, recordId, label });
  };

  (Array.isArray(projects) ? projects : []).forEach(project => {
    if(!project || project.trashed) return;
    // Phase 5: status reports inactive — do not block delete.
  });

  return refs;
}

export function canDeleteContract(projects, contractId){
  const refs = findContractReferences(projects, contractId);
  return refs.length ? { ok:false, refs } : { ok:true, refs:[] };
}

function collectDescendantIds(node, into){
  if(!node) return into;
  into.add(String(node.id));
  (Array.isArray(node.subtasks) ? node.subtasks : []).forEach(child => collectDescendantIds(child, into));
  return into;
}

export function findTaskReferences(projects, itemId, { includeDescendants = true } = {}){
  const target = String(itemId ?? '');
  if(!target) return [];
  const refs = [];
  const seen = new Set();
  const add = (project, kind, recordId, label) => {
    const key = `${project?.id || ''}|${kind}|${recordId}|${label}`;
    if(seen.has(key)) return;
    seen.add(key);
    refs.push({ projectId: project?.id || '', projectName: project?.name || '', kind, recordId, label });
  };

  (Array.isArray(projects) ? projects : []).forEach(project => {
    if(!project || project.trashed) return;
    const ids = new Set([target]);
    if(includeDescendants){
      walkTasks(project.tasks, task => {
        if(String(task.id) === target) collectDescendantIds(task, ids);
      });
    }
    live(project.contracts).forEach(contract => {
      if(contractLinks(contract).some(link=>ids.has(String(link.workId)))){
        add(project, 'contract', contract.id, 'قرارداد');
      }
    });
  });

  return refs;
}

export function canDeleteTask(projects, itemId, subtaskId = null){
  const refs = findTaskReferences(projects, subtaskId || itemId, { includeDescendants: true });
  return refs.length ? { ok:false, refs } : { ok:true, refs:[] };
}

export function hasWorkTaskContract(project,workId,taskId){
  return live(project?.contracts).some(contract=>contractLinks(contract).some(link=>
    String(link.workId)===String(workId) && String(link.taskId)===String(taskId)));
}

export function breaksActiveWorkContract(previous,next){
  const active=project=>{
    const nodes=new Map();
    const walk=items=>{
      for(const node of live(items)){
        const tasks=live(node.workTasks);
        const reachable=new Set();
        for(const task of tasks){
          let current=task;
          const visited=new Set();
          while(current?.parentTaskId && !visited.has(String(current.id))){
            visited.add(String(current.id));
            current=tasks.find(parent=>String(parent.id)===String(current.parentTaskId));
          }
          if(current && !current.parentTaskId)reachable.add(String(task.id));
        }
        nodes.set(String(node.id),reachable);
        walk(node.subtasks);
      }
    };
    walk(project?.tasks);
    return nodes;
  };
  const before=active(previous),after=active(next);
  return live(previous?.contracts).flatMap(contractLinks).some(link=>{
    const work=String(link.workId);
    const task=String(link.taskId||'');
    if(!work || !before.has(work) || (task && !before.get(work).has(task)))return false;
    return !after.has(work) || (task && !after.get(work).has(task));
  });
}
