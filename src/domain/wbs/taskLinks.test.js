import test from 'node:test';
import assert from 'node:assert/strict';
import {taskEstimateChanged,canEditTaskLinks,flattenProjectTasks,validTaskLinks,contractLinks,taskTargets} from './taskLinks.js';

const link=taskId=>({workId:'paint',taskId});
const plain={id:'simple',amount:23};
const first={id:'wall',amount:40,progress:65,scheduleStart:'1405/09/24',executionReports:[{id:'report'}]};
const second={id:'roof',amount:60,dependencies:[{predecessorId:'wall'}]};
const parent={id:'group',type:'پیمانکار',contractorContactId:'person',amount:100};
const project={
  tasks:[{kind:'stage',id:'stage',subtasks:[{id:'paint',workTasks:[
    plain,parent,...[first,second].map(task=>({...task,parentTaskId:parent.id,isSubwork:true})),
  ]}]},{id:'other',workTasks:[{id:'another'}]}],
  contracts:[{id:'active',projectItemId:'paint',workTaskId:'group',signature:'signed',amount:345},
    {id:'independent'},{id:'other',wbsLinks:[link('group'),link('wall')]}],
};

test('promote tasks once without changing identity, schedule, execution or cost',()=>{
  const before=structuredClone(project);
  const next=flattenProjectTasks(project);
  const tasks=next.tasks[0].subtasks[0].workTasks;
  assert.equal(tasks[0],plain);
  assert.deepEqual(tasks.slice(1),[first,second].map(t=>({...t,type:parent.type,contractorContactId:'person'})));
  assert.equal(next.tasks[1],project.tasks[1]);
  assert.deepEqual(project,before);
  assert.equal(flattenProjectTasks(next),next);
});

test('both contracts retain all promoted targets exactly once and keep signed fields',()=>{
  const next=flattenProjectTasks(project);
  const links=[link('wall'),link('roof')];
  assert.deepEqual(next.contracts[0],{...project.contracts[0],wbsLinks:links});
  assert.deepEqual(contractLinks(next.contracts[1]),[]);
  assert.deepEqual(contractLinks(next.contracts[2]),links);
  assert.equal(taskTargets(next).has('task:paint:group'),false);
});

test('empty or cross-stage selections are valid, duplicate and foreign targets are rejected',()=>{
  const next=flattenProjectTasks(project);
  assert.ok(validTaskLinks(next,[]));
  assert.ok(validTaskLinks(next,[link('roof'),{workId:'other',taskId:'another'}]));
  for(const links of [[link('roof'),link('roof')],[link('another')],[null],[{workId:'stage',taskId:''}]]){
    assert.equal(validTaskLinks(next,links),false);
  }
  assert.deepEqual(contractLinks({...project.contracts[0],wbsLinks:[]}),[]);
});

test('older direct subworks and archived items',()=>{
  const archived={id:'old',trashed:true,isSubwork:true};
  const next=flattenProjectTasks({tasks:[{id:'paint',workTasks:[{...first,isSubwork:true},archived]}],
    contracts:[{projectItemId:'paint'}]});
  assert.deepEqual(next.contracts[0].wbsLinks,[link('wall')]);
  assert.equal(next.tasks[0].workTasks[1],archived);
  assert.equal(validTaskLinks(next,[link('old')]),false);
});

test('contract write and tree visibility are both required',()=>{
  assert.equal(canEditTaskLinks({contracts:'edit','planning:tree':'view'}),true);
  assert.equal(canEditTaskLinks({contracts:'view','planning:tree':'full'},true),false);
  assert.equal(canEditTaskLinks({contracts:'full','planning:timeline':'full'},true),false);
  assert.equal(canEditTaskLinks(null,true),true);
  assert.equal(canEditTaskLinks(null,false),false);
});

test('cost permission check distinguishes task updates from estimate changes',()=>{
  const next=flattenProjectTasks(project);
  const draft=structuredClone(next);
  draft.tasks[0].subtasks[0].workTasks[1].title='عنوان جدید';
  assert.equal(taskEstimateChanged(next,draft),false);
  draft.tasks[0].subtasks[0].workTasks[1].amount=0;
  assert.equal(taskEstimateChanged(next,draft),true);
});
