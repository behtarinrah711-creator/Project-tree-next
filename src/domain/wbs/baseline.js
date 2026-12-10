import { collectPlannedWorks } from './costline.js';
import { gregorianToJalali } from '../../ui/jalali.js';
import { flattenDependencyCandidates, jalaliDayNumber, projectInterruptionForecast, projectScheduleAnalysis, projectWithPlannedSchedule, scheduleRangeOf } from './scheduling.js';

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

export function baselineVersions(project){
  if(project?.baselineVersions?.length)return project.baselineVersions;
  if(!project?.baselineSetAt && !project?.baselineFinish)return [];
  const ranges=Object.fromEntries(flattenDependencyCandidates(project.tasks).flatMap(({id,item})=>
    item.baselineStart && item.baselineEnd?[[id,{start:item.baselineStart,end:item.baselineEnd}]]:[]));
  return [{number:1,at:project.baselineSetAt||0,finish:project.baselineFinish||'',ranges}];
}

export function visibleBaselineVersions(project){
  const removed=new Set(project?.deletedBaselineNumbers||[]);
  return baselineVersions(project).filter(version=>!removed.has(version.number));
}

export function removeBaselineVersion(project,number){
  const versions=visibleBaselineVersions(project);
  if(!versions.some(version=>version.number===number) || number===versions.at(-1)?.number)return null;
  return {...project,deletedBaselineNumbers:[...new Set([...(project.deletedBaselineNumbers||[]),number])]};
}

function stampItem(item, at, ranges){
  if(!item || item.trashed) return item;
  const next = { ...item };
  const range=ranges[item.id];
  next.baselineStart=range?.start || '';
  next.baselineEnd=range?.end || '';
  next.updatedAt=at;
  if(Array.isArray(item.workTasks)){
    next.workTasks = item.workTasks.map(task => {
      if(!task || task.trashed) return task;
      const taskRange=ranges[task.id];
      return {...task,baselineStart:taskRange?.start || '',baselineEnd:taskRange?.end || '',updatedAt:at};
    });
  }
  if(Array.isArray(item.subtasks)) next.subtasks = item.subtasks.map(child=>stampItem(child,at,ranges));
  return next;
}

/** Copy the live schedule into baseline fields. New tasks added later stay unmarked. */
export function captureBaseline(project,{actor=null,at=Date.now()}={}){
  const scheduled=projectInterruptionForecast(projectWithPlannedSchedule(project),{includeActual:true}).project;
  const analysis = projectScheduleAnalysis(scheduled);
  if(!Number.isFinite(analysis.calculatedFinish)) return { ok:false, code:'empty' };
  const ranges=Object.fromEntries(flattenDependencyCandidates(scheduled.tasks).flatMap(({id,kind,item})=>{
    const range=scheduleRangeOf({...item,kind});
    const start=item.scheduleStart || range?.startDate;
    const end=item.scheduleEnd || range?.endDate;
    return start && end?[[id,{start,end}]]:[];
  }));
  const versions=baselineVersions(project);
  const number=(versions.at(-1)?.number||0)+1;
  const finish=jalaliFromDay(analysis.calculatedFinish);
  const version={number,at,finish,ranges,actor,costWorks:baselineCostWorks(scheduled.tasks,ranges)};
  return {
    ok:true,
    project:{
      ...project,
      tasks:(project.tasks || []).map(item=>stampItem(item,at,ranges)),
      baselineVersions:[...versions,version],
      activeBaselineNumber:number,
      baselineFinish:finish,
      baselineSetAt:at,
    },
  };
}

export function baselineCostWorks(tasks,ranges){
  return collectPlannedWorks(tasks,{includeUndated:true}).flatMap(work=>{
    const range=ranges?.[String(work.id)];
    if(!range && !work.paymentPlan.length)return [];
    return [{...work,start:range?.start||'',end:range?.end||'',
      paymentPlan:work.paymentPlan.map(payment=>payment && {...payment})}];
  });
}

export function costlineWorksForSource(project,source,{includeUndated=false}={}){
  if(source==='actual'){
    const scheduled=projectWithPlannedSchedule(project);
    const forecast=projectInterruptionForecast(scheduled,{includeActual:true});
    return collectPlannedWorks(forecast.project.tasks,{includeUndated});
  }
  if(!source)return collectPlannedWorks(project.tasks,{includeUndated});
  const baseline=visibleBaselineVersions(project).find(version=>String(version.number)===String(source));
  if(!baseline)return [];
  if(Array.isArray(baseline.costWorks))return baseline.costWorks;
  // Older baselines saved dates only.
  return collectPlannedWorks(project.tasks,{includeUndated:true}).flatMap(work=>{
    const range=baseline.ranges?.[String(work.id)];
    return range?[{...work,...range}]:[];
  });
}
