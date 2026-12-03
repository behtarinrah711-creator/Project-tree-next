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

export function previewTimelineChain(project, drafts, startDate, now = Date.now()){
  const start = jalaliDayNumber(startDate);
  if(start === null) return { error:'تاریخ شروع کار اول را انتخاب کنید.' };
  const candidates = new Map(flattenDependencyCandidates(project.tasks).map(row => [row.id,row]));
  const updates = new Map();
  for(const [index,draft] of drafts.entries()){
    const source = candidates.get(draft.id);
    const item = source && {...source.item, kind:source.kind};
    if(!item || !canChainTask(item) || updates.has(draft.id) || !Number.isInteger(draft.duration) || draft.duration < 1){
      return { error:'کارها و مدت اجرای آن‌ها را بررسی کنید.' };
    }
    const dependencies = dependencyRows(item);
    const previous = drafts[index - 1]?.id;
    const existing = dependencies.find(link => link.predecessorId === previous);
    if(existing && (existing.type !== 'FS' || existing.lagDays < 0)){
      return { error:'نوع پیش‌نیاز موجود برای «'+item.title+'» با اجرای پشت‌سرهم سازگار نیست.' };
    }
    if(previous && !existing) dependencies.push({predecessorId:previous,type:'FS',lagDays:0});
    const range = scheduleRangeOf(item);
    const scheduleMode = index && (item.scheduleMode === 'auto' || !range) ? 'auto' : 'manual';
    const day = index ? range?.start ?? start : start;
    updates.set(draft.id,{
      scheduleMode,scheduleDuration:draft.duration,
      scheduleStart:scheduleDate(day),scheduleEnd:scheduleDate(day + draft.duration - 1),
      predecessorIds:dependencies.map(link => link.predecessorId),dependencies,
      updatedAt:Math.max(now,(Number(item.updatedAt) || Date.parse(item.updatedAt) || 0) + 1),
    });
  }
  if(updates.size < 2) return { error:'حداقل دو کار انتخاب کنید.' };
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
    if(!validatePredecessors(tasks,id,update.predecessorIds).ok){
      return { error:'ترتیب انتخاب‌شده با پیش‌نیازهای موجود ناسازگار است.' };
    }
  }
  const scheduled = rescheduleAutomaticTasks({...project,tasks},() => now);
  const rows = new Map(flattenDependencyCandidates(scheduled.tasks).map(row => [row.id,{...row.item,kind:row.kind}]));
  const lookup = id => scheduleRangeOf(rows.get(id));
  for(const {id,duration} of drafts){
    const item = rows.get(id);
    const bound = requiredScheduleStart(item,duration,lookup);
    if(item.predecessorIds.length && (item.predecessorIds.some(id => !lookup(id)) || bound > lookup(id)?.start)){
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
