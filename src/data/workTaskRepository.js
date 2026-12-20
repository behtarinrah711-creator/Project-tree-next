import { projectRepository } from './projectRepository.js';
import { findInTree, canHoldWorkTasks, isStage } from '../domain/wbs/normalize.js';
import { normalizeWorkTask } from '../domain/wbs/workTaskModel.js';

function updateWork(nodes, workId, updater){
  let changed = false;
  const visit = (nodes || []).map(node => {
    if(String(node?.id) === String(workId) && (canHoldWorkTasks(node) || isStage(node))){
      changed = true;
      return updater(node);
    }
    const subtasks = updateWork(node?.subtasks, workId, updater);
    if(subtasks.changed){
      changed = true;
      return { ...node, subtasks:subtasks.nodes };
    }
    return node;
  });
  return { nodes:visit, changed };
}

export class WorkTaskRepository{
  constructor(projectRepo = projectRepository){ this.projectRepository = projectRepo; }

  work(projectId, workId){
    const project = this.projectRepository.find(projectId);
    const found = findInTree(project?.tasks || [], workId);
    return found && (canHoldWorkTasks(found.item) || isStage(found.item)) ? found.item : null;
  }

  list(projectId, workId){
    const work = this.work(projectId, workId);
    return (work?.workTasks || []).filter(task => task && !task.trashed)
      .map(task => normalizeWorkTask(task, workId));
  }

  get(projectId, workId, taskId){
    const work=this.work(projectId,workId);
    const task=work?.workTasks?.find(row=>row && !row.trashed && String(row.id)===String(taskId));
    return task ? normalizeWorkTask(task,workId) : null;
  }

  // Only for validated form fields with no scheduling impact.
  editDetails(projectId,workId,edit,adjustFunding){
    return this.projectRepository.updateProject(projectId,project=>{
      let edited;
      function replace(nodes){
        for(let i=0;i<(nodes?.length||0);i++){
          const node=nodes[i];
          if(!node || node.trashed)continue;
          let replacement;
          if(String(node.id)===String(workId)){
            edited=edit(node);
            replacement=edited;
          }else{
            const subtasks=replace(node.subtasks);
            if(!subtasks)continue;
            replacement={...node,subtasks};
          }
          const copy=nodes.slice();
          copy[i]=replacement;
          return copy;
        }
        return null;
      }
      const tasks=replace(project.tasks);
      if(!tasks)return null;
      const next={...project,tasks};
      return adjustFunding ? adjustFunding(next,edited) : next;
    },{reschedule:false});
  }

  mutate(projectId, workId, updater){
    const saved = this.projectRepository.updateProject(projectId, project => {
      const result = updateWork(project.tasks || [], workId, updater);
      return result.changed ? { ...project, tasks:result.nodes } : project;
    });
    return saved ? this.work(projectId, workId) : null;
  }

  promote(projectId,workId,task,source,clearWorkPredecessors){
    const normalized=normalizeWorkTask(task,workId);
    const saved=this.projectRepository.updateProject(projectId,project=>{
      const records=project.standaloneWorks || [];
      const current=records.find(row=>row.id===source.id);
      if(!current || current.trashed || current.updatedAt!==source.updatedAt)return null;
      const duplicate=nodes=>(nodes||[]).some(node=>node.id===source.id ||
        node.workTasks?.some(row=>row.id===source.id) || duplicate(node.subtasks));
      if(duplicate(project.tasks))return null;
      const result=updateWork(project.tasks,workId,work=>({
        ...work,predecessorIds:clearWorkPredecessors?[]:work.predecessorIds,
        workTasks:[...(work.workTasks||[]),normalized],
      }));
      if(!result.changed)return null;
      return {...project,tasks:result.nodes,standaloneWorks:records.filter(row=>row.id!==source.id)};
    });
    return saved ? this.get(projectId,workId,source.id) : null;
  }

  save(projectId, workId, task, { clearWorkPredecessors = false } = {}){
    const normalized = normalizeWorkTask(task, workId);
    const work = this.mutate(projectId, workId, current => ({
      ...current,
      predecessorIds:clearWorkPredecessors ? [] : current.predecessorIds,
      workTasks:[...(current.workTasks || []), normalized],
    }));
    return work ? this.get(projectId, workId, normalized.id) : null;
  }

  update(projectId, workId, taskId, updater){
    let updated = null;
    const work=this.mutate(projectId, workId, work => ({
      ...work,
      workTasks:(work.workTasks || []).map(task => {
        if(String(task?.id) !== String(taskId)) return task;
        const next = typeof updater === 'function' ? updater(task) : updater;
        updated = normalizeWorkTask(next, workId);
        return updated;
      }),
    }));
    return work && updated ? this.get(projectId, workId, taskId) : null;
  }
}

export const workTaskRepository = new WorkTaskRepository();
