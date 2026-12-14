import {canChainTask} from './timelineChain.js';
import {dependencyRows,flattenDependencyCandidates,requiredScheduleStart,rescheduleAutomaticTasks,
  scheduleDate,scheduleRangeOf,validatePredecessors} from './scheduling.js';

const byId=project=>new Map(flattenDependencyCandidates(project.tasks).map(row=>[row.id,row]));
const span=row=>row && scheduleRangeOf({...row.item,kind:row.kind});
const locked=row=>!canChainTask({...row.item,kind:row.kind}) || Number(row.item.progress)>0 || !!row.item.actualFinishDay;
const editable=row=>row?.kind==='workTask' && !locked(row);

export function planRows(project){
  const rank=new Map((project.ganttSavedOrder||[]).map((id,i)=>[String(id),i]));
  return [...byId(project).values()].filter(row=>row.kind==='workTask').map(row=>({
    ...row,range:span(row),locked:locked(row),links:dependencyRows(row.item),
  })).sort((a,b)=>(rank.get(a.id)??rank.size)-(rank.get(b.id)??rank.size));
}

function patchTree(nodes,patches,at){
  return nodes.map(node=>{
    if(!node || node.trashed)return node;
    const out={...node};
    if(node.subtasks)out.subtasks=patchTree(node.subtasks,patches,at);
    if(node.workTasks)out.workTasks=node.workTasks.map(task=>{
      const patch=patches.get(String(task?.id));
      return task && !task.trashed && patch?{...task,...patch,updatedAt:Math.max(at,(Number(task.updatedAt)||0)+1)}:task;
    });
    return out;
  });
}

const conflict='این تغییر با پیش‌نیازها سازگار نیست. ابتدا رابطه یا فاصله را ویرایش کنید.';
export function editPlan(project,op,at=Date.now()){
  const rows=planRows(project);
  const index=rows.findIndex(row=>row.id===op.id);
  const row=rows[index];
  if(!row)return {error:'کار پیدا نشد'};
  if(op.kind==='order'){
    const order=rows.map(r=>r.id);
    if(!Number.isInteger(op.to)||op.to<0||op.to>=rows.length||op.to===index)return {project};
    order.splice(op.to,0,...order.splice(index,1));
    return {project:{...project,ganttSavedOrder:order}};
  }
  if(row.locked)return {error:'زمان این کار قفل است'};
  const patches=new Map();
  const automatic=new Set();
  function setRange(target,start,end){
    patches.set(target.id,{scheduleStart:scheduleDate(start),scheduleEnd:scheduleDate(end),scheduleDuration:end-start+1});
  }
  if(op.kind==='link'){
    const source=byId(project).get(op.source);
    const links=row.links.filter(link=>link.predecessorId!==op.source);
    if(op.type){
      if(!['FS','SS','FF'].includes(op.type)||!Number.isInteger(op.lag)||Math.abs(op.lag)>9999)return {error:'نوع یا فاصلهٔ رابطه نامعتبر است'};
      if(!span(source))return {error:'ابتدا برای پیش‌نیاز تاریخ بگذارید'};
      links.push({predecessorId:op.source,type:op.type,lagDays:op.lag});
    }
    const ids=links.map(link=>link.predecessorId);
    if(!validatePredecessors(project.tasks,row.id,ids).ok)return {error:'این اتصال چرخه ایجاد می‌کند یا نامعتبر است'};
    const duration=row.range?row.range.end-row.range.start+1:Math.max(1,Number(row.item.scheduleDuration)||2);
    patches.set(row.id,{dependencies:links,predecessorIds:ids,scheduleDuration:duration,
      scheduleMode:links.length && (op.type || row.item.scheduleMode==='auto')?'auto':'manual'});
  }else if(op.kind==='range'){
    const {start,end}=op;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<start||end-start>=99999)return {error:'بازهٔ کار معتبر نیست'};
    if(row.range?.start===start && row.range.end===end)return {project};
    setRange(row,start,end);
    if(row.item.scheduleMode==='auto' && row.links.length)automatic.add(row.id);
    const delta=row.range?start-row.range.start:0;
    if(op.group && delta && end-row.range.end===delta){
      for(const next of rows.slice(index+1)){
        if(next.workId!==row.workId || next.locked || !next.range)continue;
        setRange(next,next.range.start+delta,next.range.end+delta);
        if(next.item.scheduleMode==='auto' && next.links.length)automatic.add(next.id);
      }
    }
  }else return {error:'عملیات ناشناخته'};
  const calculate=()=>rescheduleAutomaticTasks({...project,tasks:patchTree(project.tasks,patches,at)},()=>at);
  let result=calculate();
  let after=byId(result);
  // Only an explicit drag can pin an automatic bar later than its computed start.
  // Never break the relation or change the lag silently.
  const pinned=[];
  for(const id of automatic){
    const patch=patches.get(id);
    if(after.get(id).item.scheduleStart===patch.scheduleStart)continue;
    if(id!==row.id)continue;
    patch.scheduleMode='manual';
    pinned.push(id);
  }
  if(pinned.length){result=calculate();after=byId(result);}
  const before=byId(project);
  const lookup=id=>span(after.get(id));
  for(const old of rows){
    const next=after.get(old.id);
    const changed=old.item.scheduleStart!==next.item.scheduleStart || old.item.scheduleEnd!==next.item.scheduleEnd;
    if(changed && !editable(old))return {error:'تاریخ «'+old.title+'» قفل است'};
    const range=lookup(old.id);
    const links=dependencyRows(next.item);
    if(!links.length)continue;
    const affected=patches.has(old.id)||changed||links.some(link=>{
      const a=span(before.get(link.predecessorId)),b=lookup(link.predecessorId);
      return a?.start!==b?.start||a?.end!==b?.end;
    });
    if(!affected)continue;
    if(!range)return {error:conflict};
    const bound=requiredScheduleStart(next.item,range.end-range.start+1,lookup);
    if(bound===null||range.start<bound)return {error:conflict};
  }
  return {project:result,pinned};
}

export function planSession(original){
  const past=[],future=[];
  let current=original;
  return {
    get value(){return current;},
    get dirty(){return current!==original;},
    get canRedo(){return !!future.length;},
    commit(next){
      if(!next||next===current)return;
      past.push(current);
      future.length=0;
      current=next;
    },
    undo(){if(past.length){future.push(current);current=past.pop();}},
    redo(){if(future.length){past.push(current);current=future.pop();}},
  };
}

export function mergePlan(current,original,draft){
  if(!current || String(current.id)!==String(original.id) ||
    JSON.stringify([current.tasks,current.ganttSavedOrder,current.activeBaselineNumber])!==
    JSON.stringify([original.tasks,original.ganttSavedOrder,original.activeBaselineNumber]))return null;
  return {...current,tasks:draft.tasks,...(draft.ganttSavedOrder?{ganttSavedOrder:draft.ganttSavedOrder}:{})};
}
