import assert from 'node:assert/strict';
import test from 'node:test';
import { costlineWorksForSource, baselineRange, baselineVersions, visibleBaselineVersions, removeBaselineVersion, captureBaseline, hasComparableBaseline } from './baseline.js';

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

test('actual completion advances dependent costs while a saved baseline keeps its dates and amounts',()=>{
  const dep=predecessorId=>[{predecessorId,type:'FS'}];
  const project={tasks:[{id:'work',kind:'work',workTasks:[
    {id:'a',scheduleStart:'1405/09/01',scheduleEnd:'1405/09/07',amount:70},
    {id:'b',scheduleStart:'1405/09/08',scheduleEnd:'1405/09/10',amount:30,dependencies:dep('a')},
    {id:'c',scheduleStart:'1405/09/11',scheduleEnd:'1405/09/12',amount:20,dependencies:dep('b')},
    {id:'d',scheduleStart:'1405/09/13',scheduleEnd:'1405/09/13',amount:10,
      dependencies:[...dep('a'),...dep('fixed')]},
    {id:'fixed',scheduleStart:'1405/09/12',scheduleEnd:'1405/09/12',amount:10},
  ]}]};
  const {project:saved}=captureBaseline(project);
  const [a,b]=saved.tasks[0].workTasks;
  Object.assign(a,{actualStart:'1405/09/01',completed:true,actualFinishDay:'1405/09/08',
    executionHistory:[{type:'marked_complete',day:'1405/09/04'}]});
  b.amount=45;
  const dates=source=>costlineWorksForSource(saved,source).map(({id,start,end,amount})=>[id,start,end,amount]);
  assert.deepEqual(dates('actual'),[
    ['a','1405/09/01','1405/09/04',70],['b','1405/09/05','1405/09/07',45],
    ['c','1405/09/08','1405/09/09',20],['d','1405/09/13','1405/09/13',10],
    ['fixed','1405/09/12','1405/09/12',10],
  ]);
  assert.deepEqual(dates('1')[1],['b','1405/09/08','1405/09/10',30]);
  assert.equal(b.scheduleStart,'1405/09/08');
});

test('older baselines use saved dates with current amounts and omit newly scheduled work',()=>{
  const project={
    baselineVersions:[{number:1,ranges:{a:{start:'1405/09/01',end:'1405/09/04'}}}],
    tasks:[{id:'work',kind:'work',workTasks:[
      {id:'a',scheduleStart:'1405/09/06',scheduleEnd:'1405/09/07',amount:50},
      {id:'new',scheduleStart:'1405/09/10',scheduleEnd:'1405/09/11',amount:20},
    ]}],
  };
  assert.deepEqual(costlineWorksForSource(project,'1').map(({id,start,end,amount})=>[id,start,end,amount]),
    [['a','1405/09/01','1405/09/04',50]]);
});
