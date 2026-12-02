import test from 'node:test';
import assert from 'node:assert/strict';
import { interruptionImpact, projectInterruptionForecast } from './scheduling.js';

test('saved stop revision supplies the current forecast and stale revisions are recalculated', () => {
  const stop={id:'stop',type:'planned_pause',multiday:true,day:'1405/09/09',resumeOn:'1405/09/15'};
  const task={id:'a',scheduleStart:'1405/09/09',scheduleEnd:'1405/09/13'};
  const successor={id:'b',scheduleStart:'1405/09/14',scheduleEnd:'1405/09/16',predecessorIds:['a']};
  const project={tasks:[{id:'stage',kind:'work',workTasks:[task,successor]}]};
  const stopped={tasks:[{...project.tasks[0],workTasks:[{...task,executionHistory:[stop]},successor]}]};
  const revision={...interruptionImpact(project,stopped,'a'),at:20};
  let reads=0;
  const checkpoint=revision.checkpoint;
  Object.defineProperty(checkpoint,'dates',{get(){reads++;return revision.affectedRows.map(row=>[row.id,row.after]).concat([['a',revision.after]]);}});
  stop.scheduleImpact=revision;
  const restored=projectInterruptionForecast(stopped);
  assert.equal(reads,1);
  assert.deepEqual(restored.project.tasks[0].workTasks.map(row=>row.scheduleStart),['1405/09/15','1405/09/20']);
  assert.deepEqual(restored.segments.get('a'),new Map(checkpoint.segments).get('a'));
  stop.resumeOn='1405/09/16';
  const recalculated=projectInterruptionForecast(stopped);
  assert.equal(reads,1);
  assert.deepEqual(recalculated.project.tasks[0].workTasks.map(row=>row.scheduleStart),['1405/09/16','1405/09/21']);
});
