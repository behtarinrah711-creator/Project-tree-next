import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewTimelineChain,saveTimelineOrder,canChainTask} from '../../domain/wbs/timelineChain.js';
import {validatePredecessors,requiredScheduleStart} from '../../domain/wbs/scheduling.js';

test('Gantt toolbar keeps the original ordering and linking actions only',()=>{
  const src=readFileSync(new URL('./timelinePlanning.js',import.meta.url),'utf8');
  assert.match(src,/چیدن ترتیب/);
  assert.match(src,/اتصال کارها/);
  assert.doesNotMatch(src,/چیدمان گرافیکی|ری اکت|visualPlanner|reactGantt/);
});

test('standard Gantt preview keeps the original plan, order and baseline intact',()=>{
  const workTasks=['a','b','c'].map(id=>({id,title:id,scheduleMode:'manual',
    scheduleStart:'1405/02/01',scheduleEnd:'1405/02/02',baselineStart:'1405/01/01',scheduleDuration:2}));
  const project={tasks:[{id:'w',kind:'work',workTasks}]};
  const original=structuredClone(project);
  const drafts=workTasks.map(({id})=>({id,duration:2,relation:'FS'}));
  const result=previewTimelineChain(project,drafts,'1405/02/01');
  assert.equal(result.error,undefined);
  assert.deepEqual(result.items.map(item=>item.scheduleStart),['1405/02/01','1405/02/03','1405/02/05']);
  assert.equal(result.items[2].baselineStart,'1405/01/01');
  assert.equal(validatePredecessors(result.project.tasks,'a',['c']).ok,false);
  assert.equal(canChainTask({kind:'workTask',completed:true}),false);
  assert.deepEqual(saveTimelineOrder(project,drafts.reverse()).ganttSavedOrder,['c','b','a']);
  assert.deepEqual(project,original);
});

test('existing dependency types preserve lag and duration',()=>{
  for(const [type,start] of [['FS',15],['SS',11],['FF',13]]){
    assert.equal(requiredScheduleStart({dependencies:[{predecessorId:'a',type,lagDays:1}]},2,()=>({start:10,end:13})),start);
  }
});
