import {jalaliDayNumber, scheduleDate} from './scheduling.js';

export const PROJECT_WEEKDAYS = ['یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه','شنبه'];

export function projectClosedWeekdays(project){
  const days=project?.settings?.closedWeekdays;
  return Array.isArray(days)?days.filter(day=>Number.isInteger(day) && day>=0 && day<7):[5];
}

export function projectDayOverride(project,date){
  const value=project?.settings?.calendarDayOverrides?.[date];
  return value==='closed' || value==='open' ? value : '';
}

export function isProjectClosed(project,date){
  const override=projectDayOverride(project,date);
  if(override)return override==='closed';
  const day=jalaliDayNumber(date);
  return day!==null && projectClosedWeekdays(project).includes(new Date(day*86400000).getUTCDay());
}

export function closedProjectDates(project,start,endExclusive){
  const dates=[];
  for(let day=start;day<endExclusive;day++){
    if(isProjectClosed(project,scheduleDate(day)))dates.push(day);
  }
  return dates;
}
