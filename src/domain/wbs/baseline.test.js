import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineRange, baselineVersions, visibleBaselineVersions, removeBaselineVersion, captureBaseline, hasComparableBaseline } from './baseline.js';

test('captureBaseline copies live dates and leaves later tasks unmarked', () => {
  const captured = captureBaseline({
    tasks:[{
      id:'work', kind:'work', text:'لوله', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/10',
      workTasks:[{ id:'task', title:'انشعاب', scheduleStart:'1405/01/02', scheduleEnd:'1405/01/04' }],
    }],
  });
  assert.equal(captured.ok, true);
  assert.equal(captured.project.baselineFinish, '1405/01/04');
  assert.equal(captured.project.tasks[0].baselineStart, '1405/01/01');
  assert.equal(captured.project.tasks[0].baselineEnd, '1405/01/10');
  assert.equal(captured.project.tasks[0].workTasks[0].baselineEnd, '1405/01/04');
  captured.project.tasks[0].scheduleEnd = '1405/01/20';
  assert.equal(captured.project.tasks[0].baselineEnd, '1405/01/10');
});

test('captureBaseline rejects a project with no scheduled work', () => {
  assert.equal(captureBaseline({ tasks:[] }).ok, false);
});

test('comparison requires a saved range and a stage inherits its task baseline', () => {
  const task={id:'task',scheduleStart:'1405/01/02',scheduleEnd:'1405/01/04'};
  const stage={id:'stage',kind:'stage',subtasks:[{id:'work',kind:'work',workTasks:[task]}]};
  assert.equal(hasComparableBaseline([{item:stage}]),false);
  const saved=captureBaseline({baselineFinish:'1405/01/04',tasks:[stage]}).project.tasks[0];
  const savedTask=saved.subtasks[0].workTasks[0];
  savedTask.scheduleEnd='1405/01/06';
  assert.equal(hasComparableBaseline([{item:saved}]),true);
  assert.deepEqual(baselineRange(saved),baselineRange(savedTask));
  assert.equal(savedTask.baselineEnd,'1405/01/04');
});

test('capturing a new baseline keeps the earlier version and the saved work dates',()=>{
  const project={tasks:[{id:'work',kind:'work',workTasks:[
    {id:'work-1',scheduleStart:'1405/09/09',scheduleEnd:'1405/09/13'},
  ]}]};
  const {project:first}=captureBaseline(project,{at:10});
  const task=first.tasks[0].workTasks[0];
  task.executionHistory=[{type:'planned_pause',baselineNumber:1,multiday:true,day:'1405/09/09',resumeOn:'1405/09/15'}];
  const {project:second}=captureBaseline(first,{at:20});
  assert.equal(second.activeBaselineNumber,2);
  assert.deepEqual(baselineVersions(second).map(version=>version.ranges['work-1']),[
    {start:'1405/09/09',end:'1405/09/13'},
    {start:'1405/09/15',end:'1405/09/19'},
  ]);
  assert.equal(second.tasks[0].workTasks[0].scheduleStart,'1405/09/09');
});

test('only older baselines can be removed from reports and comparison',()=>{
  const project={baselineVersions:[{number:1},{number:2}],activeBaselineNumber:2};
  assert.equal(removeBaselineVersion(project,2),null);
  const updated=removeBaselineVersion(project,1);
  assert.deepEqual(visibleBaselineVersions(updated).map(version=>version.number),[2]);
  assert.equal(updated.activeBaselineNumber,2);
  assert.deepEqual(baselineVersions(updated).map(version=>version.number),[1,2]);
});
