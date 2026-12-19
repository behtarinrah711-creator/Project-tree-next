import { findInTree, isStage } from './normalize.js';

export const STAGE_MODES = Object.freeze(['base', 'none', 'single', 'multiple']);

export function stageModeOf(project){
  const mode = project?.settings?.stageMode;
  if(STAGE_MODES.includes(mode)) return mode;
  // Preserve explicitly enabled multi-stage projects from the previous setting.
  return project?.settings?.allowNestedStages === true ? 'multiple' : 'none';
}

export function allowsNestedStages(project){ return stageModeOf(project) === 'multiple'; }

export function stageAddKinds(project, stageId, { strict = false } = {}){
  const mode = stageModeOf(project);
  if(mode === 'base') return [];
  const found = findInTree(project?.tasks || [], stageId);
  if(!found || !isStage(found.item)) return [];
  let depth = 0;
  let parent = found.parent;
  while(parent){
    depth += 1;
    parent = findInTree(project.tasks, parent.id)?.parent;
  }
  if(mode === 'multiple') return depth < 3 ? ['stage'] : ['stage', 'work'];
  // none: stage → stage → work. single: stage → stage → stage → work.
  // Member create/edit permission is the same in every mode; only depth differs.
  const stageDepth = mode === 'single' ? 2 : mode === 'none' ? 1 : 0;
  const kinds = depth < stageDepth ? (strict ? ['stage'] : ['stage', 'work']) : ['work'];
  if(strict) return kinds;
  const existing = new Set((found.item.subtasks || []).filter(item => !item.trashed).map(item => isStage(item) ? 'stage' : 'work'));
  return kinds.filter(kind => !existing.size || (existing.size === 1 && existing.has(kind)));
}

// workTasks are activities, never destinations. Older trees use untyped work containers.
export function purchaseStageTree(project){
  function walk(nodes){
    return (nodes||[]).flatMap(item=>{
      if(!item || item.trashed || item.completed || item.completionState==='approved')return [];
      const live=(item.subtasks||[]).filter(child=>child && !child.trashed);
      const children=walk(live);
      const container=(item.workTasks||[]).some(task=>task && !task.trashed);
      const final=!live.length && (container || (isStage(item)
        ? item.registrationLevel==='work' || stageAddKinds(project,item.id,{strict:true}).includes('work')
        : item.kind==='work' && !item.type));
      return final || children.length?[{id:'branch:'+item.id,title:item.text||item.title||'مرحله',children,final}]:[];
    });
  }
  return {id:'',title:'انتخاب مرحله خرید',children:walk(project?.tasks)};
}
