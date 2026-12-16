import {comparisonLabel,ganttConfig,ganttLevelOptions,ganttLevelState,isGanttLevelVisible} from './timelineViewOptions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewTimelineChain,saveTimelineOrder,canChainTask} from '../../domain/wbs/timelineChain.js';
import {validatePredecessors,requiredScheduleStart} from '../../domain/wbs/scheduling.js';

test('Gantt exposes only chronological ordering and keeps comparison in the menu',()=>{
  const src=['timelinePlanning','viewToolbar','homeView'].map(name=>
    readFileSync(new URL('./'+name+'.js',import.meta.url),'utf8')).join('\n');
  assert.match(src,/چیدن ترتیب/);
  assert.doesNotMatch(src,/اتصال کارها|mountTimelinePlanning|ganttOrderMode|wbs-gantt-baseline-compare/);
  assert.match(src,/comparisonLabel\(versions\)/);
  assert.doesNotMatch(src,/نوار اجرای واقعی|مقایسه با برنامهٔ مصوب/);
  assert.match(src,/if\(editable\)\{[^}]*?const setMode/);
  assert.match(src,/content\.toggleOrder/);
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

test('Gantt starts with dependencies and task rows only, even before opening levels',()=>{
  assert.equal(ganttConfig().dependencies,true);
  assert.equal(isGanttLevelVisible({kind:'stage',depth:0}),false);
  assert.equal(isGanttLevelVisible({kind:'work',depth:1}),false);
  assert.equal(isGanttLevelVisible({kind:'workTask',item:{}}),true);
  assert.equal(isGanttLevelVisible({kind:'workTask',item:{parentTaskId:'p'}}),true);
  const levels=ganttLevelOptions([{subtasks:[{}]}]);
  assert.deepEqual(levels.map(({key})=>key),['package','stage:1','workTask']);
  assert.deepEqual(levels.map(({key})=>ganttLevelState().get(key)),[false,false,true]);
});

test('Gantt always shows actual dates and names the comparison versions',()=>{
  assert.equal('actualDates' in ganttConfig(),false);
  assert.equal(comparisonLabel([]),'مقایسه با بیس‌لاین فعال');
  assert.equal(comparisonLabel([{number:1}]),'مقایسه با بیس‌لاین ۱');
  assert.equal(comparisonLabel([{number:2},{number:4}]),'مقایسه با بیس‌لاین ۲ و ۴');
});
