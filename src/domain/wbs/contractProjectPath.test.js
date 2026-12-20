import test from 'node:test';
import assert from 'node:assert/strict';
import {contractProjectPath} from './taskLinks.js';

const project={tasks:[{id:'floor',text:'همکف',subtasks:[
  {id:'wall',text:'بدنه',workTasks:[{id:'paint',title:'نقاشی'}]},
  {id:'door',text:'درب'}
]}]};
const link={workId:'wall',taskId:'paint'};
test('direct contract resolves the full WBS path for an existing blank document',()=>{
  const draft={wbsLinks:[link],projectItemPath:''};
  assert.equal(contractProjectPath(draft,project),'همکف / بدنه / نقاشی');
});
test('selection follows link order, supports clearing, and preserves prior document paths',()=>{
  const draft={wbsLinks:[{workId:'door'},link],projectItemPath:'مسیر قبلی'};
  assert.equal(contractProjectPath(draft,project),'همکف / درب، همکف / بدنه / نقاشی');
  assert.equal(contractProjectPath({...draft,workTaskId:'paint',projectItemId:'wall'},project),'مسیر قبلی');
  assert.equal(contractProjectPath({wbsLinks:[]},project),'');
  assert.equal(contractProjectPath({wbsLinks:[link]},{tasks:[]}),'');
});

test('group sibling work titles in selection order without splitting slashes in titles',()=>{
  const tasks=[{id:'p',text:'داخلی',subtasks:[{id:'paint',text:'نقاشی',workTasks:[
    {id:'a',title:'سقف'},{id:'b',title:'بدنه'},{id:'c',title:'درب / پنجره'}
  ]},{id:'other',text:'کف'}]}];
  const [a,b,c]=['a','b','c'].map(taskId=>({workId:'paint',taskId}));
  const format=wbsLinks=>contractProjectPath({wbsLinks},{tasks});
  assert.equal(format([b,a]),'داخلی / نقاشی / بدنه و سقف');
  assert.equal(format([a,{workId:'other'},b,a,c]),'داخلی / نقاشی / سقف، بدنه و درب / پنجره، داخلی / کف');
});
