import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRepository} from '../../data/projectRepository.js';
import {arrange,draftBoard} from './reactGantt.js';

test('React layout separates parallel and dependent tasks without changing dates',()=>{
  const rows=['a','b','c','d'].map((id,i)=>({id,links:i<2?[]:[{predecessorId:i===2?'a':'c'}]}));
  const xy=arrange(rows);
  assert.equal(xy.a.x,xy.b.x);
  assert.notEqual(xy.a.y,xy.b.y);
  assert.ok(xy.d.x<xy.c.x && xy.c.x<xy.a.x);
});

test('React requires timeline write even when tree edit is granted; changes stay staged',async t=>{
  const modules={'planning:timeline':'view','planning:tree':'full'};
  globalThis.window={KarhaSaosaWorkspaceAccess:{p:{role:'member',permissions:{modules}}},location:{hostname:'localhost'}};
  const items=['a','b'].map(id=>({id,title:id,assigneeContactId:'person',scheduleMode:'manual',
    scheduleStart:'1405/02/01',scheduleEnd:'1405/02/02',scheduleDuration:2}));
  const projects=[{id:'p',tasks:[{id:'w',kind:'work',workTasks:items}]}];
  const store=projectRepository.appDataStore;
  projectRepository.appDataStore={getProjects:()=>projects,persistLocal:()=>true};
  t.after(()=>{projectRepository.appDataStore=store;delete globalThis.window;});
  assert.equal(draftBoard('p'),null);
  modules['planning:timeline']='none';
  assert.equal(draftBoard('p'),null);
  modules['planning:timeline']='full';
  const board=draftBoard('p');
  const moved={...board.initial,positions:{}};
  assert.equal((await board.save(moved)).changed,false);
  const op={source:'a',id:'b',type:'FS',lag:0};
  const next=board.connect(board.initial,op);
  assert.equal(next.rows[1].start,'1405/02/03');
  assert.equal(projects[0].tasks[0].workTasks[1].scheduleStart,'1405/02/01');
  assert.ok(board.connect(next,{...op,source:'b',id:'a'}).error);
  modules['planning:timeline']='view';
  assert.ok(board.connect(board.initial,op).error);
  assert.ok((await board.save(next)).error);
  modules['planning:timeline']='full';
  assert.equal((await board.save(next)).changed,true);
  assert.equal(projects[0].tasks[0].workTasks[1].scheduleStart,'1405/02/03');
});
