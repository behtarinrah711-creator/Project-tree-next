import test from 'node:test';
import assert from 'node:assert/strict';
import {projectInterruptionForecast,scheduleDate,tehranTodayDayNumber} from './scheduling.js';
import {validPurchaseReasons,reasonsForPurchase} from './purchaseHold.js';

test('open purchase hold shifts FS successor once, preserves lag and stops counting on resume',()=>{
  const day=offset=>scheduleDate(tehranTodayDayNumber()+offset);
  const event={id:'hold',type:'execution_obstacle',multiday:true,purchaseHold:true,day:day(-5),expectedOn:day(-3)};
  const buy={kind:'work',id:'buy',type:'خرید',scheduleStart:day(-5),scheduleEnd:day(-5),executionHistory:[event]};
  const tile={kind:'work',id:'tile',scheduleStart:day(-3),scheduleEnd:day(-3),dependencies:[{predecessorId:'buy',type:'FS',lagDays:1}]};
  const dates=()=>projectInterruptionForecast({tasks:[buy,tile]}).project.tasks.map(row=>row.scheduleEnd);
  assert.deepEqual(dates(),[day(0),day(2)]);
  event.eligibility='eligible';
  assert.deepEqual(dates(),[day(0),day(2)]);
  event.resumedOn=day(-2);
  assert.deepEqual(dates(),[day(-2),day(0)]);
  assert.equal(buy.scheduleEnd,day(-5));
  delete event.resumedOn;
  buy.type='اجرا';
  assert.deepEqual(dates(),[day(-5),day(-3)]);
});
test('purchase reasons remain project specific',()=>{
  assert.equal(validPurchaseReasons(['الف','الف']),false);
  assert.deepEqual(reasonsForPurchase({purchaseRules:{holdReasons:['توقف سفارشی']}}),['توقف سفارشی']);
  assert.ok(reasonsForPurchase({}).includes('عدم تأمین وجه'));
});

test('purchase receipt drives the forecast once without rewriting planned dates',()=>{
  const day=n=>scheduleDate(tehranTodayDayNumber()+n);
  const buy={id:'buy',kind:'work',type:'خرید',scheduleStart:day(-10),scheduleEnd:day(-7),
    purchaseRecord:{date:day(-11),deliveryDate:day(-2),delivered:false}};
  const next={id:'next',kind:'work',scheduleStart:day(-5),scheduleEnd:day(-5),
    dependencies:[{predecessorId:'buy',type:'FS',lagDays:1}]};
  const forecast=()=>projectInterruptionForecast({tasks:[buy,next]}).project.tasks;
  assert.equal(forecast()[1].scheduleStart,day(-5));
  buy.purchaseRecord.delivered=true;
  assert.deepEqual(forecast().map(t=>t.scheduleEnd),[day(-2),day(0)]);
  assert.equal(forecast()[0].scheduleStart,day(-11));
  buy.purchaseRecord.deliveryDate=day(-9);
  assert.equal(forecast()[1].scheduleStart,day(-7));
  buy.purchaseRecord.date=day(-8);
  assert.equal(forecast()[0].scheduleStart,day(-9));
  assert.deepEqual([buy.scheduleStart,buy.scheduleEnd],[day(-10),day(-7)]);
  buy.type='اجرا';
  assert.equal(forecast()[1].scheduleStart,day(-5));
});
