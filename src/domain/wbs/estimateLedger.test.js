import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateRows,estimateGroups,budgetPeriod,fundingRequest} from './estimateLedger.js';
import {collectPlannedWorks,jalaliDayNumber} from './costline.js';
import {costlineDocument} from '../../modules/wbs/costlineExportView.js';

const start='1405/08/05';
const day=jalaliDayNumber(start);
const period={startDay:day,endDay:day+6};
const tasks=[{id:'a',text:'نگهبانی',workTasks:[
  {id:'u',title:'نامشخص',type:'خرید'},
  {id:'v',title:'صفر',type:'خرید',amount:0},
  {id:'b',title:'کلید',type:'خرید',amount:12,scheduleStart:start,scheduleEnd:start},
  {id:'c',title:'نور',type:'خرید',amount:20,scheduleStart:start,scheduleEnd:start},
  {id:'f',title:'پیگیری',type:'پیگیری'},
  {id:'d',title:'انجام',type:'خرید',amount:90,completed:true,scheduleStart:start,scheduleEnd:start},
  {id:'x',title:'زمان نامشخص',type:'خرید',amount:15},
  {id:'e',title:'قبل',type:'خرید',amount:8,scheduleStart:'1405/08/01',scheduleEnd:'1405/08/01'}
]}];
const project={tasks,fundingReceipts:[{amount:10}],fundingAllocations:[{taskId:'b',day,amount:5}]};
const rows=estimateRows(project,collectPlannedWorks(tasks,{includeUndated:true}));
test('ledger keeps undated and unpriced rows once, separates zero and sorts by schedule',()=>{
  assert.deepEqual(rows.map(r=>r.id),['u','v','b','c','d','x','e']);
  assert.ok(rows[0].unpriced);
  assert.equal(rows[1].unpriced,false);
  assert.equal(estimateGroups(rows,false)[0].total,145);
  assert.equal(estimateGroups(rows,true)[0].works[0].id,'e');
  assert.equal(estimateGroups(rows,true).at(-1).label,'بدون تاریخ');
});
test('partial allocation, prior shortage and free project funds count once',()=>{
  const need=fundingRequest(project,rows,period,false);
  assert.deepEqual([need.overdue,need.scheduled,need.covered,need.free,need.total],[8,32,5,5,30]);
  assert.deepEqual(need.review.map(w=>w.id),['d']);
  assert.deepEqual(need.undated.map(w=>w.id),['x']);
  assert.equal(fundingRequest(project,rows,period,true).total,35);
  assert.equal(fundingRequest(project,rows,{startDay:day+7,endDay:day+13},false).total,30);
});
test('request PDF only includes scoped outstanding rows, no double deduction',()=>{
  const html=costlineDocument(project,{rangeId:'week',originWeekday:4,source:'actual',request:true,start:day,end:day+6,branchId:['branch:a']});
  assert.match(html,/کلید/);
  assert.doesNotMatch(html,/انجام/);
  assert.match(html,/۳۵/);
});
test('periods cover their anchor for weekly and monthly reports',()=>{
  for(const range of ['day','week','week2','month','month2','quarter']){
    const p=budgetPeriod(range,4,day);
    assert.ok(p.startDay<=day && p.endDay>=day);
    assert.equal(budgetPeriod(range,4,p.endDay+1).startDay,p.endDay+1);
  }
});
test('fully funded work does not recur, cash credit is capped and no amount is persisted by preview',()=>{
  const rich={...project,fundingReceipts:[{amount:200}],fundingAllocations:[{taskId:'b',day,amount:12}]};
  const snapshot=structuredClone(rich);
  const need=fundingRequest(rich,rows,period,false);
  assert.equal(need.total,0);
  assert.equal(need.free,28);
  assert.ok(!need.lines.some(line=>line.work.id==='b'));
  assert.deepEqual(rich,snapshot);
});
