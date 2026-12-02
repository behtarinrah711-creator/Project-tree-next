import { projectInterruptionForecast } from './scheduling.js';
import { jalaliToGregorian } from '../../ui/jalali.js';
import { activeWorkTasks } from './workTaskModel.js';
import { isWork, canHoldWorkTasks } from './normalize.js';

export function executionInterruption(entity,day){
  const history=entity.executionHistory||[];
  const open=entry=>entry?.day<=day && (!entry.resumedOn||day<entry.resumedOn);
  return history.findLast(entry=>entry?.type==='execution_obstacle' && entry.multiday && open(entry))
    || history.findLast(entry=>entry?.type==='planned_pause' && open(entry) && (day<entry.resumeOn || entry.resumePredecessorId || entry.resumeRequiresConfirmation));
}

export function interruptionReportOf(entity,day){
  return (entity?.executionHistory||[]).findLast(entry=>entry?.isDailyReport===true
    && ['planned_pause','execution_obstacle'].includes(entry.type)
    && entry.day<=day && (entry.day===day || ((!entry.resumedOn || day<entry.resumedOn)
      && (entry.type!=='planned_pause' || day<entry.resumeOn || entry.resumePredecessorId || entry.resumeRequiresConfirmation))));
}

export const TODAY_MODES = Object.freeze(['overdue','today','future','pending','unscheduled']);

export const START_DELAY_REASONS = Object.freeze([
  'آماده نبودن پیش‌نیاز',
  'تأمین نشدن مصالح',
  'تغییر نقشه',
  'مشکل مالی',
  'سایر',
]);

export function canRecordStartDelay(entity, day){
  const start = jalaliDayNumber(entity?.scheduleStart);
  const today = jalaliDayNumber(day);
  return !entity?.trashed && executionStatus(entity) === 'not_started'
    && start !== null && today !== null && start <= today;
}

export function tehranTodayJalali(now = new Date()){
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    timeZone:'Asia/Tehran', year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(now);
  const value = type => parts.find(part => part.type === type)?.value || '';
  return `${value('year')}/${value('month')}/${value('day')}`;
}

export function executionReportDay(report){
  if(report?.reportDay) return report.reportDay;
  if(!report?.createdAt) return '';
  const date = new Date(report.createdAt);
  return Number.isFinite(date.getTime()) ? tehranTodayJalali(date) : '';
}

export function jalaliDayNumber(value){
  const match = String(value || '').match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if(!match) return null;
  const date = jalaliToGregorian(Number(match[1]), Number(match[2]), Number(match[3]));
  return Math.floor(Date.UTC(date.gy, date.gm - 1, date.gd) / 86400000);
}

export function executionStatus(entity){
  if(entity?.completionState === 'pending_approval') return 'pending_approval';
  if(entity?.completionState === 'approved' || entity?.completed || entity?.done) return 'approved';
  if(entity?.actualStart) return 'in_progress';
  if((entity?.executionReports || []).some(report => report && !report.trashed)) return 'in_progress';
  if(Number(entity?.progress) > 0) return 'in_progress';
  return 'not_started';
}

export function timeState(entity, today,{includeInterruptions=true}={}){
  if(['pending_approval','approved'].includes(executionStatus(entity))) return 'pending';
  const interruption=includeInterruptions && entity && executionInterruption(entity,today);
  if(interruption)return interruption.type==='planned_pause'?'waiting':'blocked';
  if(includeInterruptions && (entity?.executionHistory||[]).some(entry=>entry?.type==='planned_pause' && !entry.resumedOn && entry.resumeOn===today))return 'today';
  const start = entity?.scheduleStart || '';
  const end = entity?.scheduleEnd || '';
  const endDay = jalaliDayNumber(end);
  const todayDay = jalaliDayNumber(today);
  if(start && end && endDay !== null && todayDay !== null && endDay < todayDay) return 'overdue';
  if(start && end && (endDay === null || todayDay === null) && end < today) return 'overdue';
  if(entity?.returnedToTodayOn === today) return 'today';
  if(!start || !end) return 'unscheduled';
  if(start > today) return 'future';
  return 'today';
}

export function remainingLabel(entity, today){
  const end = entity?.scheduleEnd || '';
  if(!end) return '';
  const endDay = jalaliDayNumber(end); const todayDay = jalaliDayNumber(today);
  if(endDay === null || todayDay === null) return '';
  const difference = endDay - todayDay;
  if(difference === 0) return 'امروز';
  return difference > 0
    ? `${difference} روز زمان باقی مانده است`
    : `${Math.abs(difference)} روز از موعد گذشته است`;
}

export function collectTodayItems(project, today = tehranTodayJalali(), {includeApproved=false}={}){
  const result = [];
  const forecast=projectInterruptionForecast(project);
  const walk = (nodes, ancestors = []) => (nodes || []).forEach(node => {
    if(!node || node.trashed) return;
    const title = node.text || node.title || '';
    if(canHoldWorkTasks(node)){
      const tasks = activeWorkTasks(node);
      if(tasks.length){
        const parents=new Set(tasks.map(task=>task.parentTaskId).filter(Boolean));
        tasks.forEach(task => {
          if(parents.has(task.id))return;
          const parent=tasks.find(row=>row.id===task.parentTaskId);
          if(task.type === 'خرید' || (!includeApproved && executionStatus(task) === 'approved')) return;
          result.push({
            id:task.id, kind:'task', entity:task, work:node, workId:node.id,
            path:[...ancestors, title, parent?.title].filter(Boolean), mode:timeState(task, today),
          });
        });
      }else if(isWork(node) && node.type !== 'خرید' && (includeApproved || executionStatus(node) !== 'approved')){
        result.push({
          id:node.id, kind:'work', entity:node, work:node, workId:node.id,
          path:[...ancestors].filter(Boolean), mode:timeState(node, today),
        });
      }
    }
    walk(node.subtasks, [...ancestors, title]);
  });
  walk(forecast.project?.tasks || []);
  return result;
}

export function collectStandaloneWorks(project,day=tehranTodayJalali()){
  return (project?.standaloneWorks||[]).filter(entity=>entity && !entity.trashed).map(entity=>({
    id:entity.id,kind:'standalone',entity,work:entity,workId:entity.id,path:[],
    mode:executionStatus(entity)==='approved'?'pending':timeState(entity,day),
  }));
}

export function itemsForMode(project, mode, today = tehranTodayJalali()){
  return collectTodayItems(project, today, {includeApproved:mode==='pending'}).filter(item => item.mode === mode);
}

export function contractorForItem(project, item){
  const contract = (project?.contracts || []).find(candidate => (
    candidate && !candidate.trashed && item.kind!=='standalone'
    && String(candidate.projectItemId || '') === String(item.workId)
    && (item.kind==='task' ? String(candidate.workTaskId || '')===String(item.id) : !candidate.workTaskId)
  ));
  const contactId = contract
    ? (contract.contractorId || contract.contactId || '')
    : (item.entity?.type === 'پیمانکار'
      ? (item.entity.counterpartyContactId ?? item.entity.contractorContactId ?? '')
      : (item.entity?.contractorContactId || ''));
  const contact = (project?.contacts || []).find(candidate => candidate && !candidate.trashed && String(candidate.id) === String(contactId));
  return { contract:contract || null, contact:contact || null };
}

export function statusLabel(status){
  return ({ not_started:'شروع نشده', in_progress:'در حال انجام', pending_approval:'در انتظار تأیید', approved:'تأیید شده' })[status] || 'شروع نشده';
}

export const DAILY_EXECUTION_LABELS=Object.freeze({unknown:'نامشخص',active:'فعال',inactive:'غیرفعال'});
export const INACTIVE_REASONS=Object.freeze({
  funding:'عدم تأمین مالی', absence:'عدم حضور پیمانکار یا نیرو', materials:'نرسیدن مصالح',
  prerequisite:'آماده نبودن پیش‌نیاز', weather:'شرایط جوی', holiday:'تعطیلی کارگاه', officialHoliday:'تعطیل رسمی',
});

export function dailyExecutionStatus(entity,day){
  const entry=(entity.executionHistory||[]).findLast(entry=>(entry?.type==='daily_status'||entry?.type==='execution_obstacle') && entry.day===day);
  return entry?.type==='execution_obstacle'?{...entry,status:'inactive'}:entry||{status:'unknown'};
}

export function executionItemsOnDay(items,day){
  return items.filter(({entity})=>{
    const planned=entity.scheduleStart && entity.scheduleEnd && entity.scheduleStart<=day && day<=entity.scheduleEnd;
    return Boolean(interruptionReportOf(entity,day)) || (planned && !executionInterruption(entity,day)) || (entity.executionReports||[]).some(report=>report && !report.trashed && executionReportDay(report)===day)
      || (entity.executionHistory||[]).some(entry=>entry?.type==='daily_status' && entry.day===day);
  });
}

export function executionWorkKey({kind,workId,id}){
  return JSON.stringify([kind,String(workId),String(id)]);
}
