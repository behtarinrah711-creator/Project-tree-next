import { projectRepository } from './projectRepository.js';
import { isWork, canHoldWorkTasks } from '../domain/wbs/normalize.js';

function updateTarget(nodes, ref, updater){
  let updated = null;
  const visit = (nodes || []).map(node => {
    if(!node) return node;
    if(ref.kind === 'work' && isWork(node) && String(node.id) === String(ref.id)){
      updated = updater(node);
      return updated;
    }
    if(ref.kind === 'task' && canHoldWorkTasks(node) && String(node.id) === String(ref.workId)){
      const workTasks = (node.workTasks || []).map(task => {
        if(String(task?.id) !== String(ref.id)) return task;
        updated = updater(task);
        return updated;
      });
      return updated ? { ...node, workTasks } : node;
    }
    const nested = updateTarget(node.subtasks, ref, updater);
    if(nested.updated){
      updated = nested.updated;
      return { ...node, subtasks:nested.nodes };
    }
    return node;
  });
  return { nodes:visit, updated };
}

export class TodayRepository{
  constructor(projectRepo = projectRepository){ this.projectRepository = projectRepo; }

  get(projectId, ref){
    const project = this.projectRepository.find(projectId);
    if(ref.kind==='standalone')return project?.standaloneWorks?.find(item=>!item.trashed && String(item.id)===String(ref.id));
    return updateTarget(project?.tasks, ref, entity => entity).updated;
  }

  update(projectId, ref, updater, updateProject = project => project){
    let updated = null;
    const saved = this.projectRepository.updateProject(projectId, project => {
      if(ref.kind==='standalone'){
        const standaloneWorks=(project.standaloneWorks||[]).map(item=>{
          if(item.trashed || String(item.id)!==String(ref.id))return item;
          updated=updater(item);return updated;
        });
        return updated?updateProject({...project,standaloneWorks}):project;
      }
      const result = updateTarget(project.tasks || [], ref, updater);
      updated = result.updated;
      return updated ? updateProject({ ...project, tasks:result.nodes }) : project;
    });
    return saved && updated ? updated : null;
  }
}

export const todayRepository = new TodayRepository();
