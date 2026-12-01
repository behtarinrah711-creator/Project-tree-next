import { timelineByElement } from './timelineRows.js';
import { isStage, isWork, progressOf, scheduleEndOf, scheduleStartOf } from '../../domain/wbs/normalize.js';
import { rollupProgress } from '../../domain/wbs/estimate.js';
import { gregorianToJalali, jalaliToGregorian } from '../../ui/jalali.js';
import { applyTimelineDetails } from './timelineDetails.js';
import { applyTimelineDependencies } from './timelineDependencies.js';
import { applyTimelineStickyHeader } from './timelineStickyHeader.js';
import { ensureViewToolbar } from './viewToolbar.js';
import { activeWorkTasks } from '../../domain/wbs/workTaskModel.js';
import { actualProgress, baselineFinishDay, jalaliDayNumber, plannedProgressOf, scheduleRangeOf } from '../../domain/wbs/scheduling.js';
import { ganttConfig } from './timelineViewOptions.js';
import { applyTimelineCpm } from './timelineCpm.js';

const MONTHS = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const SEASONS = ['بهار','تابستان','پاییز','زمستان'];
const TIMESCALE_ICON = 'M120-240q-33 0-56.5-23.5T40-320q0-33 23.5-56.5T120-400h10.5q4.5 0 9.5 2l182-182q-2-5-2-9.5V-600q0-33 23.5-56.5T400-680q33 0 56.5 23.5T480-600q0 2-2 20l102 102q5-2 9.5-2h21q4.5 0 9.5 2l142-142q-2-5-2-9.5V-640q0-33 23.5-56.5T840-720q33 0 56.5 23.5T920-640q0 33-23.5 56.5T840-560h-10.5q-4.5 0-9.5-2L678-420q2 5 2 9.5v10.5q0 33-23.5 56.5T600-320q-33 0-56.5-23.5T520-400v-10.5q0-4.5 2-9.5L420-522q-5 2-9.5 2H400q-2 0-20-2L198-340q2 5 2 9.5v10.5q0 33-23.5 56.5T120-240Z';
const SVG_NS = 'http://www.w3.org/2000/svg';
const TIMESCALES = [
  { id:'day', label:'روزانه', dayWidth:32, minSpan:28, shade:.2 },
  { id:'week', label:'هفتگی', dayWidth:24, minSpan:28, shade:.4 },
  { id:'month', label:'ماهانه', dayWidth:6, minMonths:3, shade:.6 },
  { id:'quarter', label:'سه‌ماهه', dayWidth:1.8, minMonths:12, shade:.8 },
  { id:'year', label:'سالانه', dayWidth:.6, minYears:3, shade:1 },
];
let observer = null;
let enhanceQueued = false;
let resizeFrame = 0;
let observedRoot = null;
let resizeCallback = null;
let timescaleIndex = 1;

function dayNumber(value){
  const [jy, jm, jd] = String(value || '').split('/').map(Number);
  if(!jy || !jm || !jd) return null;
  return dayFromJalali(jy, jm, jd);
}

function dayFromJalali(jy, jm, jd){
  const g = jalaliToGregorian(jy, jm, jd);
  return Math.floor(Date.UTC(g.gy, g.gm - 1, g.gd) / 86400000);
}

function jalaliFromDay(day){
  const date = new Date(day * 86400000);
  return gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function faNumber(value){
  return new Intl.NumberFormat('fa-IR', { useGrouping:false, maximumFractionDigits:2 }).format(value);
}

function formatProgress(value){
  return `٪${faNumber(value)}`;
}

function rangeLabel(startDay, endDay){
  const a = jalaliFromDay(startDay);
  const b = jalaliFromDay(endDay);
  if(a.jy === b.jy && a.jm === b.jm){
    return `${faNumber(a.jd)} تا ${faNumber(b.jd)} ${MONTHS[a.jm - 1]}`;
  }
  return `${faNumber(a.jd)} ${MONTHS[a.jm - 1]} تا ${faNumber(b.jd)} ${MONTHS[b.jm - 1]}`;
}

function scheduleRange(item){
  return scheduleRangeOf(item);
}

function projectLabel(project){
  return String(project?.name || project?.title || project?.text || project?.label || 'پروژه');
}

function displayedProgress(item){
  const value = actualProgress(item);
  return Math.max(0, Math.min(100, Number(value) || 0));
}

function materialIcon(path, className = ''){
  return `<svg${className ? ` class="${className}"` : ''} viewBox="0 -960 960 960" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

function currentTimescale(){
  return TIMESCALES[timescaleIndex] || TIMESCALES[1];
}

function paintCorner(gantt, project, windowRef, documentRef){
  const corner = gantt.querySelector('.wbs-gantt-corner');
  if(!corner) return;
  let toggle = gantt.parentElement?.querySelector(':scope > .wbs-timeline-view-header .wbs-timescale-toggle') || gantt.querySelector('.wbs-timescale-toggle');
  if(!toggle){
    corner.textContent = '';
    toggle = documentRef.createElement('button');
    toggle.type = 'button';
    toggle.className = 'wbs-timescale-toggle';
    toggle.innerHTML = `<svg class="wbs-timescale-shade" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="1" height="1" fill="currentColor"/></svg>${materialIcon(TIMESCALE_ICON, 'wbs-timescale-icon')}<span class="wbs-timescale-label"></span>`;
    toggle.addEventListener('click', () => {
      timescaleIndex = (timescaleIndex + 1) % TIMESCALES.length;
      scheduleEnhance(windowRef, documentRef);
    });
    corner.append(toggle);
  }
  corner.querySelector('.wbs-gantt-project-title')?.remove();
  let workPackagesTitle = corner.querySelector('.wbs-gantt-work-packages-title');
  if(!workPackagesTitle){
    workPackagesTitle = documentRef.createElement('span');
    workPackagesTitle.className = 'wbs-gantt-work-packages-title';
    corner.appendChild(workPackagesTitle);
  }
  workPackagesTitle.textContent = 'مراحل و کارها';
  const scale = currentTimescale();
  toggle.classList.toggle('is-past-midpoint', scale.shade >= .4);
  toggle.setAttribute('aria-label', `نمای ${scale.label}`);
  toggle.setAttribute('title', scale.label);
  toggle.querySelector('.wbs-timescale-shade rect')?.setAttribute('opacity', String(scale.shade));
  const label = toggle.querySelector('.wbs-timescale-label');
  if(label) label.textContent = scale.label;
}

function monthStart(day){
  const j = jalaliFromDay(day);
  return dayFromJalali(j.jy, j.jm, 1);
}

function addJalaliMonths(day, count){
  const j = jalaliFromDay(day);
  const absolute = (j.jy * 12) + (j.jm - 1) + count;
  const jy = Math.floor(absolute / 12);
  const jm = (absolute % 12) + 1;
  return dayFromJalali(jy, jm, 1);
}

function quarterStart(day){
  const j = jalaliFromDay(day);
  const jm = (Math.floor((j.jm - 1) / 3) * 3) + 1;
  return dayFromJalali(j.jy, jm, 1);
}

function yearStart(day){
  const j = jalaliFromDay(day);
  return dayFromJalali(j.jy, 1, 1);
}

function baselineRange(item){
  if(item?.trashed || !item)return null;
  const children=[...(item.subtasks||[]),...(item.workTasks||[])].map(baselineRange).filter(Boolean);
  if(children.length){
    return {start:Math.min(...children.map(range=>range.start)),end:Math.max(...children.map(range=>range.end))};
  }
  const start=jalaliDayNumber(item.baselineStart), end=jalaliDayNumber(item.baselineEnd);
  return start!==null && end!==null && end>=start?{start,end}:null;
}

function rawTimelineRange(entries, baselineDay = null){
  const points = entries.flatMap(entry => [
    entry.range?.start,entry.range?.end,entry.item.due,entry.baseline?.start,entry.baseline?.end,
    ...(entry.segments||[]).flatMap(segment=>[segment.start,segment.end]),
  ].filter(Number.isFinite));
  if(Number.isFinite(baselineDay)) points.push(baselineDay);
  if(points.length){
    return { start:Math.min(...points), end:Math.max(...points) };
  }
  const today = Math.floor(Date.now() / 86400000);
  return { start:today, end:today + 27 };
}

function timelineDomain(entries, scale, baselineDay = null){
  const raw = rawTimelineRange(entries, baselineDay);
  if(scale.id === 'day' || scale.id === 'week'){
    return { start:raw.start, endExclusive:Math.max(raw.end + 1, raw.start + scale.minSpan) };
  }
  if(scale.id === 'month'){
    const start = monthStart(raw.start);
    const rawEndBoundary = addJalaliMonths(monthStart(raw.end), 1);
    return { start, endExclusive:Math.max(rawEndBoundary, addJalaliMonths(start, scale.minMonths)) };
  }
  if(scale.id === 'quarter'){
    const start = quarterStart(raw.start);
    const rawEndBoundary = addJalaliMonths(quarterStart(raw.end), 3);
    return { start, endExclusive:Math.max(rawEndBoundary, addJalaliMonths(start, scale.minMonths)) };
  }
  const start = yearStart(raw.start);