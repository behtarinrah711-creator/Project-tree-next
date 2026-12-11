import { formatJalaliWithWeekday } from '../../ui/jalali.js';
import { openWbsSheet } from './wbsSheet.js';
import { jalaliDayNumber, scheduleDate } from '../../domain/wbs/scheduling.js';
import { isStage } from '../../domain/wbs/normalize.js';
import { formatTimelineDate } from './timelineDetailsFormatting.js';
import { viewTitle } from './viewFrame.js';

import { TIMELINE_BAR_HEIGHT as BAR_HEIGHT, TIMELINE_BAR_Y as BAR_Y, subtractIntervals, executionProgressSegments } from './timelineExecutionLane.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgElement(documentRef, name, attrs = {}){
  const element = documentRef.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}
function clamp(value, min, max){ return Math.max(min, Math.min(max, value)); }
function detailForeignObject(documentRef, { className, x, y, width, height, text, dir = 'rtl' }){
  const foreign = svgElement(documentRef, 'foreignObject', { class:`wbs-gantt-detail ${className}`, x, y, width, height });
  const label = documentRef.createElement('div');
  label.className = 'wbs-gantt-detail-label'; label.dir = dir; label.textContent = text; foreign.appendChild(label); return foreign;
}
function paintProgressPresentation(bar){
  const progress = Math.max(0, Math.min(100, Number(bar.dataset.progress) || 0));
  bar.classList.toggle('is-complete', progress >= 100);
}
function paintRowDetails(documentRef, line, entry, domain, today){
  const canvas = line.querySelector('.wbs-gantt-scale-canvas');
  const bar = canvas?.querySelector('.wbs-gantt-bar');
  const barForeign = bar?.closest('.wbs-gantt-scale-foreign');
  if(!canvas || !entry)return;
  canvas.querySelectorAll('.wbs-gantt-detail,.wbs-gantt-actual-progress-fill,.wbs-gantt-planned-marker,.wbs-gantt-delay-dash,.wbs-gantt-stop-bar,.wbs-gantt-delay-hit').forEach(node => node.remove());
  if(!bar || !barForeign || !entry.range){
    paintDelayDetails(documentRef,canvas,entry,domain,BAR_Y,entry.baseline);
    return;
  }
  const rowHeight = Number(canvas.getAttribute('height')) || (line.classList.contains('is-two-line') ? 46 : 36);
  const canvasWidth = Number(canvas.getAttribute('width')) || 1;
  const barX = Number(barForeign.getAttribute('x')) || 0;
  const barWidth = Math.max(1, Number(barForeign.getAttribute('width')) || 1);
  const barY = BAR_Y;
  const bars=Array.from(canvas.querySelectorAll('.wbs-gantt-bar'));
  for(const part of bars){
    const foreign=part.closest('.wbs-gantt-scale-foreign');
    foreign.setAttribute('height', String(BAR_HEIGHT));
    foreign.setAttribute('y', String(barY));
    paintProgressPresentation(part);
  }
  const title = String(entry.item?.text || entry.item?.title || '').trim();
  if(title){
    const titleWidth = Math.min(canvasWidth, Math.max(84, Math.min(180, Math.max(barWidth, title.length * 7))));
    const titleX = clamp(barX + (barWidth - titleWidth) / 2, 0, Math.max(0, canvasWidth - titleWidth));
    canvas.appendChild(detailForeignObject(documentRef, { className:`wbs-gantt-detail-title${isStage(entry.item) ? ' is-stage' : ''}`, x:titleX, y:Math.max(6, barY - 11), width:titleWidth, height:12, text:title }));
  }

  const dateWidth = 46;
  const dateY = barY;
  if(entry.item.kind==='milestone'){
    const dateX=clamp(barX+barWidth-4,0,Math.max(0,canvasWidth-dateWidth));
    canvas.appendChild(detailForeignObject(documentRef,{className:'wbs-gantt-detail-date is-finish',
      x:dateX,y:dateY,width:dateWidth,height:BAR_HEIGHT,text:formatTimelineDate(entry.range.endDate),dir:'ltr'}));
    return;
  }
  const startX = clamp(barX - dateWidth + 4, 0, Math.max(0, canvasWidth - dateWidth));
  const lastBar=bars.at(-1).closest('.wbs-gantt-scale-foreign');
  const endEdge=Number(lastBar.getAttribute('x'))+Number(lastBar.getAttribute('width'));
  const finishX = clamp(endEdge - 4, 0, Math.max(0, canvasWidth - dateWidth));
  canvas.appendChild(detailForeignObject(documentRef, { className:'wbs-gantt-detail-date is-start', x:startX, y:dateY, width:dateWidth, height:BAR_HEIGHT, text:formatTimelineDate(entry.range.startDate), dir:'ltr' }));
  canvas.appendChild(detailForeignObject(documentRef, { className:'wbs-gantt-detail-date is-finish', x:finishX, y:dateY, width:dateWidth, height:BAR_HEIGHT, text:formatTimelineDate(entry.range.endDate), dir:'ltr' }));
  const baseline=entry.baseline||null;
  const planned=plannedMarker(entry,bar,today,baseline);
  if(domain && planned){
    const radius=4;
    const position=(planned.day-domain.start)*canvasWidth/(domain.endExclusive-domain.start);
    const baselineBar=canvas.querySelector('.wbs-gantt-baseline-bar');
    const y=baselineBar && baseline?Number(baselineBar.getAttribute('y'))+Number(baselineBar.getAttribute('height'))/2
      :barY+BAR_HEIGHT/2;
    const text='٪'+new Intl.NumberFormat('fa-IR',{maximumFractionDigits:1}).format(planned.percent);
    const marker=svgElement(documentRef,'polygon',{
      class:'wbs-gantt-planned-marker',
      points:`${position},${y-radius} ${position+radius},${y} ${position},${y+radius} ${position-radius},${y}`,
    });
    const description=svgElement(documentRef,'title');
    description.textContent=text+(baseline?' طبق برنامهٔ مبنا':' طبق برنامهٔ جاری');
    marker.appendChild(description);
    canvas.appendChild(marker);
    canvas.appendChild(detailForeignObject(documentRef,{
      className:'wbs-gantt-detail-planned is-left-of-marker',
      x:clamp(position-21,0,Math.max(0,canvasWidth-42)),y:Math.min(rowHeight-11,y+radius+1),width:42,height:11,text,
    }));
  }
  paintDelayDetails(documentRef,canvas,entry,domain,barY,baseline);
  paintActualPercentage(documentRef,canvas,bar,entry,barX,barWidth,barY,canvasWidth);
}

function paintActualPercentage(documentRef,canvas,bar,entry,barX,barWidth,barY,canvasWidth){
  const progress=Math.max(0,Math.min(100,Number(bar.dataset.progress)||0));
  if(!progress)return;
  const text=`٪${new Intl.NumberFormat('fa-IR',{useGrouping:false,maximumFractionDigits:1}).format(progress)}${entry.actual?.end!=null?' ✓':''}`;
  const width=Math.max(23,text.length*7+6);
  const geometry=element=>{
    const x=Number(element.getAttribute('x'));
    return {start:Math.max(0,x),end:Math.min(canvasWidth,x+Number(element.getAttribute('width')))};
  };
  const rects=selector=>Array.from(canvas.querySelectorAll(selector),geometry);
  const stops=rects('.wbs-gantt-stop-bar');
  let filled;
  let unfilled;
  if(entry.actual){
    const lane=rects('.wbs-gantt-actual-bar rect,.wbs-gantt-remaining-bar rect').sort((a,b)=>a.start-b.start);
    const available=subtractIntervals(lane,stops);
    filled=executionProgressSegments(available,progress);
    unfilled=subtractIntervals(available,filled);
    for(const part of filled){
      canvas.appendChild(svgElement(documentRef,'rect',{
        class:'wbs-gantt-actual-progress-fill',x:part.start,y:barY,
        width:part.end-part.start,height:BAR_HEIGHT,rx:3,
      }));
    }
  }else{
    const segments=rects('.wbs-gantt-scale-foreign');
    const fillEdge=barX+barWidth*progress/100;
    filled=[{start:barX,end:Math.min(canvasWidth,fillEdge)}];
    unfilled=subtractIntervals(segments,filled);
  }
  const findSpace=segments=>subtractIntervals(segments,stops).find(part=>part.end-part.start>=width);
  const onFill=findSpace(filled);
  const regularPlacement=onFill || findSpace(unfilled);
  const candidates=entry.actual ? [...filled,...unfilled] : rects('.wbs-gantt-scale-foreign');
  const placement=regularPlacement || subtractIntervals(candidates,stops)
    .reduce((widest, part) => !widest || part.end-part.start>widest.end-widest.start ? part : widest,null);
  if(!placement || placement.end<=placement.start)return;
  const labelWidth=Math.min(width,placement.end-placement.start);
  const filledPlacement=onFill || (!regularPlacement &&
    filled.some(part=>placement.start>=part.start && placement.end<=part.end));
  const label=detailForeignObject(documentRef,{
    className:'wbs-gantt-detail-actual'+(filledPlacement?'':' is-unfilled'),
    x:placement.end-labelWidth,y:barY,width:labelWidth,height:BAR_HEIGHT,text,dir:'rtl',
  });
  if(labelWidth<width){
    const textBox=label.firstElementChild;
    const naturalWidth=width-4;
    Object.assign(textBox.style,{
      position:'absolute', left:'50%', marginLeft:`-${naturalWidth/2}px`, width:`${naturalWidth}px`,
      justifyContent:'center', transform:`scaleX(-${Math.min(1,labelWidth/naturalWidth)})`,
    });
  }
  canvas.appendChild(label);
}

function plannedMarker(entry,bar,today,baseline){
  const range=baseline||entry.range;
  if(entry.item.kind==='milestone' || today<range.start || today>range.end)return null;
  const percent=baseline?(range.end===range.start?100:100*(today-range.start)/(range.end-range.start)):
    (bar.dataset.planned===''?NaN:Number(bar.dataset.planned));
  if(!Number.isFinite(percent))return null;
  const segments=!baseline && entry.segments?.length?entry.segments:[range];
  let remaining=segments.reduce((total,part)=>total+part.end-part.start+1,0)*percent/100;
  for(const part of segments){
    const duration=part.end-part.start+1;
    if(remaining<=duration)return {percent,day:part.start+remaining};
    remaining-=duration;
  }
  return {percent,day:range.end+1};
}

function paintDelayDetails(documentRef,canvas,entry,domain,barY,baseline){
  if(!domain || entry.grouping && entry.kind!=='work')return;
  const width=Number(canvas.getAttribute('width'));
  const position=day=>(day-domain.start)*width/(domain.endExclusive-domain.start);
  const history=(entry.originalTask || entry.item).executionHistory||[];
  const interruptions=history.filter(event=>['planned_pause','execution_obstacle'].includes(event?.type));
  const fa=new Intl.NumberFormat('fa-IR');
  const y=barY+BAR_HEIGHT/2;
  const marker=(start,end,kind,title,event,finishDelay=0)=>{
    if(end<=start || end<=domain.start || start>=domain.endExclusive)return;
    const x=clamp(position(start),5,width-5);
    const endX=clamp(position(end),0,width);
    const isStop=kind==='allowed' || kind==='unallowed';
    const startX=Math.max(0,position(start));
    const mark=isStop?svgElement(documentRef,'rect',{
      class:`wbs-gantt-stop-bar is-${kind}`,x:startX,y:barY,width:endX-startX,height:BAR_HEIGHT,rx:3,
    }):svgElement(documentRef,'line',{
      class:`wbs-gantt-delay-dash is-${kind}`,x1:startX,x2:endX,y1:y,y2:y,
    });
    canvas.appendChild(mark);
    const hit=svgElement(documentRef,'foreignObject',isStop?{
      class:'wbs-gantt-delay-hit',x:startX,y:barY,width:endX-startX,height:BAR_HEIGHT,
    }:{
      class:'wbs-gantt-delay-hit',x:x-14,y:y-14,width:28,height:28,
    });
    const button=documentRef.createElement('button');
    button.type='button';
    button.className=`wbs-gantt-delay-button is-${kind}`;
    button.setAttribute('aria-label',title+' · '+(entry.item.text||entry.item.title||''));
    button.addEventListener('click',click=>{
      click.stopPropagation();
      openWbsSheet({title,showSave:false,autoFocus:false,body(root){
        const list=documentRef.createElement('dl');
        for(const [label,value] of [
          ['کار',entry.item.text||entry.item.title],
          ['بازه',kind==='inactive'?formatJalaliWithWeekday(scheduleDate(start)):
            (kind==='variance'?'تأخیر از ':'توقف از ')+formatJalaliWithWeekday(scheduleDate(start))+' تا '+formatJalaliWithWeekday(scheduleDate(end-1))+'، معادل '+fa.format(end-start)+' روز'],
          ['مدت ثبت‌شده',!event?.multiday && event?.durationHours?fa.format(event.durationHours)+' ساعت':''],
          [kind==='variance'?'تاریخ به‌روز':'شروع مجدد کار',kind==='inactive' || event && !event.multiday?''
            :event?.resumedOn?formatJalaliWithWeekday(event.resumedOn)
            :event && !event.resumeOn?'ثبت نشده':formatJalaliWithWeekday(scheduleDate(end))],
          ['دلیل',event?.reason||'دلیل ثبت نشده'],
          ['توضیحات',event?.description],
          ['تأخیر پایان نسبت به مبنا',finishDelay?fa.format(finishDelay)+' روز':''],
        ]){
          if(!value)continue;
          const name=documentRef.createElement('dt');
          const detail=documentRef.createElement('dd');
          name.textContent=label;detail.textContent=value;
          list.append(name,detail);
        }
        root.appendChild(list);
      }});
    });
    mark.addEventListener('click',()=>button.click());
    hit.appendChild(button);
    canvas.appendChild(hit);
  };
  const endDelay=baseline && entry.range?Math.max(0,entry.range.end-baseline.end):0;
  const drawStop=(start,end,event)=>marker(start,end,event?.type==='execution_obstacle'?'unallowed':'allowed',
    event?.type==='execution_obstacle'?'توقف غیرمجاز':'توقف مجاز',event,endDelay);
  const recordedStops=entry.lane?.stops || [];
  const gaps=[];
  if(!entry.actual && baseline && entry.range && entry.range.start>baseline.start){
    const event=history.findLast(value=>value?.type==='start_delayed' &&
      jalaliDayNumber(value.day)>=baseline.start && jalaliDayNumber(value.day)<=entry.range.start);
    marker(baseline.start,entry.range.start,'variance','تأخیر شروع',event,endDelay);
  }
  const segments=entry.segments||[];
  let hasGap=false;
  for(const [index,segment] of segments.entries()){
    const start=index?segments[index-1].end+1:entry.interruptionStart??entry.range?.start;
    if(!Number.isFinite(start) || segment.start<=start)continue;
    hasGap=true;
    const event=interruptions.find(value=>jalaliDayNumber(value.day)===start);
    gaps.push({start,end:segment.start});
    if(event){
      // A reported actual resumption takes precedence over an estimated gap.
      if(!recordedStops.some(stop=>stop.start===start && stop.event.resumedOn))drawStop(start,segment.start,event);
    }else marker(start,segment.start,'variance','وقفهٔ اجرا',event,endDelay);
  }
  for(const stop of recordedStops){
    if(stop.event.resumedOn || !gaps.some(gap=>gap.start===stop.start && gap.end>=stop.end)){
      drawStop(stop.start,stop.end,stop.event);
    }
  }
  for(const {start,end,event} of entry.lane?.inactive || []){
    if(![...gaps,...recordedStops].some(stop=>start>=stop.start && start<stop.end)){
      marker(start,end,'inactive','غیرفعال روزانه',event);
    }
  }
  if(!entry.actual && endDelay && !hasGap && entry.range.start<=baseline.start){
    marker(baseline.end+1,entry.range.end+1,'variance','تأخیر پایان');
  }
}
function separatorRows(gantt, entries){
  const names = [...gantt.querySelectorAll('.wbs-gantt-name')]; const lines = [...gantt.querySelectorAll('.wbs-gantt-line')];
  entries.forEach((entry, index) => { const separatedRoot = entry.depth === 0 && index > 0; names[index]?.classList.toggle('wbs-gantt-package-separator', separatedRoot); lines[index]?.classList.toggle('wbs-gantt-package-separator', separatedRoot); });
}
function localTodayDayNumber(){
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Tehran', year:'numeric', month:'2-digit', day:'2-digit' })
    .formatToParts(new Date()).reduce((out, part) => ({ ...out, [part.type]:part.value }), {});
  return Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000);
}
function timelineDomainFromSignature(signature){
  const parts = String(signature || '').split(':'); const start = Number(parts[1]); const endExclusive = Number(parts[2]);
  return Number.isFinite(start) && Number.isFinite(endExclusive) && endExclusive > start ? { start, endExclusive } : null;
}
function todayX(canvas, domain, today){
  const width = Number(canvas?.getAttribute('width')) || 0;
  if(!width || !domain || today < domain.start || today >= domain.endExclusive) return null;
  return ((today - domain.start) / (domain.endExclusive - domain.start)) * width;
}
function paintTodayIndicator(gantt, documentRef){
  gantt.querySelectorAll('.wbs-gantt-today-line,.wbs-gantt-today-label').forEach(node => node.remove());
  const domain = timelineDomainFromSignature(gantt.dataset.timescaleSignature); const today = localTodayDayNumber();
  if(!domain || today < domain.start || today >= domain.endExclusive) return;
  const headerCanvas = gantt.querySelector('.wbs-gantt-scale-header-canvas'); const headerX = todayX(headerCanvas, domain, today);
  if(headerCanvas && headerX !== null){
    headerCanvas.appendChild(svgElement(documentRef, 'line', { class:'wbs-gantt-today-line is-header', x1:headerX, x2:headerX, y1:16, y2:42 }));
    const labelWidth = 38; const width = Number(headerCanvas.getAttribute('width')) || labelWidth; const labelX = clamp(headerX - labelWidth / 2, 0, Math.max(0, width - labelWidth));
    const foreign = svgElement(documentRef, 'foreignObject', { class:'wbs-gantt-today-label', x:labelX, y:1, width:labelWidth, height:16 });
    const label = documentRef.createElement('div'); label.textContent = 'امروز'; foreign.appendChild(label); headerCanvas.appendChild(foreign);
  }
  gantt.querySelectorAll('.wbs-gantt-scale-canvas').forEach(canvas => {
    const x = todayX(canvas, domain, today); if(x === null) return;
    const height = Number(canvas.getAttribute('height')) || 36;
    canvas.appendChild(svgElement(documentRef, 'line', { class:'wbs-gantt-today-line', x1:x, x2:x, y1:0, y2:height }));
  });
}

function paintBaselineIndicator(gantt, documentRef){
  gantt.querySelectorAll('.wbs-gantt-baseline-line,.wbs-gantt-baseline-label,.wbs-gantt-baseline-mark').forEach(node => node.remove());
  const domain = timelineDomainFromSignature(gantt.dataset.timescaleSignature);
  const baseline = Number(gantt.dataset.baselineDay || NaN);
  if(!domain || !Number.isFinite(baseline) || baseline < domain.start || baseline >= domain.endExclusive) return;
  const headerCanvas = gantt.querySelector('.wbs-gantt-scale-header-canvas');
  const headerX = todayX(headerCanvas, domain, baseline);
  if(headerCanvas && headerX !== null){
    headerCanvas.appendChild(svgElement(documentRef, 'line', {
      class:'wbs-gantt-baseline-line is-header', x1:headerX, x2:headerX, y1:16, y2:42,
    }));
    const labelWidth = 46;
    const width = Number(headerCanvas.getAttribute('width')) || labelWidth;
    const labelX = clamp(headerX + 4, 0, Math.max(0, width - labelWidth));
    const foreign = svgElement(documentRef, 'foreignObject', { class:'wbs-gantt-baseline-label', x:labelX, y:2, width:labelWidth, height:14 });
    const label = documentRef.createElement('div');
    label.textContent = 'پایان مصوب';
    foreign.appendChild(label);
    headerCanvas.appendChild(foreign);
    headerCanvas.appendChild(svgElement(documentRef, 'polygon', {
      class:'wbs-gantt-baseline-mark',
      points:`${headerX},30 ${headerX + 5},34 ${headerX},38 ${headerX - 5},34`,
    }));
  }
  gantt.querySelectorAll('.wbs-gantt-scale-canvas').forEach(canvas => {
    const x = todayX(canvas, domain, baseline);
    if(x === null) return;
    const height = Number(canvas.getAttribute('height')) || 36;
    canvas.appendChild(svgElement(documentRef, 'line', {
      class:'wbs-gantt-baseline-line', x1:x, x2:x, y1:0, y2:height,
    }));
  });
}

export function applyTimelineDetails(gantt, entries, documentRef = document){
  if(!gantt?.classList.contains('is-scale-enhanced') || !gantt.dataset.timescaleSignature) return;
  const headerTitle = gantt.querySelector('.wbs-gantt-project-title'); if(headerTitle) headerTitle.textContent = viewTitle('timeline');
  const lines = [...gantt.querySelectorAll('.wbs-gantt-line')];
  if(!lines.length || !lines.every(line => line.querySelector('.wbs-gantt-scale-canvas'))) return;
  const detailState = lines.map((line, index) => {
    const entry = entries[index];
    const bar = line.querySelector('.wbs-gantt-bar');
    return `${entry?.item?.id || ''}:${entry?.item?.text || entry?.item?.title || ''}:${bar?.dataset.progress || ''}:${bar?.dataset.planned || ''}`;
  }).join('|');
  const today = localTodayDayNumber();
  const signature = `${today}|${gantt.dataset.timescaleSignature}|${gantt.dataset.baselineDay || ''}|${detailState}|${entries.map(entry=>JSON.stringify(entry.item.executionHistory||[])).join('|')}`;
  const domain = timelineDomainFromSignature(gantt.dataset.timescaleSignature);
  const expectedDetails = lines.reduce((sum, line, index) => {
    const entry = entries[index];
    if(!entry?.range) return sum;
    const bar = line.querySelector('.wbs-gantt-bar');
    if(!bar) return sum;
    const titleCount = String(entry.item?.text || entry.item?.title || '').trim() ? 1 : 0;
    const baseline=entry.baseline||null;
    const plannedCount = domain && plannedMarker(entry,bar,today,baseline) ? 1 : 0;
    return sum + titleCount + (entry.item.kind==='milestone'?1:2) + plannedCount;
  }, 0);
  const shouldShowToday = domain && today >= domain.start && today < domain.endExclusive;
  const todayReady = shouldShowToday ? Boolean(gantt.querySelector('.wbs-gantt-today-line')) : !gantt.querySelector('.wbs-gantt-today-line');
  const shouldShowBaseline = Number.isFinite(Number(gantt.dataset.baselineDay || NaN));
  const baselineReady = shouldShowBaseline ? Boolean(gantt.querySelector('.wbs-gantt-baseline-line')) : !gantt.querySelector('.wbs-gantt-baseline-line');
  if(gantt.dataset.timelineDetailsSignature === signature && gantt.querySelectorAll('.wbs-gantt-detail:not(.wbs-gantt-detail-actual)').length === expectedDetails && todayReady && baselineReady) return;
  separatorRows(gantt, entries);
  lines.forEach((line, index) => paintRowDetails(documentRef, line, entries[index], domain, today));
  paintTodayIndicator(gantt, documentRef);
  paintBaselineIndicator(gantt, documentRef);
  gantt.dataset.timelineDetailsSignature = signature;
}
