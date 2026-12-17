import {jalaliDayNumber, sliceShare, scheduledPayments, workPath, buildBuckets, jalaliFromDay} from './costline.js';
import {walkTree, FOLLOW_UP_WORK_TYPE, scheduleStartOf, scheduleEndOf} from './normalize.js';
import {allocationsOf,poolRemaining} from './fundingReceipts.js';

export function estimateRows(project,works,historical=false){
  if(historical)return works;
  const byId=new Map(works.map(w=>[String(w.id),w]));
  const rows=[];
  walkTree(project.tasks,owner=>{
    if(owner.trashed)return;
    const tasks=(owner.workTasks||[]).filter(t=>t && !t.trashed);
    const parents=new Set(tasks.map(t=>t.parentTaskId).filter(Boolean));
    const legacy=byId.get(String(owner.id));
    if(!tasks.length && legacy)rows.push({...legacy,closed:isClosed(owner)});
    for(const task of tasks){
      if(parents.has(task.id) || task.type===FOLLOW_UP_WORK_TYPE)continue;
      const work=byId.get(String(task.id)) || {
        id:task.id,itemId:owner.id,path:workPath(project.tasks,owner.id),text:task.title,type:task.type,
        start:scheduleStartOf(task),end:scheduleEndOf(task),amount:0,paymentPlan:[],
        accrual:task.fundingAccrual||'spread',fundingRoute:task.costFundingRoute||'',paymentMethod:task.costPaymentMethod||''
      };
      rows.push({...work,editable:true,closed:isClosed(task),unpriced:!work.amount && (task.amount??task.cost??'')===''});
    }
  });
  return rows;
}

function isClosed(t){
  return !!(t.status==='completed' || t.completed || t.done || t.completionState==='approved');
}

export function estimateGroups(rows,byDate){
  const groups=new Map();
  for(const work of rows){
    const key=byDate?jalaliDayNumber(work.start):work.itemId;
    if(!groups.has(key))groups.set(key,{label:byDate?(work.start||'بدون تاریخ'):work.path,total:0,
      startDay:-Infinity,endDay:Infinity,works:[],whole:true});
    const group=groups.get(key);
    group.works.push({...work,sliceAmount:work.amount});
    group.total+=work.amount;
  }
  const list=[...groups];
  if(byDate)list.sort(([a],[b])=>(a??Infinity)-(b??Infinity));
  return list.map(([,group])=>group);
}

export function budgetPeriod(rangeId,originWeekday,day){
  return buildBuckets({rangeId,originWeekday,works:[{start:jalaliFromDay(day)}]})[0];
}

export function fundingRequest(project,rows,period,scoped){
  const result={lines:[],overdue:0,scheduled:0,covered:0,review:[],undated:[],free:scoped?0:poolRemaining(project)};
  const assigned=allocationTotals(project);
  for(const work of rows){
    const allocated=assigned.get(String(work.id))||0;
    if(work.closed){
      if(work.amount>allocated)result.review.push(work);
      continue;
    }
    if(!work.start && work.amount>scheduledPayments(work).reduce((sum,p)=>sum+p.amount,0))result.undated.push(work);
    // Carry forward the outstanding scheduled share exactly once, even after a date move.
    const before=sliceShare(work,{startDay:-Infinity,endDay:period.startDay-1});
    const scheduled=sliceShare(work,period);
    const overdue=Math.max(0,before-allocated);
    const covered=Math.min(scheduled,Math.max(0,allocated-before));
    const remaining=overdue+scheduled-covered;
    if(remaining>0)result.lines.push({work,overdue,scheduled,covered,remaining});
    result.overdue+=overdue;
    result.scheduled+=scheduled;
    result.covered+=covered;
  }
  const needed=result.overdue+result.scheduled-result.covered;
  result.free=Math.min(needed,result.free);
  result.total=needed-result.free;
  return result;
}

export function allocationTotals(project){
  const assigned=new Map();
  for(const entry of allocationsOf(project)){
    const id=String(entry.taskId);
    assigned.set(id,(assigned.get(id)||0)+entry.amount);
  }
  return assigned;
}
