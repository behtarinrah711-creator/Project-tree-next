import test from 'node:test';
import assert from 'node:assert/strict';
import { COSTLINE_RANGES, assignWorksToBuckets, buildBuckets, collectPlannedWorks, jalaliDayNumber, plannedCostline } from './costline.js';

import { lineTotal } from './normalize.js';
const tasks = [
  {
    id: 's1', kind: 'stage', text: 'فونداسیون', subtasks: [
      { id: 'w1', kind: 'work', text: 'بتن مگر', type: 'اجرا', quantity: 2, unitCost: 10, scheduleStart: '1404/06/12', scheduleEnd: '1404/06/14', subtasks: [] },
      { id: 'w2', kind: 'work', text: 'میلگرد', type: 'خرید', quantity: 1, unitCost: 30, scheduleStart: '1404/06/12', scheduleEnd: '1404/06/13', subtasks: [] },
    ],
  },
  {
    id: 's2', kind: 'stage', text: 'اسکلت', subtasks: [
      { id: 'w3', kind: 'work', text: 'قالب', type: 'پیمانکار', quantity: 1, unitCost: 50, scheduleStart: '1404/07/01', scheduleEnd: '1404/07/10', subtasks: [] },
    ],
  },
];

test('Costline exposes the requested Timeline-style scale cycle', () => {
  assert.deepEqual(COSTLINE_RANGES.map(item => item.id), ['day', 'week', 'week2', 'month', 'quarter']);
  assert.deepEqual(COSTLINE_RANGES.map(item => item.label), ['روزانه', 'هفتگی', '۲ هفته', 'ماهانه', '۳ ماهه']);
});

test('only works with start date and estimate enter planned costline', () => {
  const works = collectPlannedWorks([
    ...tasks,
    { id: 'stage-only', kind: 'stage', text: 'مرحله', subtasks: [] },
    { id: 'no-date', kind: 'work', text: 'بدون تاریخ', quantity: 1, unitCost: 9, subtasks: [] },
  ]);
  assert.equal(works.length, 3);
  assert.equal(works.find(item => item.id === 'w1').amount, 20);
  assert.equal(works.find(item => item.id === 'w1').type, 'اجرا');
  assert.match(works.find(item => item.id === 'w1').path, /فونداسیون/);
});

test('daily buckets spread a multi-day amount instead of parking it on the start date', () => {
  const model = plannedCostline(tasks, { rangeId: 'day' });
  const hits = model.buckets.filter(bucket => bucket.works.some(work => work.id === 'w1'));
  assert.equal(hits.length, 3);
  assert.ok(Math.abs(hits.reduce((sum, bucket) => sum + bucket.works.filter(work => work.id === 'w1').reduce((inner, work) => inner + work.sliceAmount, 0), 0) - 20) <= 2);
  assert.ok(Math.abs(model.buckets.reduce((sum, bucket) => sum + bucket.total, 0) - 100) <= 3);
});

test('weekly buckets honor weekday origin and use Timeline range wording', () => {
  const model = plannedCostline(tasks, { rangeId: 'week', originWeekday: 4 });
  const first = model.buckets.find(bucket => bucket.works.some(work => work.id === 'w1'));
  const later = model.buckets.find(bucket => bucket.works.some(work => work.id === 'w3'));
  assert.ok(first);
  assert.match(first.label, /تا/);
  assert.match(first.label, /شهریور/);
  assert.ok(later);
  assert.equal(later.works.some(work => work.id === 'w1'), false);
  assert.ok(later.total > 0 && later.total < 50);
});

test('two-week buckets retain the selected weekday origin', () => {
  const model = plannedCostline(tasks, { rangeId: 'week2', originWeekday: 4 });
  assert.ok(model.buckets.length >= 2);
  assert.equal(model.buckets.every(bucket => /تا/.test(bucket.label)), true);
});

test('month buckets use Persian Timeline month labels', () => {
  const works = collectPlannedWorks(tasks);
  const buckets = assignWorksToBuckets(buildBuckets({ rangeId: 'month', works }), works);
  assert.ok(buckets.length >= 2);
  assert.match(buckets[0].label, /شهریور|مهر/);
  assert.equal(buckets.every(bucket => Array.isArray(bucket.works)), true);
});

test('quarter buckets group Jalali months into three-month periods', () => {
  const model = plannedCostline(tasks, { rangeId: 'quarter' });
  assert.ok(model.buckets.length >= 1);
  assert.match(model.buckets[0].label, /تابستان|پاییز/);
  assert.equal(model.buckets.reduce((sum, bucket) => sum + bucket.total, 0), 100);
});

test('legacy follow-up amounts do not contribute to estimates or planned costs', () => {
  const work = {
    id: 'work', kind: 'work', workTasks: [
      { id: 'follow-up', type: 'پیگیری', amount: 80, scheduleStart: '1404/06/12' },
      { id: 'purchase', type: 'خرید', amount: 20, scheduleStart: '1404/06/12' },
    ],
  };
  assert.equal(lineTotal(work), 20);
  assert.deepEqual(collectPlannedWorks([work]).map(({ id, amount }) => [id, amount]), [['purchase', 20]]);
});

test('a date filter can clip either edge of a forecast independently', () => {
  const work={id:'stairs',start:'1405/09/15',end:'1405/09/22',amount:80,accrual:'spread'};
  const cut=jalaliDayNumber('1405/09/21');
  const from=plannedCostline([], {rangeId:'week',works:[work],bounds:{startDay:cut,endDay:null}});
  const upto=plannedCostline([], {rangeId:'week',works:[work],bounds:{startDay:null,endDay:cut}});
  assert.equal(from.buckets[0].startDay,cut);
  assert.equal(from.buckets.reduce((sum,bucket)=>sum+bucket.total,0),20);
  assert.equal(upto.buckets.at(-1).endDay,cut);
  assert.equal(upto.buckets.reduce((sum,bucket)=>sum+bucket.total,0),70);
});
