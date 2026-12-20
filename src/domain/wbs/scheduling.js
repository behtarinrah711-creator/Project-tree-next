import {stageMilestones} from './stageMilestones.js';
import { gregorianToJalali, jalaliToGregorian } from '../../ui/jalali.js';
import { isStage, isWork, canHoldWorkTasks, progressOf, progressWeightOf, scheduleEndOf, scheduleStartOf } from './normalize.js';
import { activeWorkTasks, taskProgressOf, taskWeightOf } from './workTaskModel.js';

export function jalaliDayNumber(value){
  const [jy, jm, jd] = String(value || '').split('/').map(Number);
  if(!jy || !jm || !jd) return null;
  const g = jalaliToGregorian(jy, jm, jd);
  return Math.floor(Date.UTC(g.gy, g.gm - 1, g.gd) / 86400000);
}

export function baselineFinishDay(project){
  return jalaliDayNumber(project?.baselineFinish);
}

export function tehranTodayDayNumber(now = new Date()){
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Asia/Tehran', year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(now).reduce((out, part) => ({ ...out, [part.type]:part.value }), {});
  return Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000);
}

export function plannedProgress(startDate, endDate, today = tehranTodayDayNumber()){
  const start = jalaliDayNumber(startDate); const end = jalaliDayNumber(endDate);
  if(start === null || end === null || end < start) return null;
  if(today < start) return 0;
  if(today >= end) return 100;
  return ((today - start) / (end - start)) * 100;
}

export function effectiveWorkUnits(work){
  const tasks = activeWorkTasks(work);
  return tasks.length ? tasks.map(task => ({ ...task, kind:'workTask', text:task.title })) : [work];
}

function weighted(items, valueOf, weightOf){
  const valid = items.map(item => ({ value:valueOf(item), weight:weightOf(item) }))
    .filter(row => row.value !== null && Number.isFinite(row.value) && row.weight > 0);
  const total = valid.reduce((sum, row) => sum + row.weight, 0);
  return total ? valid.reduce((sum, row) => sum + row.value * row.weight, 0) / total : null;
}

export function actualProgress(item){
  if(item?.kind === 'workTask') return taskProgressOf(item);
  const children = (item?.subtasks || []).filter(child => child && !child.trashed);
  if(children.length) return weighted([...children, ...activeWorkTasks(item).map(task => ({...task, kind:'workTask'}))], actualProgress, unit => unit.kind === 'workTask' ? taskWeightOf(unit) : progressWeightOf(unit)) ?? 0;
  if(canHoldWorkTasks(item)){
    const tasks = activeWorkTasks(item);
    return tasks.length ? weighted(tasks, taskProgressOf, taskWeightOf) : progressOf(item);
  }
  return weighted(children, actualProgress, progressWeightOf) ?? 0;
}

export function plannedProgressOf(item, today = tehranTodayDayNumber()){
  if(item?.kind === 'workTask') return plannedProgress(item.scheduleStart, item.scheduleEnd, today);
  const children = (item?.subtasks || []).filter(child => child && !child.trashed);
  if(children.length) return weighted([...children, ...activeWorkTasks(item).map(task => ({...task, kind:'workTask'}))], child => plannedProgressOf(child, today), unit => unit.kind === 'workTask' ? taskWeightOf(unit) : progressWeightOf(unit));
  if(canHoldWorkTasks(item)){
    const units = effectiveWorkUnits(item);
    return weighted(units, unit => plannedProgress(unit.scheduleStart, unit.scheduleEnd, today), unit => unit.kind === 'workTask' ? taskWeightOf(unit) : 1);
  }
  return weighted(children, child => plannedProgressOf(child, today), progressWeightOf);
}

export function progressVariance(item, today = tehranTodayDayNumber()){
  const planned = plannedProgressOf(item, today);
  return planned === null ? null : actualProgress(item) - planned;
}

export function scheduleRangeOf(item){
  if(item?.kind === 'workTask'){
    if(item.subworkChildren?.length)return aggregateRange(item.subworkChildren.map(task=>({...task,kind:'workTask'})));
    const start = jalaliDayNumber(item.scheduleStart); const end = jalaliDayNumber(item.scheduleEnd);
    return start !== null && end !== null && end >= start ? { start, end, startDate:item.scheduleStart, endDate:item.scheduleEnd } : null;
  }
  const children = (item?.subtasks || []).filter(child => child && !child.trashed);
  if(children.length) return aggregateRange([...children, ...activeWorkTasks(item).map(task => ({...task, kind:'workTask'}))]);
  if(canHoldWorkTasks(item)){
    const tasks = activeWorkTasks(item);
    if(!tasks.length){
      const startDate = scheduleStartOf(item); const endDate = scheduleEndOf(item);
      const start = jalaliDayNumber(startDate); const end = jalaliDayNumber(endDate);
      return start !== null && end !== null && end >= start ? { start, end, startDate, endDate } : null;
    }
    return aggregateRange(tasks);
  }
  return aggregateRange((item?.subtasks || []).filter(child => child && !child.trashed));
}

function aggregateRange(items){
  const ranges = items.map(scheduleRangeOf).filter(Boolean);
  if(!ranges.length) return null;
  const first = ranges.reduce((a, b) => b.start < a.start ? b : a);
  const last = ranges.reduce((a, b) => b.end > a.end ? b : a);
  return { start:first.start, end:last.end, startDate:first.startDate, endDate:last.endDate };
}

export function temporalDelay(item, today = tehranTodayDayNumber()){
  const range = scheduleRangeOf(item);
  if(!range) return null;
  if(item?.type==='خرید'){
    const received=purchaseDates(item)?.delivery;
    if(received!=null)return Math.max(0,received-range.end);
  }
  if(actualProgress(item) >= 100){
    const explicit = Number(item?.actualFinishDay);
    const completedAt = Number(item?.completedAt);
    const finished = Number.isFinite(explicit)
      ? (explicit > 100000000 ? tehranTodayDayNumber(new Date(explicit)) : explicit)
      : (Number.isFinite(completedAt) ? tehranTodayDayNumber(new Date(completedAt)) : null);
    return Number.isFinite(finished) ? Math.max(0, finished - range.end) : 0;
  }
  return Math.max(0, today - range.end);
}

export function transferredDelay(delay, totalFloat){
  if(!Number.isFinite(delay)) return null;
  return Number.isFinite(totalFloat) ? Math.max(0, delay - totalFloat) : null;
}

export function parentTemporalDelay(item, today = tehranTodayDayNumber()){
  const children = (item?.subtasks || []).filter(child => child && !child.trashed);
  if(children.length){
    const values = [...children, ...activeWorkTasks(item).map(task => ({...task, kind:'workTask'}))].map(child => parentTemporalDelay(child, today)).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  }
  if(item?.kind === 'workTask' || canHoldWorkTasks(item)){
    const units = item?.kind === 'workTask' ? [item] : effectiveWorkUnits(item);
    const values = units.map(unit => temporalDelay(unit, today)).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  }
  const values = (item?.subtasks || []).filter(child => child && !child.trashed)
    .map(child => parentTemporalDelay(child, today)).filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}

export function dependencyRows(item){
  if(Array.isArray(item?.dependencies) && item.dependencies.length){
    return item.dependencies.map(row => ({
      predecessorId:String(row?.predecessorId || row?.id || ''),
      type:['FS','SS','FF'].includes(row?.type) ? row.type : 'FS',
      lagDays:Number.isFinite(Number(row?.lagDays)) ? Number(row.lagDays) : 0,
    })).filter(row => row.predecessorId);
  }
  return (item?.predecessorIds || []).map(id => ({ predecessorId:String(id), type:'FS', lagDays:0 }));
}

export function flattenDependencyCandidates(items){
  const out = [];
  const visit = (nodes, parentPath = []) => (nodes || []).filter(node => node && !node.trashed).forEach(node => {
    const title = node.text || '';
    const path = title ? [...parentPath, title] : parentPath;
    out.push({ id:String(node.id), kind:isStage(node) ? 'stage' : 'work', title, parentPath, item:node });
    if(canHoldWorkTasks(node)){
      const tasks=activeWorkTasks(node);
      for(const task of tasks){
        const children=tasks.filter(child=>child.parentTaskId===task.id);
        const parent=tasks.find(candidate=>candidate.id===task.parentTaskId);
        out.push({id:String(task.id),kind:'workTask',title:task.title||'',
          parentPath:parent?[...path,parent.title]:path,workId:String(node.id),
          item:children.length?{...task,subworkChildren:children}:task});
      }
    }
    visit(node.subtasks, path);
  });
  visit(items); return out;
}

export function buildEffectiveNetwork(items){
  const candidates = flattenDependencyCandidates(items); const byId = new Map(candidates.map(row => [row.id, row]));
  const effectiveIds = row => {
    if(!row) return [];
    if(row.kind === 'workTask') return row.item.subworkChildren?.map(task=>String(task.id)) || [row.id];
    if(row.kind === 'work'){
      const tasks = activeWorkTasks(row.item);
      return tasks.length ? tasks.filter(task=>!tasks.some(child=>child.parentTaskId===task.id)).map(task => String(task.id)) : [row.id];
    }
    const ids = activeWorkTasks(row.item).filter(task=>!activeWorkTasks(row.item).some(child=>child.parentTaskId===task.id)).map(task => String(task.id));
    const walk = nodes => (nodes || []).filter(node => node && !node.trashed).forEach(node => {
      if(isStage(node)){ ids.push(...activeWorkTasks(node).map(task => String(task.id))); walk(node.subtasks); }
      else ids.push(...effectiveIds(byId.get(String(node.id))));
    });
    walk(row.item.subtasks); return [...new Set(ids)];
  };
  const effective = candidates.filter(row => (row.kind === 'workTask' && !row.item.subworkChildren?.length) || (row.kind === 'work' && activeWorkTasks(row.item).length === 0));
  const unresolved = [];
  const activities = effective.map(row => {
    const range = scheduleRangeOf(row.kind === 'workTask' ? { ...row.item, kind:'workTask' } : row.item);
    const dependencies = [];
    const relations=[];
    dependencyRows(row.item).forEach(relation => {
      const id=relation.predecessorId;
      const source = byId.get(id); const expanded = effectiveIds(source);
      if(!source || !expanded.length) unresolved.push({ consumerId:row.id, predecessorId:id });
      expanded.forEach(expandedId => {
        const expandedRow = byId.get(expandedId);
        const expandedRange = expandedRow && scheduleRangeOf(expandedRow.kind === 'workTask'
          ? { ...expandedRow.item, kind:'workTask' }
          : expandedRow.item);
        if(!expandedRange) unresolved.push({ consumerId:row.id, predecessorId:id, sourceId:expandedId, reason:'unscheduled' });
        dependencies.push(expandedId);
        relations.push({...relation,predecessorId:expandedId});
      });
    });
    return {
      id:row.id, title:row.title,
      predecessorIds:[...new Set(dependencies)].filter(id => id !== row.id),
      relations:relations.filter(relation=>relation.predecessorId!==row.id),
      duration:range ? range.end - range.start + 1 : 1,
      scheduled:Boolean(range), range,
    };
  });
  return { activities, unresolved, effectiveIdsFor:id=>effectiveIds(byId.get(String(id))) };
}

/** Resolve each persisted dependency to the visible scheduling units that own it.
 * Aggregate Work/package predecessors are represented by their latest finishing
 * scheduled leaf; aggregate bars never become dependency endpoints.
 */
export function effectiveDependencyLinks(items){
  const candidates = flattenDependencyCandidates(items);
  const byId = new Map(candidates.map(row => [row.id, row]));
  const leafIds = row => {
    if(!row) return [];
    if(row.kind === 'workTask') return row.item.subworkChildren?.map(task=>String(task.id)) || [row.id];
    if(row.kind === 'work'){
      const tasks = activeWorkTasks(row.item);
      return tasks.length ? tasks.filter(task=>!tasks.some(child=>child.parentTaskId===task.id)).map(task => String(task.id)) : [row.id];
    }
    const ids = activeWorkTasks(row.item).filter(task=>!activeWorkTasks(row.item).some(child=>child.parentTaskId===task.id)).map(task => String(task.id));
    const walk = nodes => (nodes || []).filter(node => node && !node.trashed).forEach(node => {
      if(isStage(node)){ ids.push(...activeWorkTasks(node).map(task => String(task.id))); walk(node.subtasks); }
      else ids.push(...leafIds(byId.get(String(node.id))));
    });
    walk(row.item.subtasks);
    return [...new Set(ids)];
  };
  const rangeFor = row => row && scheduleRangeOf(row.kind === 'workTask' ? { ...row.item, kind:'workTask' } : row.item);
  const scheduledLeaves = predecessorId => leafIds(byId.get(String(predecessorId)))
    .map(id => ({ id, range:rangeFor(byId.get(id)) }))
    .filter(row => row.range);

  const sourceLeafFor = (predecessorId, relationType) => {
    const leaves = scheduledLeaves(predecessorId);
    if(!leaves.length) return null;
    if(relationType === 'SS'){
      return [...leaves].sort((a, b) => a.range.start - b.range.start || a.id.localeCompare(b.id))[0];
    }
    return [...leaves].sort((a, b) => b.range.end - a.range.end || a.id.localeCompare(b.id))[0];
  };

  const links = [];
  candidates.forEach(consumer => {
    if(consumer.kind === 'stage' || consumer.item.subworkChildren?.length) return;
    if(consumer.kind === 'work' && activeWorkTasks(consumer.item).length) return;
    if(!rangeFor(consumer)) return;
    dependencyRows(consumer.item).forEach(dependency => {
      const predecessorId = dependency.predecessorId;
      const source = sourceLeafFor(predecessorId, dependency.type);
      if(source && source.id !== consumer.id) links.push({
        sourceId:source.id,
        targetId:consumer.id,
        predecessorId,
        type:dependency.type,
        lagDays:dependency.lagDays,
      });
    });
  });
  return links;
}

export function validatePredecessors(items, consumerId, selectedIds){
  const candidates = flattenDependencyCandidates(items); const byId = new Map(candidates.map(row => [row.id, row]));
  const selected = [...new Set((selectedIds || []).map(String).filter(Boolean))];
  if(selected.includes(String(consumerId))) return { ok:false, code:'self' };
  if(selected.some(id => !byId.has(id))) return { ok:false, code:'missing' };
  const descendants = new Map();
  const collect = node => {
    const ids = new Set();
    const walk = current => {
      (current?.subtasks || []).forEach(child => { ids.add(String(child.id)); if(canHoldWorkTasks(child)) activeWorkTasks(child).forEach(task => ids.add(String(task.id))); walk(child); });
      if(canHoldWorkTasks(current)) activeWorkTasks(current).forEach(task => ids.add(String(task.id)));
    };
    walk(node); return ids;
  };
  candidates.filter(row => row.kind === 'stage').forEach(row => descendants.set(row.id, collect(row.item)));
  if(selected.some(id => selected.some(other => id !== other && descendants.get(id)?.has(other)))) return { ok:false, code:'duplicate_scope' };
  const edges = new Map(candidates.map(row => [row.id, [...dependencyRows(row.item).map(link=>link.predecessorId), ...(row.item.executionHistory||[]).filter(entry=>entry?.type==='planned_pause' && !entry.resumedOn && entry.resumePredecessorId).map(entry=>String(entry.resumePredecessorId))]]));
  edges.set(String(consumerId), selected);
  for(const row of candidates){
    if(row.item.subworkChildren?.length)edges.set(row.id,row.item.subworkChildren.map(task=>String(task.id)));
  }
  const visiting = new Set(); const visited = new Set();
  const cycle = id => {
    if(visiting.has(id)) return true; if(visited.has(id)) return false;
    visiting.add(id); for(const next of edges.get(id) || []) if(cycle(next)) return true;
    visiting.delete(id); visited.add(id); return false;
  };
  return [...edges.keys()].some(cycle) ? { ok:false, code:'cycle' } : { ok:true, value:selected };
}

export function calculateCpm(activities, { projectFinish = null } = {}){
  const rows = (activities || []).map(row => {
    const rawDuration = Number(row.duration);
    return { ...row, id:String(row.id), predecessorIds:(row.predecessorIds || []).map(String), duration:row.milestone ? 0 : Math.max(1, rawDuration || 1) };
  });
  const byId=new Map(rows.map(row=>[row.id,row]));
  const successors=new Map(rows.map(row=>[row.id,[]]));
  const incoming=new Map(rows.map(row=>[row.id,(row.relations||dependencyRows(row)).filter(link=>byId.has(link.predecessorId))]));
  const offset=(row,link)=>dependencyOffset(link,byId.get(link.predecessorId).duration,row.duration);
  for(const row of rows)for(const link of incoming.get(row.id))successors.get(link.predecessorId).push({row,link});
  const result=new Map(), pending=new Set(rows), order=[];
  while(pending.size){
    const ready=[...pending].filter(row=>incoming.get(row.id).every(link=>result.has(link.predecessorId)));
    if(!ready.length)return {ok:false,code:'cycle',rows:result};
    for(const row of ready){
      const earlyStart=Math.max(Number(row.notBefore)||0,...incoming.get(row.id)
        .map(link=>result.get(link.predecessorId).earlyStart+offset(row,link)));
      result.set(row.id,{earlyStart,earlyFinish:earlyStart+row.duration});
      pending.delete(row);
      order.push(row);
    }
  }
  for(const row of order.reverse()){
    const current=result.get(row.id);
    const limits=successors.get(row.id).map(({row:next,link})=>{
      const start=result.get(next.id).lateStart;
      return Number.isFinite(start)?start-offset(next,link):Infinity;
    });
    const deadline=Number.isFinite(row.deadline)?row.deadline:projectFinish;
    const lateStart=Math.min(Number.isFinite(deadline)?deadline-row.duration:Infinity,...limits);
    Object.assign(current,Number.isFinite(lateStart)
      ?{lateStart,lateFinish:lateStart+row.duration,totalFloat:lateStart-current.earlyStart}
      :{lateStart:null,lateFinish:null,totalFloat:null});
  }
  return { ok:true, rows:result };
}

export const PROJECT_FINISH_MILESTONE_ID = '__project_finish__';

/** Build the effective CPM network and terminate every open path at one
 * zero-duration project-finish milestone. A manually supplied plannedFinish
 * acts as the contractual/managerial boundary; otherwise the calculated
 * latest planned leaf finish is used.
 */
export function projectScheduleAnalysis(project){
  const network = buildEffectiveNetwork(project?.tasks || []);
  const scheduled = network.activities.filter(row => row.scheduled);
  const stagePoints=(project?.tasks||[]).filter(stage=>stage && !stage.trashed && isStage(stage)).flatMap(stage=>{
    const candidates=new Set(flattenDependencyCandidates([stage]).filter(row=>row.kind!=='stage').map(row=>row.id));
    return stageMilestones(stage).flatMap(point=>{
      const due=jalaliDayNumber(point.dueDate);
      if(due===null)return [];
      const requested=point.predecessorIds||[];
      const predecessorIds=[...new Set(requested.filter(id=>candidates.has(String(id))).flatMap(network.effectiveIdsFor))];
      const ready=requested.length>0 && requested.every(id=>candidates.has(String(id)))
        && predecessorIds.length>0 && predecessorIds.every(id=>scheduled.some(row=>row.id===id));
      return [{...point,stageId:stage.id,due,predecessorIds,ready}];
    });
  });
  if(!scheduled.length)return {ok:true,rows:new Map(),network,projectFinish:null,calculatedFinish:null,milestone:null,
    stageMilestones:stagePoints.map(point=>({...point,forecast:null,day:point.due}))};
  const successorCount = new Map(scheduled.map(row => [row.id, 0]));
  scheduled.forEach(row => row.predecessorIds.forEach(id => {
    if(successorCount.has(id)) successorCount.set(id, successorCount.get(id) + 1);
  }));
  const terminals = scheduled.filter(row => successorCount.get(row.id) === 0).map(row => row.id);
  const minStart = Math.min(...scheduled.map(row => row.range.start));
  const calculatedFinish = Math.max(...scheduled.map(row => row.range.end));
  const explicitFinish = jalaliDayNumber(project?.plannedFinish);
  const boundaryDay = explicitFinish === null ? calculatedFinish : explicitFinish;
  const deadline = Math.max(0, boundaryDay - minStart + 1);
  const normalized = scheduled.map(row => ({ ...row, notBefore:row.range.start - minStart }));
  const milestone = {
    id:PROJECT_FINISH_MILESTONE_ID,
    title:'پایان پروژه',
    predecessorIds:terminals,
    duration:0,
    milestone:true,
    scheduled:true,
    deadline,
  };
  const constraints=stagePoints.filter(point=>point.ready).map(point=>({
    id:point.id,predecessorIds:point.predecessorIds,duration:0,milestone:true,deadline:point.due-minStart+1,
  }));
  const cpm = calculateCpm([...normalized, milestone, ...constraints]);
  const points=stagePoints.map(point=>{
    const result=cpm.rows.get(String(point.id));
    const forecast=point.ready && result ? minStart+result.earlyStart-1 : null;
    return {...point,forecast,day:forecast??point.due};
  });
  return {...cpm,network,projectFinish:boundaryDay,calculatedFinish,milestone,stageMilestones:points};
}

function dependencyOffset(link,sourceDuration,targetDuration){
  const lag=Math.trunc(Number(link.lagDays)||0);
  if(link.type==='SS')return lag;
  if(link.type==='FF')return sourceDuration-targetDuration+lag;
  return sourceDuration+lag;
}

export function scheduleDate(day){
  const date=new Date(day*86400000);
  const {jy,jm,jd}=gregorianToJalali(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate());
  return [jy,jm,jd].map(value=>String(value).padStart(2,'0')).join('/');
}

export function requiredScheduleStart(item,duration,lookup){
  const links=dependencyRows(item);
  if(!links.length)return null;
  const bounds=links.map(link=>{
    const range=lookup(link.predecessorId);
    return range?range.start+dependencyOffset(link,range.end-range.start+1,duration):null;
  });
  return bounds.includes(null)?null:Math.max(...bounds);
}

export function projectWithPlannedSchedule(project){
  return rescheduleAutomaticTasks(project,null);
}

export function recordedExecutionStart(item){
  const day=jalaliDayNumber(item?.actualStart);
  if(day===null || !Number.isFinite(day))return null;
  if(item.completed || item.done || ['pending_approval','approved'].includes(item.completionState)
    || item.executionHistory?.some(event=>event?.type==='started' ||
       event?.type==='progress_updated' && Number(event.progress)>0 && jalaliDayNumber(event.day)===day))return day;
  // Old report saves set actualStart even for a zero-progress note.
  const created=item.executionHistory?.find(event=>event?.type==='report_created' && jalaliDayNumber(event.day)===day);
  const note=item.executionReports?.find(report=>report && !report.trashed &&
    (created?.reportId ? report.id===created.reportId : jalaliDayNumber(report.reportDay)===day));
  return note?.progress===0 ? null : day;
}

// Document dates are evidence of actual work, never inputs to the planned range.
export function purchaseDates(item){
  if(item?.type!=='خرید')return null;
  const record=item.purchaseRecord;
  const invoice=jalaliDayNumber(record?.date);
  const delivery=record?.delivered?jalaliDayNumber(record.deliveryDate):null;
  return invoice===null && delivery===null?null:{invoice,delivery};
}

export function executionDateRange(item){
  const reported=item.completed || item.done || ['pending_approval','approved'].includes(item.completionState);
  const completed=reported && item.executionHistory?.findLast(event=>event?.type==='marked_complete');
  const end=reported?(jalaliDayNumber(completed?.day) ?? jalaliDayNumber(item.actualFinishDay)):null;
  const documents=purchaseDates(item);
  if(documents){
    const finish=documents.delivery ?? end;
    const start=recordedExecutionStart(item) ?? documents.invoice ?? finish;
    // A supplier can issue the invoice after the goods arrive.
    return {start:finish===null?start:Math.min(start,finish),end:finish};
  }
  const start=recordedExecutionStart(item) ?? end;
  return start===null?null:{start,end:end!==null && end>=start?end:null};
}

function baselineDates(item){
  const start=jalaliDayNumber(item.baselineStart),end=jalaliDayNumber(item.baselineEnd);
  return start!==null && end!==null && end>=start?{start,end}:null;
}

export function updatedStartOverride(item){
  const revision=item?.updatedSchedule;
  const start=jalaliDayNumber(revision?.start);
  if(start===null || revision.startExplicit===true)return start;
  // Older work forms copied the unchanged baseline start into duration edits.
  const inheritedStart=start===baselineDates(item)?.start && Number.isInteger(revision.duration);
  return inheritedStart && dependencyRows(item).length ? null : start;
}

function scheduleInputKey(project, rows){
  const values=JSON.stringify([project.activeBaselineNumber,project.baselineSetAt,rows.map(({id,kind,item})=>[
    id,kind,item.scheduleStart,item.scheduleEnd,item.scheduleMode,item.scheduleDuration,executionDateRange(item)?.start,
    item.completed,item.done,item.completionState,executionDateRange(item)?.end,item.baselineStart,item.baselineEnd,
    item.updatedSchedule?.start,item.updatedSchedule?.startExplicit,item.updatedSchedule?.duration,item.updatedSchedule?.remainingDuration,
    dependencyRows(item),item.subworkChildren?.map(child=>String(child.id)),
    (item.executionHistory||[]).filter(event=>['planned_pause','execution_obstacle'].includes(event?.type)).map(event=>[
      event.id,event.type,event.day,event.multiday,event.resumeOn,event.resumedOn,event.resumeMode,
      event.resumePredecessorId,event.resumeLagDays,event.resumeRelationType,event.resumeDurationDays,
      event.resumeDurationOverride,event.baselineNumber,
      ...(event.purchaseHold && item.type==='خرید' && !event.resumedOn?[tehranTodayDayNumber()]:[]),
    ]),
  ])]);
  let first=2166136261,second=5381;
  for(let index=0;index<values.length;index++){
    const code=values.charCodeAt(index);
    first=Math.imul(first^code,16777619);
    second=Math.imul(second,33)^code;
  }
  return `6:${values.length}:${first>>>0}:${second>>>0}`;
}

export function projectInterruptionForecast(project){
  if(project)project=projectWithPlannedSchedule(project);
  const rows=flattenDependencyCandidates(project?.tasks);
  if(project && rows.length){
    const key=scheduleInputKey(project,rows);
    let latest=null;
    for(const {item} of rows){
      for(const event of item.executionHistory||[]){
        for(const revision of [...(event.scheduleImpactHistory||[]),event.scheduleImpact]){
          if(revision?.checkpoint?.key===key && (!latest || revision.at>=latest.at))latest=revision;
        }
      }
    }
    if(latest){
      const {dates,segments,starts}=latest.checkpoint;
      return {project:applyScheduleChanges(project,new Map(dates)),
        segments:new Map(segments),starts:new Map(starts)};
    }
  }
  const segments = new Map();
  const starts = new Map();
  return {project:rescheduleAutomaticTasks(project,null,segments,starts),segments,starts};
}

export function interruptionImpact(beforeProject,afterProject,itemId){
  const before=projectInterruptionForecast(beforeProject).project;
  const forecast=projectInterruptionForecast(afterProject);
  const after=forecast.project;
  const previous=projectScheduleAnalysis(before),current=projectScheduleAnalysis(after);
  const oldRows=new Map(flattenDependencyCandidates(before.tasks).map(row=>[row.id,row]));
  const newRows=new Map(flattenDependencyCandidates(after.tasks).map(row=>[row.id,row]));
  const dateFields=row=>row?{scheduleStart:row.item.scheduleStart,scheduleEnd:row.item.scheduleEnd}:null;
  const id=String(itemId);
  const affectedRows=[...newRows].filter(([key,row])=>row.kind==='workTask' && key!==id && oldRows.has(key) &&
    (row.item.scheduleStart!==oldRows.get(key).item.scheduleStart || row.item.scheduleEnd!==oldRows.get(key).item.scheduleEnd))
    .map(([key,row])=>({id:key,title:row.title,before:dateFields(oldRows.get(key)),after:dateFields(row)}));
  const affected=affectedRows.map(row=>row.title);
  const scheduled=projectWithPlannedSchedule(afterProject);
  const rawRows=flattenDependencyCandidates(scheduled.tasks);
  const dates=rawRows.flatMap(row=>{
    const revised=newRows.get(row.id);
    if(row.kind==='stage' || !revised || (row.item.scheduleStart===revised.item.scheduleStart && row.item.scheduleEnd===revised.item.scheduleEnd))return [];
    return [[row.id,dateFields(revised)]];
  });
  const checkpoint={key:scheduleInputKey(scheduled,rawRows),dates,segments:[...forecast.segments],starts:[...forecast.starts]};
  return {checkpoint,affectedRows,before:dateFields(oldRows.get(id)),after:dateFields(newRows.get(id)),affected,
    float:previous.rows.get(id)?.totalFloat??null,afterFloat:current.rows.get(id)?.totalFloat??null,
    projectDelay:Number.isFinite(previous.calculatedFinish) && Number.isFinite(current.calculatedFinish)
      ? Math.max(0,current.calculatedFinish-previous.calculatedFinish):null};
}

export function projectWithInterruptionEntity(project,ref,entity){
  const replace=nodes=>(nodes||[]).map(node=>{
    if(ref.kind==='work' && String(node.id)===String(ref.id))return entity;
    return {...node,...(node.subtasks?{subtasks:replace(node.subtasks)}:{}),
      ...(node.workTasks?{workTasks:node.workTasks.map(task=>String(task.id)===String(ref.id)?entity:task)}:{})};
  });
  return {...project,tasks:replace(project.tasks)};
}

export function rescheduleAutomaticTasks(project, clock = Date.now, forecast = null, interruptionStarts = null){
  const rows=flattenDependencyCandidates(project?.tasks);
  // Standalone jobs consume WBS dates without becoming nodes or predecessors.
  if(!forecast)for(const item of project?.standaloneWorks||[]){
    if(item?.oddJobType && !item.trashed && item.scheduleMode==='auto')
      rows.push({id:String(item.id),kind:'workTask',item});
  }
  if(!forecast && !rows.some(row=>row.kind==='workTask' && row.item.scheduleMode==='auto'))return project;
  const byId=new Map(rows.map(row=>[row.id,row]));
  const changes=new Map(), ranges=new Map(), visiting=new Set();
  function resolve(id){
    if(ranges.has(id))return ranges.get(id);
    if(visiting.has(id))return null;
    const row=byId.get(id);
    if(!row)return null;
    visiting.add(id);
    let {item}=row;
    const {kind}=row;
    const leafWork=kind==='work' && !activeWorkTasks(item).length && !item.subtasks?.some(child=>child&&!child.trashed);
    const actual=forecast && (kind==='workTask' || leafWork)?executionDateRange(item):null;
    const baseline=forecast && project.activeBaselineNumber?baselineDates(item):null;
    if(forecast && project.activeBaselineNumber && item.baselineStart && item.baselineEnd){
      const history=(item.executionHistory||[]).filter(event=>event.baselineNumber===project.activeBaselineNumber);
      if(history.some(event=>['planned_pause','execution_obstacle'].includes(event.type))){
        item={...item,scheduleStart:item.baselineStart,scheduleEnd:item.baselineEnd,executionHistory:history};
      }else if((item.executionHistory||[]).some(event=>['planned_pause','execution_obstacle'].includes(event.type))){
        item={...item,scheduleStart:item.baselineStart,scheduleEnd:item.baselineEnd,executionHistory:[]};
      }
    }
    let range;
    if(kind==='workTask' && item.subworkChildren?.length){
      const childRanges=item.subworkChildren.map(child=>resolve(String(child.id)));
      range=childRanges.every(Boolean)?{start:Math.min(...childRanges.map(value=>value.start)),end:Math.max(...childRanges.map(value=>value.end))}:null;
    }else if(kind==='workTask' || forecast && leafWork){
      const nominal=baseline ?? scheduleRangeOf({...item,kind});
      const revised=forecast?item.updatedSchedule:null;
      const duration=revised?.duration || (forecast && nominal?nominal.end-nominal.start+1:item.scheduleDuration);
      const automatic=item.scheduleMode==='auto' && Number.isInteger(duration) && duration>0
        && !item.completed && !item.done && !['pending_approval','approved'].includes(item.completionState);
      const ongoing=!item.completed && !item.done && !['pending_approval','approved'].includes(item.completionState);
      // Like the task form, ignore references to tasks absent from the active tree.
      const activeDependencies=dependencyRows(item).filter(link=>byId.has(link.predecessorId));
      const links=forecast && ongoing && actual?.start==null?activeDependencies:[];
      const predecessorReference=id=>{
        const source=byId.get(id);
        if(!source)return null;
        const original=scheduleRangeOf({...source.item,kind:source.kind});
        return baseline ? baselineDates(source.item) ?? original : original;
      };
      const movedPredecessor=links.some(({predecessorId})=>{
        const current=resolve(predecessorId);
        const reference=predecessorReference(predecessorId);
        return current && reference && (current.start!==reference.start || current.end!==reference.end);
      });
      const bound=forecast
        ? (Number.isInteger(duration) && duration>0 && (movedPredecessor || automatic && links.length)
          ? requiredScheduleStart({dependencies:activeDependencies},duration,resolve):null)
        : automatic && !item.updatedSchedule && !item.executionHistory?.some(entry=>['planned_pause','execution_obstacle'].includes(entry?.type))
          ? requiredScheduleStart({dependencies:activeDependencies},duration,resolve):null;
      const editedStart=revised?updatedStartOverride(item):null;
      const referenceBound=movedPredecessor && !automatic && nominal
        ? requiredScheduleStart({dependencies:activeDependencies},nominal.end-nominal.start+1,predecessorReference):null;
      const nominalStart=editedStart??nominal?.start;
      let forecastStart=editedStart??(revised?nominal?.start??null:null);
      if(bound!==null){
        if(automatic)forecastStart=bound;
        else if(referenceBound===null)forecastStart=Math.max(nominalStart??bound,bound);
        else if(bound<referenceBound){
          // An earlier predecessor releases the dependent's existing gap.
          forecastStart=bound+Math.max(0,nominalStart-referenceBound);
        }else{
          // A later predecessor can overtake a manual date, but the edit
          // is not extra lag on top of the delay already propagated.
          forecastStart=Math.max(editedStart??-Infinity,bound+Math.max(0,nominal.start-referenceBound));
        }
      }
      const start=forecast?(actual?.end!=null?actual.start:forecastStart):bound;
      if(start!==null){
        const end=actual?.end ?? start+duration-1;
        range={start,end};
        const scheduleStart=scheduleDate(start),scheduleEnd=scheduleDate(end);
        if(item.scheduleStart!==scheduleStart||item.scheduleEnd!==scheduleEnd)changes.set(id,{scheduleStart,scheduleEnd});
      }else if(!forecast && automatic && item.isSubwork){
        range=null;
        if(item.scheduleStart || item.scheduleEnd)changes.set(id,{scheduleStart:'',scheduleEnd:''});
      }else range=nominal;
      if(forecast && range){
        const {segments,windows}=actual?.end!=null?{segments:[range],windows:new Map()}
          : plannedPauseProjection(item,range,resolve,{includeExecutionStops:true,remainingDuration:revised?.remainingDuration});
        forecast.set(id,segments);
        if(windows.size)interruptionStarts?.set(id,range.start);
        range={start:segments[0].start,end:segments.at(-1).end};
        const original=scheduleRangeOf({...row.item,kind});
        if(!original || range.start!==original.start || range.end!==original.end){
          changes.set(id,{scheduleStart:scheduleDate(range.start),scheduleEnd:scheduleDate(range.end)});
        }
      }
    }else{
      const children=[...(item.workTasks||[]),...(item.subtasks||[])].filter(child=>child&&!child.trashed);
      const childRanges=children.map(child=>resolve(String(child.id))).filter(Boolean);
      range=childRanges.length?{start:Math.min(...childRanges.map(value=>value.start)),end:Math.max(...childRanges.map(value=>value.end))}:scheduleRangeOf(item);
    }
    visiting.delete(id);
    // Use observed starts for SS successors without rewriting planned dates.
    const relationRange=actual && range ? {start:actual.start,end:Math.max(actual.start,range.end)} : range;
    ranges.set(id,relationRange);
    return relationRange;
  }
  for(const row of rows)resolve(row.id);
  return applyScheduleChanges(project,changes,clock?.());
}

function applyScheduleChanges(project,changes,updatedAt){
  if(!changes.size)return project;
  const apply=items=>items.map(item=>{
    if(!item||item.trashed)return item;
    const workTasks=item.workTasks?.map(task=>{
      const dates=changes.get(String(task?.id));
      if(!dates)return task;
      if(updatedAt===undefined)return {...task,...dates};
      const previousRevision=Number(task.updatedAt) || Date.parse(task.updatedAt) || 0;
      return {...task,...dates,updatedAt:Math.max(updatedAt,previousRevision+1)};
    });
    const subtasks=item.subtasks && apply(item.subtasks);
    return {...item,...(updatedAt===undefined?changes.get(String(item.id)):null),...(workTasks?{workTasks}:{}),...(subtasks?{subtasks}:{})};
  });
  const next={...project,tasks:apply(project.tasks||[])};
  if(project.standaloneWorks?.some(item=>item?.oddJobType && changes.has(String(item.id)))){
    next.standaloneWorks=project.standaloneWorks.map(item=>{
      const dates=changes.get(String(item?.id));
      if(!dates || !item?.oddJobType || item.trashed)return item;
      return {...item,...dates,dueDate:dates.scheduleEnd,updatedAt:Math.max(updatedAt||0,(Number(item.updatedAt)||0)+1)};
    });
  }
  return next;
}


export function resumeDayFromPredecessor(range,lagDays=0,type='FS',duration=1){
  if(!range || !Number.isInteger(lagDays))return null;
  return range.start+dependencyOffset({type,lagDays},range.end-range.start+1,duration);
}

export function plannedPauseProjection(item,range,lookup,{includeExecutionStops=false,remainingDuration}={}){
  const segments=[], windows=new Map();
  if(!range)return {segments,windows};
  const liveHold=entry=>item.type==='خرید' && entry.purchaseHold===true && !entry.resumedOn;
  const pauses=(item.executionHistory||[])
    .filter(entry=>entry?.multiday && (entry.type==='planned_pause' ||
      (includeExecutionStops && entry.type==='execution_obstacle' && (entry.resumedOn || entry.resumeOn || liveHold(entry)))))
    .slice().sort((a,b)=>a.day.localeCompare(b.day));
  let start=range.start,end=range.end;
  for(const pause of pauses){
    const stop=jalaliDayNumber(pause.day);
    if(stop===null || stop<start || stop>end)continue;
    const predecessor=pause.resumePredecessorId?lookup(pause.resumePredecessorId):null;
    const plannedResume=liveHold(pause)?tehranTodayDayNumber():jalaliDayNumber(pause.resumeOn);
    const override=pause===pauses.at(-1)?remainingDuration:undefined;
    const remaining=override??(pause.resumeDurationOverride===false?null:pause.resumeDurationDays)??end-stop+1;
    const bound=resumeDayFromPredecessor(predecessor,pause.resumeLagDays,pause.resumeRelationType,remaining);
    const resume=jalaliDayNumber(pause.resumedOn)
      ?? (pause.resumeMode==='auto'
        ? (bound===null?plannedResume:pause.resumeRelationType?Math.max(stop+1,bound):bound)
        : !pause.resumeMode && predecessor?Math.max(plannedResume??stop+1,predecessor.end+1):plannedResume);
    if(resume===null || resume<=stop)continue;
    if(stop>start)segments.push({start,end:stop-1});
    start=resume;
    end=resume+remaining-1;
    windows.set(pause,{stop,resume,remaining});
  }
  segments.push({start,end});
  return {segments,windows};
}

export function plannedPauseSegments(item,range,lookup){
  return plannedPauseProjection(item,range,lookup).segments;
}

export function interruptionScheduleLookup(items){
  const rows=new Map(flattenDependencyCandidates(items).map(row=>[row.id,row]));
  const cache=new Map(), visiting=new Set();
  function lookup(id){
    if(cache.has(id))return cache.get(id);
    const row=rows.get(id);
    if(!row || visiting.has(id))return null;
    visiting.add(id);
    const range=scheduleRangeOf({...row.item,kind:row.kind});
    const {segments}=plannedPauseProjection(row.item,range,lookup,{includeExecutionStops:true});
    const result=segments.length?{start:segments[0].start,end:segments.at(-1).end}:range;
    visiting.delete(id);
    cache.set(id,result);
    return result;
  }
  return lookup;
}

export function executionObstacleWindow(entry){
  const start=jalaliDayNumber(entry.day);
  if(start===null)return null;
  const end=jalaliDayNumber(entry.resumedOn || entry.resumeOn) ?? (entry.multiday?Infinity:start+1);
  return {start,end};
}

export function previewPlannedPause(item,range,pause,lookup){
  const history=(item.executionHistory||[]).filter(entry=>!pause.id || entry.id!==pause.id);
  const projection=plannedPauseProjection({...item,executionHistory:[...history,pause]},range,lookup,{includeExecutionStops:true});
  const window=projection.windows.get(pause);
  const original=plannedPauseProjection(item,range,lookup,{includeExecutionStops:true}).windows;
  const conflicts=history.some(entry=>{
    if(entry?.type==='execution_obstacle'){
      const obstacle=executionObstacleWindow(entry);
      return Boolean(window && obstacle && obstacle.end>obstacle.start && obstacle.start<window.resume && window.stop<obstacle.end);
    }
    if(entry?.type!=='planned_pause' || !entry.multiday || (entry.resumedOn && entry.resumedOn<=entry.day))return false;
    if(entry.day===pause.day)return true;
    if(projection.windows.has(entry))return false;
    return original.has(entry);
  });
  const pauses=[...projection.windows.keys()];
  const finishConflict=pauses.some((entry,index)=>{
    const next=projection.windows.get(pauses[index+1]);
    if(!next || entry.resumedOn || entry.resumeMode!=='auto' || entry.resumeRelationType!=='FF')return false;
    const predecessor=lookup(entry.resumePredecessorId);
    return predecessor && next.stop-1<predecessor.end+entry.resumeLagDays;
  });
  return {window,conflicts:conflicts||finishConflict,end:projection.segments.at(-1)?.end};
}
