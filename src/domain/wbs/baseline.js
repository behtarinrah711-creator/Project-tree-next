import { gregorianToJalali } from '../../ui/jalali.js';
import { jalaliDayNumber, projectScheduleAnalysis, projectWithPlannedSchedule, scheduleRangeOf } from './scheduling.js';

function jalaliFromDay(day){
  const date = new Date(day * 86400000);
  const j = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  const pad = value => String(value).padStart(2, '0');
  return `${j.jy}/${pad(j.jm)}/${pad(j.jd)}`;
}

export function baselineRange(item){
  if(item?.trashed || !item)return null;
  const children=[...(item.subtasks||[]),...(item.workTasks||[])].map(baselineRange).filter(Boolean);
  if(children.length){
    return {start:Math.min(...children.map(range=>range.start)),end:Math.max(...children.map(range=>range.end))};
  }
  const start=jalaliDayNumber(item.baselineStart), end=jalaliDayNumber(item.baselineEnd);
  return start!==null && end!==null && end>=start?{start,end}:null;
}

export const hasComparableBaseline=entries=>Boolean(entries?.some(entry=>baselineRange(entry.item)));

function stampItem(item, at){
  if(!item || item.trashed) return item;
  const next = { ...item };
  const range=scheduleRangeOf(item);
  next.baselineStart=item.scheduleStart || range?.startDate || '';
  next.baselineEnd=item.scheduleEnd || range?.endDate || '';
  next.updatedAt=at;
  if(Array.isArray(item.workTasks)){
    next.workTasks = item.workTasks.map(task => {
      if(!task || task.trashed) return task;
      const taskRange=scheduleRangeOf({...task,kind:'workTask'});
      return {...task,baselineStart:taskRange?.startDate || '',baselineEnd:taskRange?.endDate || '',updatedAt:at};
    });
  }
  if(Array.isArray(item.subtasks)) next.subtasks = item.subtasks.map(child=>stampItem(child,at));
  return next;
}

/** Copy the live schedule into baseline fields. New tasks added later stay unmarked. */
export function captureBaseline(project){
  const scheduled=projectWithPlannedSchedule(project);
  const analysis = projectScheduleAnalysis(scheduled);
  if(!Number.isFinite(analysis.calculatedFinish)) return { ok:false, code:'empty' };
  const at=Date.now();
  return {
    ok:true,
    project:{
      ...project,
      tasks:(scheduled.tasks || []).map(item=>stampItem(item,at)),
      baselineFinish:jalaliFromDay(analysis.calculatedFinish),
      baselineSetAt:at,
    },
  };
}
