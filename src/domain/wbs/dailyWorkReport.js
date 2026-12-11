import {executionReportDay} from './todayDomain.js';

const percent=value=>Number.isFinite(value) && value>=0 && value<=100;

export function priorReportProgress(entity,day,today){
  const events=[];
  for(const entry of entity.executionHistory || []){
    if(entry?.type==='progress_updated' && percent(entry.progress))events.push({day:entry.day,at:entry.at,progress:entry.progress});
  }
  for(const report of entity.executionReports || []){
    const progress=report?.production ? report.production.progressTotal : report?.progress;
    if(!report || report.trashed || report.noteOnly || !percent(progress))continue;
    events.push({day:executionReportDay(report),at:report.updatedAt??report.createdAt,progress});
  }
  const earlier=events.filter(row=>row.day && row.day<day).sort((a,b)=>a.day.localeCompare(b.day) || (a.at||0)-(b.at||0)).at(-1);
  const existing=(entity.executionReports || []).find(report=>report && !report.trashed && executionReportDay(report)===day);
  return {
    previous:earlier?.progress ?? existing?.production?.previousProgress ??
      (day===today && !events.some(row=>row.day>day) ? Number(entity.progress)||0 : 0),
    hasLater:events.some(row=>row.day>day),
  };
}

export function crewAttendance(project,contactId,day){
  return contactId ? project?.executionCrewAttendance?.[day]?.[String(contactId)] ?? null : null;
}

function timeRange(value){
  const {arrival='',departure=''}=value || {};
  if(!arrival && !departure)return null;
  const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if(!time.test(arrival) || !time.test(departure) || arrival===departure)return false;
  return {arrival,departure,nextDay:departure<arrival};
}

export function validateCrewAttendance(input){
  if(!input)return {ok:true,value:null};
  const principal=input.principal??null;
  const workers=input.workers??null;
  if((principal!==null && typeof principal!=='boolean') ||
    (workers!==null && (!Number.isInteger(workers) || workers<0 || workers>999)))return {ok:false};
  const principalHours=timeRange(input.principalHours);
  const crewHours=timeRange(input.crewHours);
  if(principalHours===false || crewHours===false || (principalHours && principal!==true) ||
    (crewHours && !(workers>0)))return {ok:false};
  return {ok:true,value:principal!==null || workers!==null ? {principal,workers,principalHours,crewHours} : null};
}
export function mergeExecutionCrewAttendance(cloud={},local={}){
  const merged={...cloud};
  for(const [day,contacts] of Object.entries(local || {})){
    const records={...merged[day]};
    for(const [contactId,record] of Object.entries(contacts)){
      if(!records[contactId] || (record.updatedAt??0)>(records[contactId].updatedAt??0)){
        records[contactId]=record;
      }
    }
    merged[day]=records;
  }
  return merged;
}

