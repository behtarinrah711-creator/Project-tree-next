import {mergeTaskRecords} from '../../sync/taskRecordMerge.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { previewPlannedPause, scheduleRangeOf, buildEffectiveNetwork, calculateCpm, rescheduleAutomaticTasks, effectiveDependencyLinks, plannedProgress, projectInterruptionForecast, projectScheduleAnalysis, temporalDelay, validatePredecessors } from './scheduling.js';

test('planned progress is calendar-day based and bounded', () => {
  assert.equal(plannedProgress('1405/01/01', '1405/01/10', 20532), 0);
  const start = 20533;
  assert.equal(plannedProgress('1405/01/01', '1405/01/10', start), 0);
  assert.equal(plannedProgress('1405/01/01', '1405/01/10', start + 9), 100);
});

test('predecessors reject cycles and package plus descendant duplication', () => {
  const tree = [{ id:'s', kind:'stage', subtasks:[{ id:'a', kind:'work', predecessorIds:[], workTasks:[] }, { id:'b', kind:'work', predecessorIds:['a'], workTasks:[] }] }];
  assert.equal(validatePredecessors(tree, 'a', ['b']).code, 'cycle');
  assert.equal(validatePredecessors(tree, 'b', ['s', 'a']).code, 'duplicate_scope');
});

test('CPM uses latest predecessor and only reports float on anchored paths', () => {
  const result = calculateCpm([
    { id:'a', duration:3 }, { id:'b', duration:5 }, { id:'c', duration:2, predecessorIds:['a','b'] },
  ], { projectFinish:10 });
  assert.equal(result.ok, true);
  assert.equal(result.rows.get('c').earlyStart, 5);
  assert.equal(result.rows.get('c').totalFloat, 3);
  const open = calculateCpm([{ id:'x', duration:2 }]);
  assert.equal(open.rows.get('x').totalFloat, null);
});

test('package predecessors expand to all effective Task leaves', () => {
  const tree = [
    { id:'package', kind:'stage', subtasks:[{ id:'source', kind:'work', workTasks:[{ id:'t1' }, { id:'t2' }] }] },
    { id:'target', kind:'work', predecessorIds:['package'], workTasks:[] },
  ];
  const network = buildEffectiveNetwork(tree);
  assert.deepEqual(network.activities.find(row => row.id === 'target').predecessorIds, ['t1','t2']);
  assert.deepEqual(network.unresolved.map(row => row.sourceId), ['t1','t2']);
});

test('dependency drawing resolves aggregate predecessors to their latest scheduled leaf', () => {
  const tree = [
    { id:'package', kind:'stage', subtasks:[{ id:'source', kind:'work', predecessorIds:[], workTasks:[
      { id:'early', title:'Early', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/03' },
      { id:'late', title:'Late', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/08' },
    ] }] },
    { id:'target', kind:'work', scheduleStart:'1405/01/09', scheduleEnd:'1405/01/10', predecessorIds:['package'], workTasks:[] },
  ];
  assert.deepEqual(effectiveDependencyLinks(tree), [{ sourceId:'late', targetId:'target', predecessorId:'package', type:'FS', lagDays:0 }]);
});

test('dependency drawing omits unscheduled endpoints and aggregate Work consumers', () => {
  const tree = [
    { id:'source', kind:'work', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/02', predecessorIds:[], workTasks:[] },
    { id:'aggregate', kind:'work', predecessorIds:['source'], workTasks:[
      { id:'dated', title:'Dated', scheduleStart:'1405/01/03', scheduleEnd:'1405/01/04', predecessorIds:['source'] },
      { id:'undated', title:'Undated', predecessorIds:['source'] },
    ] },
  ];
  assert.deepEqual(effectiveDependencyLinks(tree), [{ sourceId:'source', targetId:'dated', predecessorId:'source', type:'FS', lagDays:0 }]);
});


test('SS aggregate predecessor resolves from earliest scheduled leaf while FS and FF resolve from latest finish', () => {
  const source = {
    id:'package', kind:'stage', subtasks:[{
      id:'source', kind:'work', workTasks:[
        { id:'early', title:'Early', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/03' },
        { id:'late', title:'Late', scheduleStart:'1405/01/04', scheduleEnd:'1405/01/08' },
      ],
    }],
  };
  const target = type => ({
    id:'target', kind:'work', scheduleStart:'1405/01/09', scheduleEnd:'1405/01/10',
    predecessorIds:['package'],
    dependencies:[{ predecessorId:'package', type, lagDays:0 }],
    workTasks:[],
  });
  assert.equal(effectiveDependencyLinks([source, target('SS')])[0].sourceId, 'early');
  assert.equal(effectiveDependencyLinks([source, target('FS')])[0].sourceId, 'late');
  assert.equal(effectiveDependencyLinks([source, target('FF')])[0].sourceId, 'late');
});

test('project analysis anchors every terminal path to the system finish milestone', () => {
  const project = { tasks:[
    { id:'short', kind:'work', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/02', predecessorIds:[], workTasks:[] },
    { id:'late', kind:'work', scheduleStart:'1405/01/05', scheduleEnd:'1405/01/08', predecessorIds:[], workTasks:[] },
  ] };
  const result = projectScheduleAnalysis(project);
  assert.equal(result.ok, true);
  assert.deepEqual(result.milestone.predecessorIds, ['short','late']);
  assert.equal(result.rows.get('late').totalFloat, 0);
  assert.equal(result.rows.get('short').totalFloat, 6);
  assert.equal(result.rows.get('__project_finish__').totalFloat, 0);
});

test('manual project finish adds float after the calculated finish', () => {
  const project = { plannedFinish:'1405/01/10', tasks:[
    { id:'a', kind:'work', scheduleStart:'1405/01/01', scheduleEnd:'1405/01/08', predecessorIds:[], workTasks:[] },
  ] };
  const result = projectScheduleAnalysis(project);
  assert.equal(result.rows.get('a').totalFloat, 2);
});

test('an unscheduled predecessor leaves the dependency unresolved', () => {
  const project = { tasks:[
    { id:'a', kind:'work', predecessorIds:[], workTasks:[] },
    { id:'b', kind:'work', scheduleStart:'1405/01/03', scheduleEnd:'1405/01/04', predecessorIds:['a'], workTasks:[] },
  ] };
  const result = projectScheduleAnalysis(project);
  assert.equal(result.network.unresolved[0].reason, 'unscheduled');
});

test('approved completion delay uses submission date rather than approval date', () => {
  const submitted = new Date('2026-08-25T12:00:00Z').getTime();
  assert.equal(temporalDelay({ scheduleStart:'1405/06/01', scheduleEnd:'1405/06/02', progress:100, actualFinishDay:submitted }), 1);
});

test('CPM uses typed dependencies and signed lags in both passes',()=>{
  const result=calculateCpm([
    {id:'a',duration:6},
    {id:'fs',duration:3,dependencies:[{predecessorId:'a',type:'FS',lagDays:-2}]},
    {id:'ss',duration:3,dependencies:[{predecessorId:'a',type:'SS',lagDays:2}]},
    {id:'ff',duration:3,dependencies:[{predecessorId:'a',type:'FF',lagDays:1}]},
  ],{projectFinish:10});
  assert.equal(result.rows.get('fs').earlyStart,4);
  assert.equal(result.rows.get('ss').earlyStart,2);
  assert.equal(result.rows.get('ff').earlyFinish,7);
  assert.equal(result.rows.get('a').lateStart,3);
});

test('automatic scheduling propagates through tasks and preserves legacy manual dates',()=>{
  const source={id:'source',scheduleStart:'1405/01/01',scheduleEnd:'1405/01/05'};
  const successor={id:'auto',scheduleMode:'auto',scheduleDuration:3,
    dependencies:[{predecessorId:'source',type:'FS',lagDays:1}]};
  const manual={id:'manual',scheduleStart:'1405/01/04',scheduleEnd:'1405/01/06',
    predecessorIds:['auto']};
  const project={tasks:[{id:'work',kind:'work',workTasks:[source,successor,manual]}]};
  const first=rescheduleAutomaticTasks(project);
  assert.equal(first.tasks[0].workTasks[1].scheduleStart,'1405/01/07');
  assert.equal(first.tasks[0].workTasks[1].scheduleEnd,'1405/01/09');
  assert.equal(first.tasks[0].workTasks[2],manual);
  assert.equal(rescheduleAutomaticTasks(first),first);
});

test('recalculated dependent dates survive a merge with older project data',()=>{
  const stairs={id:'stairs',scheduleStart:'1405/09/15',scheduleEnd:'1405/09/24'};
  const flashing={id:'flashing',scheduleMode:'auto',scheduleDuration:3,updatedAt:100,
    scheduleStart:'1405/09/13',scheduleEnd:'1405/09/15',
    dependencies:[{predecessorId:'stairs',type:'FS',lagDays:1}]};
  const project={tasks:[{id:'work',kind:'work',workTasks:[stairs,flashing]}]};
  const recalculated=rescheduleAutomaticTasks(project,()=>100);
  const merged=mergeTaskRecords([project.tasks,recalculated.tasks]);
  const savedFlashing=merged[0].workTasks.find(task=>task.id==='flashing');
  assert.deepEqual([savedFlashing.scheduleStart,savedFlashing.scheduleEnd],['1405/09/26','1405/09/28']);
  assert.equal(savedFlashing.updatedAt,101);
});

test('a stage milestone limits float to its own delivery deadline',()=>{
  const split={id:'split',kind:'work',text:'نصب اسپلیت',scheduleStart:'1405/09/11',scheduleEnd:'1405/09/13'};
  const final={id:'other',kind:'work',scheduleStart:'1405/10/01',scheduleEnd:'1405/10/25'};
  const milestone={id:'handover',title:'تحویل سوئیت',dueDate:'1405/09/15',predecessorIds:['split']};
  const stage={id:'suite',kind:'stage',subtasks:[{id:'floor',kind:'stage',subtasks:[split]}],milestones:[milestone]};
  let analysis=projectScheduleAnalysis({tasks:[stage,final]});
  assert.equal(analysis.rows.get('split').totalFloat,2);
  assert.equal(analysis.stageMilestones[0].forecast,analysis.stageMilestones[0].due-2);
  split.scheduleEnd='1405/09/17';
  analysis=projectScheduleAnalysis({tasks:[stage,final]});
  assert.equal(analysis.rows.get('split').totalFloat,-2);
  assert.equal(analysis.stageMilestones[0].forecast,analysis.stageMilestones[0].due+2);
  milestone.predecessorIds=[];
  analysis=projectScheduleAnalysis({tasks:[stage,final]});
  assert.equal(analysis.stageMilestones[0].forecast,null);
  assert.equal(analysis.stageMilestones[0].day,analysis.stageMilestones[0].due);
  assert.ok(analysis.rows.get('split').totalFloat>2);
});

test('interruption forecast shifts dependent manual and automatic work without changing the saved schedule', () => {
  const task = (id, start, end, extra={}) => ({
    id, scheduleStart:'1405/01/'+start, scheduleEnd:'1405/01/'+end, ...extra,
  });
  const a=task('a','01','04',{executionHistory:[{
    type:'planned_pause',multiday:true,day:'1405/01/03',resumeOn:'1405/01/06',
  }]});
  const b=task('b','05','06',{scheduleMode:'auto',scheduleDuration:2,predecessorIds:['a']});
  const c=task('c','05','06',{scheduleMode:'manual',predecessorIds:['a']});
  const d=task('d','10','11');
  const project={tasks:[{id:'work',kind:'work',workTasks:[a,b,c,d]}]};
  const forecast=projectInterruptionForecast(project);
  const [interrupted, dependent, manual, independent]=forecast.project.tasks[0].workTasks;
  assert.equal(interrupted.scheduleEnd,'1405/01/07');
  assert.equal(forecast.segments.get('a').length,2);
  assert.equal(dependent.scheduleStart,'1405/01/08');
  assert.equal(manual.scheduleStart,'1405/01/08');
  assert.equal(manual.scheduleEnd,'1405/01/09');
  assert.equal(manual.scheduleMode,'manual');
  assert.equal(independent,d);
  assert.equal(a.scheduleEnd,'1405/01/04');
  assert.equal(b.scheduleStart,'1405/01/05');
});

test('a stop at the start keeps all five days and propagates through the dependency chain', () => {
  for(const type of ['planned_pause','execution_obstacle']){
    const tasks=[
      {id:'a',scheduleStart:'1405/09/09',scheduleEnd:'1405/09/13',executionHistory:[
        {id:'stop',type,multiday:true,day:'1405/09/09',resumeOn:'1405/09/15'}]},
      {id:'b',scheduleMode:'manual',scheduleStart:'1405/09/16',scheduleEnd:'1405/09/20',
        dependencies:[{predecessorId:'a',type:'FS',lagDays:2}]},
      {id:'c',scheduleMode:'auto',scheduleDuration:3,scheduleStart:'1405/09/22',scheduleEnd:'1405/09/24',
        dependencies:[{predecessorId:'b',type:'FS',lagDays:1}]},
      {id:'d',scheduleMode:'manual',scheduleStart:'1405/09/25',scheduleEnd:'1405/09/25',predecessorIds:['c']},
      {id:'e',scheduleMode:'manual',scheduleStart:'1405/09/26',scheduleEnd:'1405/09/26',predecessorIds:['d']},
      {id:'fixed',scheduleStart:'1405/09/15',scheduleEnd:'1405/09/17'},
    ];
    const project={tasks:[{id:'work',kind:'work',workTasks:tasks}]};
    const forecast=projectInterruptionForecast(project);
    const [a,b,c,d,e,fixed]=forecast.project.tasks[0].workTasks;
    assert.deepEqual([a.scheduleStart,a.scheduleEnd],['1405/09/15','1405/09/19']);
    assert.deepEqual([b.scheduleStart,b.scheduleEnd],['1405/09/22','1405/09/26']);
    assert.deepEqual([c.scheduleStart,c.scheduleEnd],['1405/09/28','1405/09/30']);
    assert.equal(d.scheduleStart,'1405/10/01');
    assert.equal(e.scheduleStart,'1405/10/02');
    assert.equal(fixed,tasks[5]);
    assert.equal(tasks[0].scheduleStart,'1405/09/09');
  }
});

test('planned stop preview uses the execution window after an unallowed stop',()=>{
  const task={"kind":"workTask","scheduleStart":"1405/09/09","scheduleEnd":"1405/09/13","executionHistory":[{"id":"first","type":"execution_obstacle","multiday":true,"day":"1405/09/09","resumedOn":"1405/09/15"}]};
  const next={"type":"planned_pause","multiday":true,"day":"1405/09/17","resumeOn":"1405/09/20","resumeMode":"manual"};
  const result=previewPlannedPause(task,scheduleRangeOf(task),next,()=>null);
  assert.equal(result.conflicts,false);
  assert.equal(result.window.remaining,3);
});

test('deleting one predecessor keeps the automatic Gantt dates tied to the surviving predecessor', () => {
  const active={id:'facade-frame',kind:'work',scheduleStart:'1405/10/23',scheduleEnd:'1405/10/29'};
  const deleted={id:'removed',kind:'work',trashed:true,scheduleStart:'1405/10/20',scheduleEnd:'1405/10/28'};
  const facade={id:'facade',title:'اجرای سیمان کاری نما',scheduleMode:'auto',scheduleDuration:17,
    scheduleStart:'1405/10/22',scheduleEnd:'1405/11/08',
    dependencies:[{predecessorId:'removed',type:'FS',lagDays:0},{predecessorId:'facade-frame',type:'FS',lagDays:0}]};
  const next={id:'next',scheduleMode:'auto',scheduleDuration:2,scheduleStart:'1405/11/09',scheduleEnd:'1405/11/10',
    predecessorIds:['facade']};
  const project={tasks:[active,deleted,{id:'work',kind:'work',workTasks:[facade,next]}]};
  const gantt=projectInterruptionForecast(rescheduleAutomaticTasks(project,null)).project;
  assert.deepEqual(gantt.tasks[2].workTasks.map(t=>[t.scheduleStart,t.scheduleEnd]),[
    ['1405/10/30','1405/11/16'],['1405/11/17','1405/11/18'],
  ]);
  assert.deepEqual(gantt.tasks[2].workTasks[0].dependencies,facade.dependencies);

  const undated={...project,tasks:[{...active,scheduleStart:'',scheduleEnd:''},deleted,project.tasks[2]]};
  assert.equal(rescheduleAutomaticTasks(undated,null).tasks[2].workTasks[0].scheduleStart,'1405/10/22');
});

test('earlier stair forecast carries through legacy and revised dates while preserving recorded starts', () => {
  const task=(id, first, last, fields={})=>({
    id, scheduleMode:'manual',
    scheduleStart:`1405/09/${first}`, scheduleEnd:`1405/09/${last}`,
    baselineStart:`1405/09/${first}`, baselineEnd:`1405/09/${last}`, ...fields,
  });
  const fs=(predecessorId,lagDays=0)=>({predecessorId,type:'FS',lagDays});
  const afterStairs=[fs('stairs',1)];
  const recordedDate={start:'1405/09/26',duration:4};
  const workTasks=[
    task('stairs',15,24,{updatedSchedule:{start:'1405/09/15',duration:8}}),
    task('flashing',26,29,{dependencies:afterStairs,updatedSchedule:recordedDate}),
    task('successor',30,30,{dependencies:[fs('flashing')]}),
    task('explicit',26,29,{dependencies:afterStairs,updatedSchedule:{...recordedDate,startExplicit:true}}),
    task('later-with-gap',26,29,{dependencies:afterStairs,
      updatedSchedule:{start:'1405/09/28',duration:4,startExplicit:true}}),
    task('started',26,29,{dependencies:afterStairs,actualStart:'1405/09/26'}),
    task('duration-only',26,29,{dependencies:afterStairs,updatedSchedule:{duration:5}}),
  ];
  const project={activeBaselineNumber:2,tasks:[{id:'package',kind:'work',workTasks}]};
  const forecast=projectInterruptionForecast(project).project.tasks[0].workTasks;
  assert.deepEqual(forecast.map(item=>[item.scheduleStart,item.scheduleEnd]),[
    ['1405/09/15','1405/09/22'],
    ['1405/09/24','1405/09/27'],
    ['1405/09/28','1405/09/28'],
    ['1405/09/24','1405/09/27'],
    ['1405/09/26','1405/09/29'],
    ['1405/09/26','1405/09/29'],
    ['1405/09/24','1405/09/28'],
  ]);
  assert.equal(forecast[1].baselineStart,'1405/09/26');
  assert.equal(forecast[1].baselineEnd,'1405/09/29');
  assert.equal(workTasks[1].scheduleStart,'1405/09/26');
});

test('a legacy zero-progress note does not freeze flashing, but an explicitly recorded start does',()=>{
  const stairs={id:'stairs',scheduleStart:'1405/09/15',scheduleEnd:'1405/09/24',
    baselineStart:'1405/09/15',baselineEnd:'1405/09/24',updatedSchedule:{duration:8}};
  const flashing={id:'flashing',scheduleMode:'auto',scheduleDuration:4,progress:0,
    scheduleStart:'1405/09/26',scheduleEnd:'1405/09/29',
    baselineStart:'1405/09/26',baselineEnd:'1405/09/29',
    dependencies:[{predecessorId:'stairs',type:'FS',lagDays:1}],actualStart:'1405/08/28',
    executionReports:[{id:'note',reportDay:'1405/08/28',progress:0,description:'باید ابتدا پله آماده باشد'}],
    executionHistory:[{type:'report_created',reportId:'note',day:'1405/08/28'}]};
  const book=task=>({activeBaselineNumber:2,tasks:[{id:'work',kind:'work',workTasks:[stairs,task]}]});
  const result=task=>projectInterruptionForecast(book(task)).project.tasks[0].workTasks[1];
  assert.deepEqual([result(flashing).scheduleStart,result(flashing).scheduleEnd],['1405/09/24','1405/09/27']);
  const confirmed={...flashing,executionHistory:[...flashing.executionHistory,{type:'started',actualStart:'1405/08/28'}]};
  assert.equal(result(confirmed).scheduleStart,'1405/09/26');
  assert.equal(result(flashing).executionReports[0].description,flashing.executionReports[0].description);
});

test('recorded early start reaches SS successors and a second predecessor still limits the move',()=>{
  const task=(id, first,last,extra={})=>({id,scheduleStart:`1405/09/${first}`,scheduleEnd:`1405/09/${last}`,
    baselineStart:`1405/09/${first}`,baselineEnd:`1405/09/${last}`,...extra});
  const stairs=task('stairs',15,24,{actualStart:'1405/09/12'});
  const other=task('other',16,20);
  const links=[{predecessorId:'stairs',type:'SS',lagDays:1}];
  const direct=task('direct',16,19,{scheduleMode:'auto',scheduleDuration:4,dependencies:links});
  const blocked=task('blocked',16,19,{scheduleMode:'auto',scheduleDuration:4,
    dependencies:[...links,{predecessorId:'other',type:'SS',lagDays:0}]});
  const workTasks=[stairs,other,direct,blocked];
  const forecast=projectInterruptionForecast({activeBaselineNumber:1,tasks:[{id:'w',kind:'work',workTasks}]}).project.tasks[0].workTasks;
  assert.equal(forecast[2].scheduleStart,'1405/09/13');
  assert.equal(forecast[3].scheduleStart,'1405/09/16');
  assert.equal(forecast[0].baselineStart,'1405/09/15');
});
