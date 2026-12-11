import { jalaliDayNumber } from '../../domain/wbs/scheduling.js';
import { executionReportDay } from '../../domain/wbs/todayDomain.js';

export const TIMELINE_BAR_HEIGHT = 13;
export const TIMELINE_BAR_Y = (50 - TIMELINE_BAR_HEIGHT) / 2;

export function executionLane(entry, today){
  const { actual, item, range } = entry;
  const history = (entry.originalTask || item).executionHistory || [];
  const statuses = new Map();
  const observations = [];
  for(const event of history){
    const day = jalaliDayNumber(event?.day);
    if(day === null || day > today)continue;
    if(event.type === 'daily_status')statuses.set(day,event);
    if(event.type === 'progress_updated' && Number(event.progress) > 0)observations.push(day);
  }
  for(const report of item.executionReports || []){
    const day = jalaliDayNumber(executionReportDay(report));
    if(!report?.trashed && !report?.noteOnly && report?.progress!==0 && day !== null && day <= today && statuses.get(day)?.status !== 'inactive')observations.push(day);
  }
  for(const [day,event] of statuses){
    if(event.status === 'active')observations.push(day);
  }
  const inactive = [...statuses].filter(([,event])=>event.status === 'inactive')
    .map(([start,event])=>({start,end:start+1,event}));
  const stops = history.flatMap(event=>{
    if(!['planned_pause','execution_obstacle'].includes(event?.type))return [];
    const start = jalaliDayNumber(event.day);
    if(start === null || start > today || (actual?.end != null && start > actual.end))return [];
    const resumed = jalaliDayNumber(event.resumedOn);
    if(!event.multiday)return [{start,end:start+1,event}];
    // Scheduled pauses without a real resumption use the existing forecast gaps.
    if(resumed === null && event.type === 'planned_pause' && !event.isDailyReport)return [];
    const end = Math.min(resumed ?? today+1,(actual?.end ?? today)+1);
    return end>start?[{start,end,event}]:[];
  });
  const forecast = (entry.segments?.length ? entry.segments : range ? [range] : [])
    .map(segment=>({start:segment.start,end:segment.end+1}));
  if(!actual)return {worked:[],forecast,inactive,stops};

  const through = actual.end ?? Math.max(actual.start,...observations);
  const downtime = stops.filter(stop=>stop.event.durationHours==null || stop.event.durationHours>=24 || stop.event.multiday);
  const worked = subtractIntervals([{start:actual.start,end:through+1}],[
    ...inactive,...downtime,
  ]);
  return {worked,inactive,stops,forecast:actual.end!==null?[]:
    subtractIntervals(forecast.map(segment=>({...segment,start:Math.max(segment.start,through+1)}))
      .filter(segment=>segment.end>segment.start),[...inactive,...downtime])};
}

export function executionProgressSegments(segments, progress){
  let remaining=segments.reduce((total,part)=>total+part.end-part.start,0)*
    Math.max(0,Math.min(100,Number(progress)||0))/100;
  const completed=[];
  for(const part of segments){
    if(remaining<=0)break;
    const length=Math.min(remaining,part.end-part.start);
    completed.push({start:part.start,end:part.start+length});
    remaining-=length;
  }
  return completed;
}

export function subtractIntervals(segments, gaps){
  for(const gap of gaps){
    segments = segments.flatMap(segment=>{
      if(gap.end<=segment.start || gap.start>=segment.end)return [segment];
      return [
        {start:segment.start,end:Math.min(gap.start,segment.end)},
        {start:Math.max(gap.end,segment.start),end:segment.end},
      ].filter(part=>part.end>part.start);
    });
  }
  return segments;
}
