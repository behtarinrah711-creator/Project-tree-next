import test from 'node:test';
import assert from 'node:assert/strict';
import {jalaliDayNumber} from '../../domain/wbs/costline.js';
import {summarizePeriods} from './periodOverview.js';

test('period summary caps funding per work and keeps unassigned shares separate',()=>{
  const date='1405/09/01';
  const day=jalaliDayNumber(date);
  const work={path:'داخلی ← برق',start:date,end:date,accrual:'start'};
  const bucket={startDay:day,endDay:day,works:[
    {...work,id:'a',amount:60,sliceAmount:60,fundingRoute:'owner'},
    {...work,id:'b',amount:20,sliceAmount:20,fundingRoute:'petty'},
    {...work,id:'c',amount:10,sliceAmount:10,path:'نما'},
  ]};
  const {groups,total,owner,petty}=summarizePeriods([bucket],id=>id==='a'?100:0);
  assert.equal(groups.get('داخلی').amounts.get(bucket),80);
  assert.equal(total.estimate,90);
  assert.equal(total.funded,60);
  assert.equal(owner,60);
  assert.equal(petty,20);
  assert.equal(total.estimate-owner-petty,10);
});
