import { activeWorkTasks } from './workTaskModel.js';
import { gregorianToJalali, jalaliMonthLength, jalaliToGregorian } from '../../ui/jalali.js';
import { canHoldWorkTasks, lineTotal, scheduleEndOf, scheduleStartOf, taskCostOf, walkTree } from './normalize.js';

const MONTHS = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const SEASONS = ['بهار','تابستان','پاییز','زمستان'];

export const COSTLINE_RANGES = [
  { id: 'day', label: 'روزانه', days: 1, shade: .2 },
  { id: 'week', label: 'هفتگی', days: 7, shade: .4 },
  { id: 'week2', label: '۲ هفته', days: 14, shade: .6 },
  { id: 'month', label: 'ماهانه', days: null, shade: .8 },
  { id: 'quarter', label: '۳ ماهه', days: null, shade: 1 },
];

export const FUNDING_ROUTES = [
  ['owner','مستقیم کارفرما'], ['petty','شارژ تنخواه'], ['','مشخص نشده'],
];
export const PAYMENT_METHODS = [
  ['','مشخص نشده'], ['transfer','واریز'], ['cash','نقدی'], ['check','چک'],
];
export const FUNDING_ACCRUAL = [
  ['spread','پخش روی مدت'], ['start','ابتدای کار'], ['end','انتهای کار'],
];
const fundingRoute = value=>FUNDING_ROUTES.some(([key])=>key===value)?value:'';

export const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

const faNumber = value => new Intl.NumberFormat('fa-IR', { useGrouping:false, maximumFractionDigits:2 }).format(value);

export function jalaliDayNumber(value){
  if(!value) return null;
  const [jy, jm, jd] = String(value).split('/').map(Number);
  if(!jy || !jm || !jd) return null;
  const g = jalaliToGregorian(jy, jm, jd);
  return Math.floor(Date.UTC(g.gy, g.gm - 1, g.gd) / 86400000);
}

export function jalaliFromDay(day){
  const date = new Date(day * 86400000);
  const j = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
}

function jalaliPartsFromDay(day){
  const date = new Date(day * 86400000);
  return gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function weekdayIndex(jalaliDate){
  const day = jalaliDayNumber(jalaliDate);
  if(day == null) return 0;
  return (new Date(day * 86400000).getUTCDay() + 1) % 7;
}

export function durationDays(start, end){
  const a = jalaliDayNumber(start);
  const b = jalaliDayNumber(end);
  return a != null && b != null && b >= a ? b - a + 1 : 0;
}

export function workPath(tasks, itemId){
  let found = '';
  const search = (nodes, trail) => {
    (nodes || []).forEach(node => {
      if(!node || node.trashed) return;
      const next = trail.concat(node.text || '');
      if(String(node.id) === String(itemId)) found = next.filter(Boolean).join(' ← ');
      search(node.subtasks, next);
    });
  };
  search(tasks, []);
  return found;
}

export function collectPlannedWorks(tasksRoot, { includeUndated = false } = {}){
  const works = [];
  walkTree(tasksRoot, item => {
    if(!canHoldWorkTasks(item)) return;
    const tasks = activeWorkTasks(item);
    const parents=new Set(tasks.map(task=>task.parentTaskId).filter(Boolean));
    const units = tasks.length ? tasks.filter(task=>!parents.has(task.id)) : [item];
    units.forEach(unit => {
      const start = scheduleStartOf(unit);
      const amount = tasks.length ? taskCostOf(unit) : lineTotal(item);
      if(!amount || (!start && !includeUndated && !unit.costPaymentPlan?.length)) return;
      works.push({
        id:unit.id,
        itemId:item.id,
        text:unit.title || unit.text || '',
        type:unit.type || '',
        amount,
        paymentPlan:Array.isArray(unit.costPaymentPlan) ? unit.costPaymentPlan : [],
        fundingRoute:fundingRoute(unit.costFundingRoute),
        paymentMethod:unit.costPaymentMethod || '',
        accrual:unit.fundingAccrual || "spread",
        start,
        end:scheduleEndOf(unit),
        duration:durationDays(start,scheduleEndOf(unit)),
        path:workPath(tasksRoot,item.id),
        series:'planned',
      });
    });
  });
  return works;
}

function alignToWeekday(dayNumber, weekday){
  const current = (new Date(dayNumber * 86400000).getUTCDay() + 1) % 7;
  return dayNumber - ((current - weekday + 7) % 7);
}

function rangeLabel(startDay, endDay){
  const a = jalaliPartsFromDay(startDay);
  const b = jalaliPartsFromDay(endDay);
  if(a.jy === b.jy && a.jm === b.jm){
    return `${faNumber(a.jd)} تا ${faNumber(b.jd)} ${MONTHS[a.jm - 1]}`;
  }
  return `${faNumber(a.jd)} ${MONTHS[a.jm - 1]} تا ${faNumber(b.jd)} ${MONTHS[b.jm - 1]}`;
}

function monthBucket(jy, jm){
  const start = `${jy}/${String(jm).padStart(2, '0')}/01`;
  const startDay = jalaliDayNumber(start);
  const length = jalaliMonthLength(jy, jm);
  return {
    id: `m-${jy}-${jm}`,
    label: `${MONTHS[jm - 1]} ${faNumber(jy)}`,
    start,
    startDay,
    endDay: startDay + length - 1,
    total: 0,
    works: [],
  };
}

function quarterBucket(jy, quarterIndex){
  const jm = (quarterIndex * 3) + 1;
  const start = `${jy}/${String(jm).padStart(2, '0')}/01`;
  const startDay = jalaliDayNumber(start);
  const nextAbsolute = (jy * 12) + (jm - 1) + 3;
  const nextJy = Math.floor(nextAbsolute / 12);
  const nextJm = (nextAbsolute % 12) + 1;
  const endDay = jalaliDayNumber(`${nextJy}/${String(nextJm).padStart(2, '0')}/01`) - 1;
  return {
    id: `q-${jy}-${quarterIndex + 1}`,
    label: `${SEASONS[quarterIndex]} ${faNumber(jy)}`,
    start,
    startDay,
    endDay,
    total: 0,
    works: [],
  };
}

export function buildBuckets({ rangeId = 'week', originWeekday = 4, works = [] } = {}){
  const range = COSTLINE_RANGES.find(item => item.id === rangeId) || COSTLINE_RANGES[1];
  const days = works.flatMap(work => [
    work.start, work.end, ...(work.paymentPlan || []).map(payment => payment.date),
  ].map(jalaliDayNumber).filter(Number.isFinite));
  if(!days.length) return [];
  const minDay = Math.min(...days);
  const maxDay = Math.max(...days);
  const buckets = [];

  if(rangeId === 'month2'){
    for(let cursor = minDay; cursor <= maxDay; ){
      const {jy,jm} = jalaliPartsFromDay(cursor);
      const first = monthBucket(jy, jm - (jm + 1) % 2);
      const last = monthBucket(jy, jm - (jm + 1) % 2 + 1);
      buckets.push({...first, id:'month2-'+first.id, endDay:last.endDay, label:rangeLabel(first.startDay,last.endDay)});
      cursor = last.endDay + 1;
    }
    return buckets;
  }

  if(range.id === 'month'){
    let cursor = minDay;
    while(cursor <= maxDay && buckets.length < 120){
      const j = jalaliPartsFromDay(cursor);
      const bucket = monthBucket(j.jy, j.jm);
      buckets.push(bucket);
      cursor = bucket.endDay + 1;
    }
    return buckets;
  }

  if(range.id === 'quarter'){
    let j = jalaliPartsFromDay(minDay);
    let jy = j.jy;
    let quarter = Math.floor((j.jm - 1) / 3);
    while(buckets.length < 80){
      const bucket = quarterBucket(jy, quarter);
      buckets.push(bucket);
      if(bucket.endDay >= maxDay) break;
      quarter += 1;
      if(quarter > 3){ quarter = 0; jy += 1; }
    }
    return buckets;
  }

  const size = range.days || 7;
  const first = range.id === 'day' ? minDay : alignToWeekday(minDay, originWeekday);
  for(let startDay = first; startDay <= maxDay; startDay += size){
    const endDay = startDay + size - 1;
    const start = jalaliFromDay(startDay);
    const dayParts = jalaliPartsFromDay(startDay);
    const label = range.id === 'day'
      ? (dayParts.jd === 1 ? `${faNumber(dayParts.jd)} ${MONTHS[dayParts.jm - 1]}` : faNumber(dayParts.jd))
      : rangeLabel(startDay, endDay);
    buckets.push({
      id: `${range.id}-${startDay}`,
      label,
      start,
      startDay,
      endDay,
      total: 0,
      works: [],
    });
  }
  return buckets;
}

export function scheduledPayments(work,{withIndex=false}={}){
  let remaining = work.amount;
  const payments = [];
  for(const [index,payment] of (work.paymentPlan || []).entries()){
    if(!payment)continue;
    const day = jalaliDayNumber(payment.date);
    const value = Number(payment.amount);
    if(day == null || !Number.isSafeInteger(value) || value <= 0 || remaining <= 0)continue;
    const amount = Math.min(remaining,value);
    remaining -= amount;
    payments.push({...payment,day,amount,...(withIndex?{index}:{})});
  }
  return payments;
}

export function sliceShare(work, bucket, route=null){
  const amount = Number(work.amount) || 0;
  const start = jalaliDayNumber(work.start);
  const end = jalaliDayNumber(work.end) ?? start;
  if(!amount) return 0;
  let remaining = amount;
  let scheduled = 0;
  for(const payment of scheduledPayments(work)){
    remaining -= payment.amount;
    if((route===null || route===fundingRoute(payment.route)) &&
      payment.day >= bucket.startDay && payment.day <= bucket.endDay)scheduled += payment.amount;
  }
  return scheduled + (route===null || route===fundingRoute(work.fundingRoute)
    ? scheduledWorkShare(work,bucket,remaining,start,end) : 0);
}

function scheduledWorkShare(work,bucket,amount,start,end){
  if(start == null || end == null || !amount) return 0;
  const accrual = work.accrual || 'spread';
  if(accrual === 'start') return start >= bucket.startDay && start <= bucket.endDay ? amount : 0;
  if(accrual === 'end') return end >= bucket.startDay && end <= bucket.endDay ? amount : 0;
  const overlapStart = Math.max(start, Number(bucket.startDay));
  const overlapEnd = Math.min(end, Number(bucket.endDay));
  if(overlapEnd < overlapStart) return 0;
  const duration = end - start + 1;
  const before = overlapStart - start;
  const through = overlapEnd - start + 1;
  return Math.floor(amount * through / duration) - Math.floor(amount * before / duration);
}

export function assignWorksToBuckets(buckets, works, route=null){
  buckets.forEach(bucket => {
    bucket.works = [];
    bucket.total = 0;
  });
  works.forEach(work => {
    buckets.forEach(bucket => {
      const share = sliceShare(work, bucket, route);
      if(share <= 0) return;
      bucket.works.push({ ...work, sliceAmount: share });
      bucket.total += share;
    });
  });
  return buckets;
}

export function plannedCostline(tasks, options = {}){
  const allWorks = options.works ?? collectPlannedWorks(tasks);
  const works = options.filter ? allWorks.filter(options.filter) : allWorks;
  const startDay = options.bounds?.startDay ?? -Infinity;
  const endDay = options.bounds?.endDay ?? Infinity;
  const buckets = buildBuckets({
    rangeId: options.rangeId,
    originWeekday: options.originWeekday ?? 4,
    works: allWorks,
  }).filter(bucket => bucket.endDay >= startDay && bucket.startDay <= endDay);
  if(options.bounds){
    for(const bucket of buckets){
      bucket.startDay = Math.max(bucket.startDay, startDay);
      bucket.endDay = Math.min(bucket.endDay, endDay);
    }
  }
  assignWorksToBuckets(buckets, works);
  return { series: 'planned', works, buckets };
}
