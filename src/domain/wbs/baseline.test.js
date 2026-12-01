import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineRange, captureBaseline, hasComparableBaseline } from './baseline.js';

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
