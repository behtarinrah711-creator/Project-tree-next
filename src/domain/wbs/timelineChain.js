import { projectRepository } from '../../data/projectRepository.js';
import { markDirty, persist } from '../../sync/persistAdapter.js';
import { canWritePlanning, planningAccessLevel } from '../../modules/roleManagement/planningAccess.js';
import {
  dependencyRows, flattenDependencyCandidates, jalaliDayNumber, requiredScheduleStart,
  rescheduleAutomaticTasks, scheduleDate, scheduleRangeOf, validatePredecessors,
} from './scheduling.js';

export function canChainTask(item){
  return item.kind === 'workTask' && !item.completed && !item.done && !item.actualStart
    && !['pending_approval','approved'].includes(item.completionState)
    && !item.updatedSchedule && !item.subworkChildren?.length
    && !item.executionHistory?.some(entry => entry.type === 'planned_pause' || entry.type === 'execution_obstacle');
}

export function timelineChainRelation(draft, item, previousId){
  if(!previousId) return null;
  const existing = dependencyRows(item).find(link => link.predecessorId === previousId);
  const edited = !draft.relationPredecessorId || draft.relationPredecessorId === previousId;
  return (edited && draft.relation) || existing?.type || 'none';
}

export function previewTimelineChain(project, drafts, startDate, now = Date.now()){
  const start = jalaliDayNumber(startDate);
  if(startDate && start === null) return { error:'تاریخ شروع کار اول معتبر نیست.' };
  const candidates = new Map(flattenDependencyCandidates(project.tasks).map(row => [row.id,row]));
  const updates = new Map();
  const seen = new Set();
  const linkedRows = new Set();
  for(const [index,draft] of drafts.entries()){
    const source = candidates.get(draft.id);
    const item = source && {...source.item, kind:source.kind};
    if(!item || !canChainTask(item) || seen.has(draft.id) || !Number.isInteger(draft.duration) || draft.duration < 1){
      return { error:'کارها و مدت اجرای آن‌ها را بررسی کنید.' };
    }
    seen.add(draft.id);
    const previous = drafts[index - 1]?.id;
    const relation = timelineChainRelation(draft,item,previous);
    const edited = Boolean(previous && draft.relation && (!draft.relationPredecessorId || draft.relationPredecessorId === previous));
    if(!edited && draft.durationEdited === false && (index || start === null)) continue;
    const previousGroupLinks = new Set(edited ? item.timelineChainGroupPredecessorIds || [] : []);
    const dependencies = dependencyRows(item).filter(link =>
      link.predecessorId === previous ||
      !previousGroupLinks.has(link.predecessorId) || link.type !== 'FS' || link.lagDays !== 0);
    const previousIndex = dependencies.findIndex(link => link.predecessorId === previous);
    const hasPreviousLink = Boolean(previous && relation !== 'none');
    if(edited && relation === 'none' && previousIndex !== -1){
      dependencies.splice(previousIndex,1);
    }
    if(hasPreviousLink){
      linkedRows.add(draft.id);
      if(previousIndex === -1){
        dependencies.push({predecessorId:previous,type:relation,lagDays:0});
      }else if(edited && dependencies[previousIndex].type !== relation){
        dependencies[previousIndex] = {predecessorId:previous,type:relation,lagDays:0};
      }
    }
    const range = scheduleRangeOf(item);
    const auto = hasPreviousLink && (relation === 'SS' || edited || item.scheduleMode === 'auto' || !range);
    const scheduleMode = auto || (!hasPreviousLink && dependencies.length && item.scheduleMode === 'auto') ? 'auto' : 'manual';
    const day = index ? range?.start ?? (hasPreviousLink ? start : null) : start ?? range?.start ?? null;
    updates.set(draft.id,{
      scheduleMode,scheduleDuration:draft.duration,
      scheduleStart:day === null ? '' : scheduleDate(day),scheduleEnd:day === null ? '' : scheduleDate(day + draft.duration - 1),
      predecessorIds:dependencies.map(link => link.predecessorId),dependencies,
      ...(previousGroupLinks.size ? {timelineChainGroupPredecessorIds:[]} : {}),
      updatedAt:Math.max(now,(Number(item.updatedAt) || Date.parse(item.updatedAt) || 0) + 1),
    });
  }
  if(seen.size < 2) return { error:'حداقل دو کار انتخاب کنید.' };
  if(!updates.size) return {project,items:drafts.map(({id}) => candidates.get(id).item)};
  const apply = items => (items || []).map(node => {
    if(!node || node.trashed) return node;
    return {
      ...node,
      ...(node.subtasks && {subtasks:apply(node.subtasks)}),
      ...(node.workTasks && {workTasks:node.workTasks.map(task => task && updates.has(String(task.id))
        ? {...task,...updates.get(String(task.id))} : task)}),
    };
  });
  const tasks = apply(project.tasks);
  for(const [id,update] of updates){
    if(linkedRows.has(id) && !validatePredecessors(tasks,id,update.predecessorIds).ok){
      return { error:'ترتیب انتخاب‌شده با پیش‌نیازهای «'+candidates.get(id).title+'» ناسازگار است.' };
    }
  }
  const scheduled = rescheduleAutomaticTasks({...project,tasks},() => now);
  const rows = new Map(flattenDependencyCandidates(scheduled.tasks).map(row => [row.id,{...row.item,kind:row.kind}]));
  const lookup = id => scheduleRangeOf(rows.get(id));
  for(const {id,duration} of drafts){
    if(!linkedRows.has(id)) continue;
    const item = rows.get(id);
    const bound = requiredScheduleStart(item,duration,lookup);
    if(item.predecessorIds.some(id => !lookup(id)) || !lookup(id) || bound > lookup(id).start){
      return { error:'تاریخ یا پیش‌نیاز «'+item.title+'» با ترتیب انتخاب‌شده سازگار نیست.' };
    }
  }
  return {project:scheduled, items:drafts.map(({id}) => rows.get(id))};
}

export function saveTimelineChain(projectId, drafts, startDate){
  if(!canWritePlanning(planningAccessLevel(projectId,'timeline'))) return {error:'دسترسی ویرایش گانت را ندارید.'};
  let result;
  const saved = projectRepository.updateProject(projectId, current => {
    result = previewTimelineChain(current,drafts,startDate);
    return result.project;
  });
  if(!saved) return result || {error:'برنامه ذخیره نشد.'};
  markDirty(projectId);
  persist({local:false});
  return result;
}
