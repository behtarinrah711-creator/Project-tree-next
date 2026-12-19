import {flattenDependencyCandidates,projectWithPlannedSchedule,jalaliDayNumber,purchaseDates,scheduleDate} from '../../domain/wbs/scheduling.js';

export function purchaseTiming(item,baseline){
  const dates=purchaseDates(item);
  if(!dates)return [];
  const lines=[];
  function add(label,actual,planned){
    if(actual===null)return;
    const delta=planned==null?null:actual-planned;
    const difference=delta===null?'':delta===0?' · به‌موقع':
      ' · '+Math.abs(delta).toLocaleString('fa-IR')+' روز '+(delta<0?'زودتر':'دیرتر');
    lines.push(label+' '+scheduleDate(actual).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[d])+difference);
  }
  add('فاکتور',dates.invoice,baseline?.start??jalaliDayNumber(item.scheduleStart));
  add('تحویل',dates.delivery,baseline?.end??jalaliDayNumber(item.scheduleEnd));
  return lines;
}

export function purchasePlan(project){
  const purchases=flattenDependencyCandidates(projectWithPlannedSchedule(project)?.tasks)
    .filter(({item})=>item.type==='خرید');
  return new Map(purchases.map(({id,item})=>[String(id),item]));
}
